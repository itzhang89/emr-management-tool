use crate::aws::auth::sso::caller_identity;
use crate::aws::runtime::{runtime_for_context, AwsRuntime};
use crate::aws::s3_client;
use crate::aws::s3_transfer::{
    checked_key,
    objects::{
        cancelled, identity, rank, required, Bucket, CopyObject, Identity, Receipt, Snapshot,
        COPY_LIMIT,
    },
    ConflictDecision, Location, Operation, Review, TransferRequest, Verification,
};
use crate::db::{app_data_dir, repository, s3_transfers as store};
use crate::error::{AppError, AppResult};
use crate::models::AwsCommandContext;
use aws_sdk_s3::types::{Delete, ObjectIdentifier};
use futures_util::{stream, StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions, TryLockError};
use std::sync::{LazyLock, Mutex};
use tauri::AppHandle;
use tokio_util::sync::CancellationToken;

struct Runner {
    cancel: CancellationToken,
    committing: bool,
}

static RUNNERS: LazyLock<Mutex<HashMap<String, Runner>>> = LazyLock::new(Mutex::default);

fn begin_delete(id: &str, cancel: &CancellationToken) -> AppResult<()> {
    let mut runners = RUNNERS
        .lock()
        .map_err(|_| AppError::internal("S3 transfer runner is unavailable."))?;
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    if let Some(runner) = runners.get_mut(id) {
        runner.committing = true;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRequest {
    account_id: String,
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionRequest {
    #[serde(flatten)]
    job: JobRequest,
    action: String,
    resolution: Option<store::Resolution>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    target: Location,
    occupied: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    key: String,
    error: Option<String>,
}

async fn runtime(app: &AppHandle, account_id: &str) -> AppResult<AwsRuntime> {
    runtime_for_context(
        app,
        AwsCommandContext {
            account_id: Some(account_id.to_owned()),
        },
    )
    .await
}

async fn bucket(runtime: &AwsRuntime, owner: &str, name: &str) -> AppResult<(Bucket, String)> {
    let region = s3_client::resolve_bucket_region(runtime, name).await?;
    let client = s3_client::client_for_region(runtime, &region);
    Ok((
        Bucket {
            client,
            owner: owner.to_owned(),
            name: name.to_owned(),
        },
        region,
    ))
}

async fn destination(
    request: &TransferRequest,
    bucket: &Bucket,
) -> AppResult<(Destination, Option<Identity>)> {
    let mut target = request.target(0)?;
    if request.operation == Operation::Copy {
        for index in u32::from(request.keep_both)..=10_000 {
            if index > 0 {
                target = request.target(index)?;
            }
            let occupied = bucket.head(&target.key, false).await?.is_some();
            if !occupied || !request.keep_both {
                return Ok((Destination { target, occupied }, None));
            }
        }
        return Err(AppError::validation("No unused file name was found."));
    }

    let page = bucket
        .client
        .list_objects_v2()
        .bucket(&bucket.name)
        .expected_bucket_owner(&bucket.owner)
        .prefix(&target.key)
        .max_keys(2)
        .send()
        .await
        .map_err(|error| AppError::aws_sdk("s3", error))?;
    let marker_only = matches!(page.contents(), [entry] if entry.key() == Some(target.key.as_str()) && entry.size() == Some(0))
        && page.is_truncated() != Some(true);
    let marker = if marker_only {
        let head = bucket.head(&target.key, false).await?.ok_or_else(|| {
            AppError::validation("The destination folder changed. Check it again.")
        })?;
        let marker = identity(&head)?;
        if marker.snapshot.size != 0 {
            return Err(AppError::validation(
                "The destination folder changed. Check it again.",
            ));
        }
        Some(marker)
    } else {
        None
    };
    let occupied = (!page.contents().is_empty() && !marker_only)
        || (request.operation == Operation::Rename && marker_only);
    Ok((Destination { target, occupied }, marker))
}

#[tauri::command]
pub async fn probe_s3_transfer(app: AppHandle, request: TransferRequest) -> AppResult<Destination> {
    request.target(0)?;
    let runtime = runtime(&app, &request.account_id).await?;
    let owner = caller_identity(&runtime.config).await?.account;
    let (target, _) = bucket(&runtime, &owner, &request.target_bucket).await?;
    Ok(destination(&request, &target).await?.0)
}

#[tauri::command]
pub async fn prepare_s3_transfer(app: AppHandle, request: TransferRequest) -> AppResult<Review> {
    request.target(0)?;
    let runtime = runtime(&app, &request.account_id).await?;
    let owner = caller_identity(&runtime.config).await?.account;
    let ((source, source_region), (target, target_region)) = tokio::try_join!(
        bucket(&runtime, &owner, &request.source.bucket),
        bucket(&runtime, &owner, &request.target_bucket),
    )?;
    prepare_plan(
        &repository::pool().await?,
        request,
        &source,
        &target,
        source_region,
        target_region,
    )
    .await
}

async fn prepare_plan(
    pool: &SqlitePool,
    request: TransferRequest,
    source: &Bucket,
    target: &Bucket,
    source_region: String,
    target_region: String,
) -> AppResult<Review> {
    let start = std::time::Instant::now();
    let folder = request.operation != Operation::Copy;
    let verification = if !folder || request.detailed_verification {
        Verification::Detailed
    } else {
        Verification::Quick
    };
    let list_source = async {
        if folder {
            Ok(source
                .scan(&request.source.key)
                .await?
                .into_iter()
                .collect::<Vec<_>>())
        } else {
            Ok(Vec::new())
        }
    };
    let source_versioning = async {
        if source.name == target.name {
            None
        } else {
            source.versioning().await
        }
    };
    let ((destination, marker), settings, listing, source_versioning) = tokio::try_join!(
        async {
            let (destination, marker) = destination(&request, target).await?;
            Ok((destination, marker))
        },
        async { Ok::<_, AppError>(target.settings().await) },
        list_source,
        async { Ok(source_versioning.await) },
    )?;
    let source_versioning = if source.name == target.name {
        settings.versioning.clone()
    } else {
        source_versioning
    };
    let target_root = destination.target;
    let mut entries = Vec::new();
    if folder {
        for (key, snapshot) in listing {
            let suffix = key.strip_prefix(&request.source.key).ok_or_else(|| {
                AppError::validation("Source listing moved outside the selected folder.")
            })?;
            let target_key = checked_key(format!("{}{suffix}", target_root.key))?;
            entries.push(manifest_entry(key, target_key, snapshot, None));
        }
    } else {
        let object = source.inspect(&request.source.key, false).await?;
        let mut entry = manifest_entry(
            request.source.key.clone(),
            target_root.key.clone(),
            object.identity.snapshot.clone(),
            None,
        );
        entry.object = Some(object);
        entries.push(entry);
    }
    let example = entries
        .iter()
        .find(|entry| !entry.source.ends_with('/'))
        .or_else(|| entries.first())
        .ok_or_else(|| AppError::validation("The source folder is empty or no longer exists."))?;
    let mut review = Review {
        id: uuid::Uuid::new_v4().to_string(),
        owner: source.owner.clone(),
        operation: request.operation,
        source: request.source,
        target: target_root,
        source_region,
        target_region,
        example_source: example.source.clone(),
        example_target: example.target.clone(),
        total: entries.len() as i64,
        bytes: entries.iter().try_fold(0_i64, |total, entry| {
            Ok::<_, AppError>(total.saturating_add(entry.snapshot()?.size))
        })?,
        stream_bytes: (verification == Verification::Quick).then_some(0),
        verification,
        conflict_decision: None,
        skip_object_errors: false,
        encryption_risk_rank: 0,
        approved_encryption_rank: None,
        weaker_encryption: false,
        kms: settings
            .encryption
            .as_ref()
            .is_some_and(|config| rank(&config.algorithm) > 1),
        settings,
        source_versioning,
        target_marker: marker,
        archive_restore: false,
    };
    if !folder {
        summarize_preflight(&mut review, &entries)?;
    }
    store::plan(pool, &request.account_id, &review, &entries).await?;
    log_stage(&review.id, "preview", start);
    Ok(review)
}

fn log_stage(id: &str, stage: &str, started: std::time::Instant) {
    crate::diagnostics::append_log_line(
        "INFO",
        &format!(
            "S3 transfer id={id} stage={stage} elapsed_ms={}",
            started.elapsed().as_millis()
        ),
    );
}

fn manifest_entry(
    source: String,
    target: String,
    snapshot: Snapshot,
    existing: Option<Identity>,
) -> store::Entry {
    store::Entry {
        source,
        target,
        object: None,
        planned_snapshot: Some(snapshot),
        existing,
        upload: None,
        writing: false,
        receipt: None,
        verified: None,
        delete_attempted: false,
        deleted: false,
        cleaned: false,
        error: None,
        problem: None,
        overwrite: None,
        skipped: false,
    }
}

fn summarize_preflight(review: &mut Review, entries: &[store::Entry]) -> AppResult<()> {
    let detailed = review.verification == Verification::Detailed;
    let target_rank = review
        .settings
        .encryption
        .as_ref()
        .map(|config| rank(&config.algorithm));
    let cross = review.source_region != review.target_region;
    let mut source_rank = 0;
    let mut stream_bytes = 0_i64;
    let mut archive_restore = false;
    for entry in entries.iter().filter(|entry| !entry.skipped) {
        let object = entry.object()?;
        source_rank = source_rank.max(rank(&object.encryption.algorithm));
        if detailed && object.streams() && entry.existing.is_none() {
            stream_bytes =
                stream_bytes.saturating_add(object.identity.snapshot.size.saturating_mul(2));
            archive_restore |= object.archive_restore();
        }
    }
    review.stream_bytes = Some(stream_bytes);
    review.archive_restore = archive_restore;
    review.kms = source_rank > 1 || target_rank.is_some_and(|rank| rank > 1);
    review.weaker_encryption = cross && target_rank.is_some_and(|rank| source_rank > rank);
    review.encryption_risk_rank = if review.weaker_encryption {
        source_rank
    } else {
        0
    };
    Ok(())
}

fn task_lock(id: &str) -> AppResult<Option<File>> {
    uuid::Uuid::parse_str(id).map_err(|_| AppError::validation("Invalid S3 transfer task ID."))?;
    let directory = app_data_dir()?.join("s3-transfer-locks");
    std::fs::create_dir_all(&directory).map_err(|error| AppError::storage(error.to_string()))?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(directory.join(id))
        .map_err(|error| AppError::storage(error.to_string()))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(AppError::storage(error.to_string())),
    }
}

#[tauri::command]
pub async fn list_s3_transfers(request: AwsCommandContext) -> AppResult<Vec<store::Status>> {
    let account_id = required(request.account_id, "AWS account")?;
    let mut tasks = store::list(&repository::pool().await?, &account_id).await?;
    for task in &mut tasks {
        if matches!(
            task.phase.as_str(),
            "inspecting" | "copying" | "verifying" | "deleting" | "cleaning"
        ) && task_lock(&task.review.id)?.is_some()
        {
            task.phase = if task.committed {
                "failed"
            } else if task.phase == "cleaning" {
                "cleanupInterrupted"
            } else {
                "paused"
            }
            .to_owned();
        }
    }
    Ok(tasks)
}

#[tauri::command]
pub async fn list_s3_transfer_issues(request: JobRequest) -> AppResult<Vec<Issue>> {
    let pool = repository::pool().await?;
    let job = store::get(&pool, &request.account_id, &request.id).await?;
    Ok(store::entries(&pool, &job.id).await?.into_iter().filter_map(|entry| {
        let pending_delete = job.committed && !entry.deleted && !entry.skipped;
        let uncertain_write = entry.writing && entry.receipt.is_none();
        (entry.skipped || pending_delete || uncertain_write || entry.error.is_some()).then(|| Issue {
            key: if pending_delete || entry.skipped { entry.source } else { entry.target },
            error: entry.error.or_else(|| uncertain_write.then(|| {
                "S3 did not acknowledge this write. The destination object cannot be attributed to the task.".to_owned()
            })),
        })
    }).collect())
}

#[tauri::command]
pub async fn control_s3_transfer(app: AppHandle, request: ActionRequest) -> AppResult<()> {
    let ActionRequest {
        job: request,
        action,
        resolution,
    } = request;
    let pool = repository::pool().await?;
    if action == "cancel" {
        let job = store::get(&pool, &request.account_id, &request.id).await?;
        if !matches!(job.phase.as_str(), "inspecting" | "copying" | "verifying") || job.committed {
            return Err(AppError::validation("This task is no longer cancelable."));
        }
        let runners = RUNNERS
            .lock()
            .map_err(|_| AppError::internal("S3 transfer runner is unavailable."))?;
        let runner = runners.get(&job.id).ok_or_else(|| {
            AppError::validation("This transfer is no longer running in this window.")
        })?;
        if runner.committing {
            return Err(AppError::validation("Source deletion has already started."));
        }
        runner.cancel.cancel();
        return Ok(());
    }
    let lock = task_lock(&request.id)?
        .ok_or_else(|| AppError::validation("This S3 transfer is already running."))?;
    let token = CancellationToken::new();
    let job =
        store::claim_with_resolution(&pool, &request.account_id, &request.id, &action, resolution)
            .await?;
    RUNNERS
        .lock()
        .map_err(|_| AppError::internal("S3 transfer runner is unavailable."))?
        .insert(
            job.id.clone(),
            Runner {
                cancel: token.clone(),
                committing: job.committed,
            },
        );
    tauri::async_runtime::spawn(async move {
        let _lock = lock;
        let id = job.id.clone();
        if let Err(error) = run(&app, &pool, &job, &token).await {
            let phase = if job.phase == "cleaning" {
                "cleanupFailed"
            } else if token.is_cancelled() {
                "paused"
            } else if store::has_object_problem(&pool, &id).await.unwrap_or(false) {
                "waitingObject"
            } else {
                "failed"
            };
            let _ = store::phase(&pool, &id, phase, false, Some(&error.message)).await;
        }
        if let Ok(mut runners) = RUNNERS.lock() {
            runners.remove(&id);
        }
    });
    Ok(())
}

async fn run(
    app: &AppHandle,
    pool: &SqlitePool,
    job: &store::Job,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let review = &job.review.0;
    let runtime = runtime(app, &job.account_id).await?;
    let owner = caller_identity(&runtime.config).await?.account;
    if owner != review.owner {
        return Err(AppError::validation(
            "The current credentials belong to a different AWS account than this task.",
        ));
    }
    let ((source, source_region), (target, target_region)) = tokio::try_join!(
        bucket(&runtime, &owner, &review.source.bucket),
        bucket(&runtime, &owner, &review.target.bucket),
    )?;
    if source_region != review.source_region || target_region != review.target_region {
        return Err(AppError::validation(
            "A Bucket region changed after preflight.",
        ));
    }
    run_job(pool, job, &source, &target, cancel).await
}

async fn run_job(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let mut job = job.clone();
    let mut entries = store::entries(pool, &job.id).await?;
    if job.phase == "cleaning" {
        return cleanup(pool, &job, target, &mut entries).await;
    }
    if entries.is_empty() {
        return Err(AppError::storage("The S3 transfer manifest is empty."));
    }
    let folder = job.review.operation != Operation::Copy;
    let quick = job.review.verification == Verification::Quick;
    let cross = job.review.source_region != job.review.target_region;
    let source_lock = if folder {
        source.object_lock().await.ok_or_else(|| {
            AppError::validation("Could not verify source Bucket Object Lock. Check s3:GetBucketObjectLockConfiguration.")
        })? != "Disabled"
    } else {
        false
    };
    if folder {
        check_source_listing(pool, &job, source, &mut entries).await?;
    }

    if !job.committed {
        let settings = target.settings().await;
        let reviewed = &job.review.settings;
        if settings.public_access != reviewed.public_access
            || settings.object_lock != reviewed.object_lock
            || settings.policy != reviewed.policy
            || settings.acl != reviewed.acl
            || settings.ownership != reviewed.ownership
            || settings.versioning != reviewed.versioning
            || (cross
                && reviewed.encryption.is_some()
                && settings.encryption.is_some()
                && settings.encryption != reviewed.encryption)
            || (!folder && cross && settings.encryption != reviewed.encryption)
        {
            return Err(AppError::validation(
                "Destination Bucket settings changed after preflight.",
            ));
        }
        if folder && cross && settings.encryption.is_none() {
            return store::phase(pool, &job.id, "encryptionUnknown", false,
                Some("Could not verify destination Bucket encryption. Check s3:GetEncryptionConfiguration.")).await;
        }
        if folder && cross {
            job.review.settings.encryption = settings.encryption;
        }
        if folder {
            let started = std::time::Instant::now();
            inspect_manifest(
                pool,
                &job,
                source,
                target,
                &mut entries,
                source_lock,
                cancel,
            )
            .await?;
            log_stage(&job.id, "inspect", started);
            summarize_preflight(&mut job.review, &entries)?;
            store::update_review(pool, &job.review).await?;
            if job.review.weaker_encryption
                && job.review.approved_encryption_rank != Some(job.review.encryption_risk_rank)
            {
                return store::phase(pool, &job.id, "waitingEncryption", false, None).await;
            }
        }

        store::phase(pool, &job.id, "copying", false, None).await?;
        let started = std::time::Instant::now();
        let result = copy_manifest(pool, &job, source, target, &mut entries, cancel).await;
        log_stage(
            &job.id,
            if quick { "copy" } else { "copy_and_verify" },
            started,
        );
        result?;
        if !folder {
            return finish_task(pool, &job, &entries, false).await;
        }
    }

    if entries.iter().all(|entry| entry.skipped) {
        return finish_task(pool, &job, &entries, false).await;
    }
    let started = std::time::Instant::now();
    let source_lock = source_lock
        || source.object_lock().await.ok_or_else(|| {
            AppError::validation("Could not verify source Bucket Object Lock before deletion.")
        })? != "Disabled";
    if quick {
        if !job.committed {
            store::phase(pool, &job.id, "verifying", false, None).await?;
        }
        verify_quick(
            pool,
            &job,
            source,
            target,
            &mut entries,
            source_lock,
            cancel,
        )
        .await?;
    } else {
        verify_detailed_before_delete(
            pool,
            &job,
            source,
            target,
            &mut entries,
            source_lock,
            cancel,
        )
        .await?;
    }
    check_source_listing(pool, &job, source, &mut entries).await?;
    log_stage(&job.id, "verify", started);
    if entries.iter().all(|entry| entry.skipped) {
        return finish_task(pool, &job, &entries, false).await;
    }
    begin_delete(&job.id, cancel)?;
    store::phase(pool, &job.id, "deleting", true, None).await?;
    let started = std::time::Instant::now();
    let result = delete_sources(pool, &job, source, &mut entries).await;
    log_stage(&job.id, "delete", started);
    if let Err(error) = result {
        // Refresh remaining keys even when S3 did not return a batch response.
        let _ = check_source_listing(pool, &job, source, &mut entries).await;
        return Err(error);
    }
    finish_task(pool, &job, &entries, true).await
}

async fn finish_task(
    pool: &SqlitePool,
    job: &store::Job,
    entries: &[store::Entry],
    committed: bool,
) -> AppResult<()> {
    let phase = if entries.iter().any(|entry| entry.skipped) {
        "completedWithSkips"
    } else {
        "completed"
    };
    store::phase(pool, &job.id, phase, committed, None).await
}

async fn inspect_manifest(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    entries: &mut [store::Entry],
    source_lock: bool,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let detailed = job.review.verification == Verification::Detailed;
    let requests = entries.iter_mut().map(|entry| async move {
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        if entry.skipped || skip_pending_error(job, entry) {
            return store::save(pool, &job.id, entry).await;
        }
        let result = async {
            let object = source.inspect_for_transfer(&entry.source, source_lock, detailed || entry.existing.is_some()).await?;
            if &object.identity.snapshot != entry.snapshot()?
                || entry.object.as_ref().is_some_and(|original| original != &object)
            {
                return Err(AppError::validation(format!("Source changed during preflight: {}", entry.source)));
            }
            let needs_save = entry.object.is_none();
            entry.object = Some(object);
            if let Some(existing) = &entry.existing {
                let head = target.head(&entry.target, false).await?
                    .ok_or_else(|| AppError::validation("The destination folder marker disappeared."))?;
                let copy = copier(&job.review, source, target, entry)?;
                if entry.snapshot()?.size != 0 || &identity(&head)? != existing || !copy.settings_match(&head, existing).await? {
                    return Err(AppError::validation("The empty destination folder has a marker with different metadata, tags, storage class, or encryption. Choose another destination."));
                }
            }
            if needs_save {
                store::save(pool, &job.id, entry).await?;
            }
            Ok(())
        }.await;
        match result {
            Ok(()) => Ok(()),
            Err(error) if cancel.is_cancelled() => Err(error),
            Err(error) => object_failure(pool, job, entry, error).await,
        }
    }).collect::<Vec<_>>();
    stream::iter(requests)
        .buffer_unordered(12)
        .try_collect::<Vec<_>>()
        .await?;
    Ok(())
}

fn mark_skipped(entry: &mut store::Entry, reason: String) {
    entry.skipped = true;
    entry.problem = None;
    entry.error = Some(reason);
}

fn skip_pending_error(job: &store::Job, entry: &mut store::Entry) -> bool {
    if !job.review.skip_object_errors {
        return false;
    }
    let Some(problem) = entry
        .problem
        .as_ref()
        .filter(|problem| problem.destination.is_none())
    else {
        return false;
    };
    mark_skipped(entry, problem.message.clone());
    true
}

fn flag_problem(entry: &mut store::Entry, message: String, destination: Option<Identity>) {
    entry.error = Some(message.clone());
    entry.problem = Some(store::ObjectProblem {
        id: uuid::Uuid::new_v4().to_string(),
        source: entry.source.clone(),
        target: entry.target.clone(),
        message,
        destination,
    });
}

async fn object_failure(
    pool: &SqlitePool,
    job: &store::Job,
    entry: &mut store::Entry,
    error: AppError,
) -> AppResult<()> {
    if job.committed {
        return Err(error);
    }
    if entry.problem.is_none() {
        if job.review.skip_object_errors {
            mark_skipped(entry, error.message.to_string());
            return store::save(pool, &job.id, entry).await;
        }
        flag_problem(entry, error.message.to_string(), None);
    }
    store::save(pool, &job.id, entry).await?;
    Err(error)
}

async fn copy_manifest(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    entries: &mut [store::Entry],
    cancel: &CancellationToken,
) -> AppResult<()> {
    // Keep collecting after failure so successful in-flight writes retain their receipts.
    let stop = cancel.child_token();
    let destinations = if job.review.operation == Operation::Copy {
        HashSet::new()
    } else {
        target
            .scan(&job.review.target.key)
            .await?
            .into_keys()
            .collect::<HashSet<_>>()
    };
    let requests = entries
        .iter_mut()
        .map(|entry| {
            let stop = &stop;
            let may_exist =
                job.review.operation == Operation::Copy || destinations.contains(&entry.target);
            async move {
                if stop.is_cancelled() || entry.skipped || entry.verified.is_some() {
                    return Ok(());
                }
                if skip_pending_error(job, entry) {
                    return store::save(pool, &job.id, entry).await;
                }
                if let Err(error) =
                    transfer_entry(pool, job, source, target, entry, may_exist, cancel).await
                {
                    if cancel.is_cancelled() {
                        return Err(error);
                    }
                    if job.review.operation == Operation::Copy
                        && error.code.as_ref() == "S3TransferVerificationFailed"
                        && can_remove_copy(entry)
                    {
                        if remove_copy(target, entry).await.is_ok() {
                            entry.writing = false;
                            entry.receipt = None;
                        }
                    }
                    if !job.review.skip_object_errors || entry.problem.is_some() {
                        stop.cancel();
                    }
                    let result = object_failure(pool, job, entry, error).await;
                    if result.is_err() {
                        stop.cancel();
                    }
                    return result;
                }
                Ok(())
            }
        })
        .collect::<Vec<_>>();
    let mut in_flight = stream::iter(requests).buffer_unordered(8);
    let mut failure = None;
    while let Some(result) = in_flight.next().await {
        if let Err(error) = result {
            failure.get_or_insert(error);
        }
    }
    if let Some(error) = failure {
        return Err(error);
    }
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    Ok(())
}

async fn verify_quick(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    entries: &mut [store::Entry],
    source_lock: bool,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let listing = target.scan(&job.review.target.key).await?;
    let versioning_unknown_or_enabled =
        job.review.settings.versioning.as_deref() != Some("Disabled");
    let requests = entries
        .iter_mut()
        .filter(|entry| !entry.skipped)
        .map(|entry| {
            let listing = &listing;
            async move {
                if cancel.is_cancelled() {
                    return Err(cancelled());
                }
                let result = async {
                    let actual = listing.get(&entry.target).cloned().ok_or_else(|| {
                        AppError::validation(format!(
                            "Missing destination object: {}",
                            entry.target
                        ))
                    })?;
                    let version = match &entry.existing {
                        Some(marker) if marker.snapshot == actual => marker.version.clone(),
                        Some(_) => {
                            return Err(AppError::validation(
                                "The destination folder marker changed.",
                            ))
                        }
                        None => {
                            let receipt = required(entry.receipt.as_ref(), "copy receipt")?;
                            if !receipt.matches_snapshot(&actual) {
                                return Err(AppError::validation(format!(
                                    "Destination changed after copy: {}",
                                    entry.target
                                )));
                            }
                            receipt.version.clone()
                        }
                    };
                    let observed = Identity {
                        snapshot: actual,
                        version,
                    };
                    if observed.snapshot.size != entry.snapshot()?.size
                        || entry
                            .verified
                            .as_ref()
                            .is_some_and(|verified| *verified != observed)
                    {
                        return Err(AppError::validation(format!(
                            "Destination does not match the manifest: {}",
                            entry.target
                        )));
                    }
                    if versioning_unknown_or_enabled || observed.version.is_some() {
                        let head = target.head(&entry.target, false).await?.ok_or_else(|| {
                            AppError::validation(format!(
                                "Missing destination object: {}",
                                entry.target
                            ))
                        })?;
                        if identity(&head)? != observed {
                            return Err(AppError::validation(format!(
                                "Destination version changed: {}",
                                entry.target
                            )));
                        }
                    }
                    recheck_source_before_delete(job, source, entry, source_lock).await?;
                    if entry.verified.is_none() || entry.error.is_some() {
                        entry.verified = Some(observed);
                        entry.error = None;
                        entry.problem = None;
                        store::save(pool, &job.id, entry).await?;
                    }
                    Ok(())
                }
                .await;
                match result {
                    Ok(()) => Ok(()),
                    Err(error) if cancel.is_cancelled() => Err(error),
                    Err(error) => object_failure(pool, job, entry, error).await,
                }
            }
        })
        .collect::<Vec<_>>();
    stream::iter(requests)
        .buffer_unordered(12)
        .try_collect::<Vec<_>>()
        .await?;
    Ok(())
}

async fn recheck_source_before_delete(
    job: &store::Job,
    source: &Bucket,
    entry: &store::Entry,
    source_lock: bool,
) -> AppResult<()> {
    if entry.deleted {
        return Ok(());
    }
    let expected = &entry.object()?.identity;
    if source_lock
        || expected.version.is_some()
        || matches!(
            job.review.source_versioning.as_deref(),
            Some("Enabled" | "Suspended")
        )
    {
        let head = source.head(&entry.source, false).await?.ok_or_else(|| {
            AppError::validation(format!("Source object disappeared: {}", entry.source))
        })?;
        if identity(&head)? != *expected {
            return Err(AppError::validation(format!(
                "Source version changed: {}",
                entry.source
            )));
        }
    }
    if source_lock {
        source.check_unlocked(&entry.source, expected).await?;
    }
    Ok(())
}

async fn verify_detailed_before_delete(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    entries: &mut [store::Entry],
    source_lock: bool,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let requests = entries
        .iter_mut()
        .filter(|entry| !entry.skipped)
        .map(|entry| async move {
            if cancel.is_cancelled() {
                return Err(cancelled());
            }
            let result = async {
                let head = target.head(&entry.target, false).await?.ok_or_else(|| {
                    AppError::validation(format!(
                        "Verified destination disappeared: {}",
                        entry.target
                    ))
                })?;
                let current = identity(&head)?;
                let copy = copier(&job.review, source, target, entry)?;
                if entry.verified.as_ref() != Some(&current)
                    || !copy.settings_match(&head, &current).await?
                {
                    return Err(AppError::validation(format!(
                        "Verified destination changed: {}",
                        entry.target
                    )));
                }
                if !entry.deleted
                    && &source.inspect(&entry.source, source_lock).await? != entry.object()?
                {
                    return Err(AppError::validation(format!(
                        "Source changed after preflight: {}",
                        entry.source
                    )));
                }
                Ok(())
            }
            .await;
            match result {
                Ok(()) => Ok(()),
                Err(error) if cancel.is_cancelled() => Err(error),
                Err(error) => object_failure(pool, job, entry, error).await,
            }
        })
        .collect::<Vec<_>>();
    stream::iter(requests)
        .buffer_unordered(12)
        .try_collect::<Vec<_>>()
        .await?;
    Ok(())
}

fn copier<'a>(
    review: &'a Review,
    source: &'a Bucket,
    target: &'a Bucket,
    entry: &'a store::Entry,
) -> AppResult<CopyObject<'a>> {
    let object = entry.object()?;
    let cross = review.source_region != review.target_region;
    Ok(CopyObject {
        source,
        target,
        source_key: &entry.source,
        target_key: &entry.target,
        object,
        overwrite: entry.overwrite.as_ref(),
        encryption: if cross {
            review.settings.encryption.as_ref()
        } else {
            Some(&object.encryption)
        },
    })
}

async fn resolve_destination(
    review: &Review,
    source: &Bucket,
    target: &Bucket,
    entry: &mut store::Entry,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let head = match target.head(&entry.target, true).await {
        Ok(head) => head,
        Err(_) => target.head(&entry.target, false).await?,
    };
    let Some(head) = head else {
        if entry.overwrite.is_some() {
            entry.overwrite = None;
        }
        entry.problem = None;
        return Ok(());
    };
    let current = identity(&head)?;
    if entry.overwrite.as_ref() == Some(&current) {
        entry.problem = None;
        return Ok(());
    }
    let changed_since_approval = entry.overwrite.take().is_some();
    let same_content = copier(review, source, target, entry)?
        .has_same_content(&head, cancel)
        .await;
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    if matches!(same_content, Ok(true)) {
        mark_skipped(
            entry,
            "The destination already has the same content. The source was kept.".to_owned(),
        );
        return Ok(());
    }
    if !changed_since_approval {
        match review.conflict_decision {
            Some(ConflictDecision::Skip) => {
                mark_skipped(
                    entry,
                    "The destination already exists. The source was kept.".to_owned(),
                );
                return Ok(());
            }
            Some(ConflictDecision::Overwrite) => {
                entry.overwrite = Some(current);
                entry.problem = None;
                return Ok(());
            }
            None => {}
        }
    }
    let message = if changed_since_approval {
        "The destination changed after you approved its replacement."
    } else if same_content.is_err() {
        "The destination exists and its content could not be compared."
    } else {
        "The destination exists with different content."
    };
    flag_problem(entry, message.to_owned(), Some(current));
    Err(AppError::validation(message))
}

async fn transfer_entry(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    target: &Bucket,
    entry: &mut store::Entry,
    may_exist: bool,
    cancel: &CancellationToken,
) -> AppResult<()> {
    if let Some(existing) = &entry.existing {
        if job.review.verification == Verification::Detailed {
            entry.verified = Some(existing.clone());
        }
    } else {
        if entry.receipt.is_none() {
            if let Some(upload_id) = &entry.upload {
                target.abort(&entry.target, upload_id).await?;
                entry.upload = None;
                store::save(pool, &job.id, entry).await?;
            }
            if may_exist || entry.overwrite.is_some() || entry.writing || entry.problem.is_some() {
                resolve_destination(&job.review, source, target, entry, cancel).await?;
                if entry.skipped {
                    return store::save(pool, &job.id, entry).await;
                }
            }
            if job.review.operation == Operation::Copy
                && &source.inspect(&entry.source, false).await? != entry.object()?
            {
                return Err(AppError::validation(format!(
                    "Source changed after preflight: {}",
                    entry.source
                )));
            }
            entry.writing = true;
            store::save(pool, &job.id, entry).await?;
            let write = async {
                if entry.snapshot()?.size > COPY_LIMIT {
                    let upload = copier(&job.review, source, target, entry)?
                        .begin_multipart()
                        .await?;
                    entry.upload = Some(upload.clone());
                    if let Err(error) = store::save(pool, &job.id, entry).await {
                        target.abort(&entry.target, &upload).await?;
                        return Err(error);
                    }
                    match copier(&job.review, source, target, entry)?
                        .finish_multipart(&upload, cancel)
                        .await
                    {
                        Ok(receipt) => entry.receipt = Some(receipt),
                        Err(error) => {
                            target.abort(&entry.target, &upload).await?;
                            entry.upload = None;
                            return Err(error);
                        }
                    }
                    entry.upload = None;
                } else {
                    entry.receipt = Some(
                        copier(&job.review, source, target, entry)?
                            .single(job.review.verification == Verification::Detailed)
                            .await?,
                    );
                }
                Ok::<_, AppError>(())
            }
            .await;
            if let Err(error) = write {
                if matches!(
                    error.code.as_ref(),
                    "PreconditionFailed" | "ConditionalRequestConflict"
                ) {
                    if let Some(head) = target.head(&entry.target, false).await? {
                        let current = identity(&head)?;
                        if entry.overwrite.as_ref() != Some(&current) {
                            if entry.overwrite.is_none()
                                && job.review.conflict_decision == Some(ConflictDecision::Skip)
                            {
                                mark_skipped(
                                    entry,
                                    "The destination already exists. The source was kept."
                                        .to_owned(),
                                );
                                return store::save(pool, &job.id, entry).await;
                            }
                            entry.overwrite = None;
                            flag_problem(
                                entry,
                                "The destination changed during the conditional copy.".to_owned(),
                                Some(current),
                            );
                        }
                    }
                }
                return Err(error);
            }
            entry.error = None;
            entry.problem = None;
            store::save(pool, &job.id, entry).await?;
            let receipt = required(entry.receipt.as_mut(), "copy receipt")?;
            if job.review.verification == Verification::Quick
                && receipt.modified_secs.is_none()
                && receipt
                    .version
                    .as_deref()
                    .is_none_or(|version| version == "null")
            {
                let head = target
                    .head(&entry.target, false)
                    .await?
                    .ok_or_else(|| AppError::validation("The copied object disappeared."))?;
                let observed = identity(&head)?;
                if !receipt.matches(&observed) {
                    return Err(AppError::validation(
                        "The copied object changed before its receipt could be recorded.",
                    ));
                }
                receipt.modified_secs = Some(observed.snapshot.modified.0);
                store::save(pool, &job.id, entry).await?;
            }
        }
        if job.review.verification == Verification::Quick {
            return Ok(());
        } else {
            let receipt = required(entry.receipt.as_ref(), "copy receipt")?;
            entry.verified = Some(
                copier(&job.review, source, target, entry)?
                    .verify(receipt, cancel)
                    .await?,
            );
        }
    }
    entry.error = None;
    store::save(pool, &job.id, entry).await
}

async fn check_source_listing(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    entries: &mut [store::Entry],
) -> AppResult<()> {
    let mut listing = source.scan(&job.review.source.key).await?;
    let mut problem = None;
    for entry in entries {
        let current = listing.remove(&entry.source);
        if entry.skipped {
            continue;
        }
        if entry.deleted {
            if current.is_some() {
                problem.get_or_insert_with(|| {
                    format!("Source object was recreated: {}", entry.source)
                });
            }
        } else if current.is_none() && entry.delete_attempted {
            // A previous request may have finished before the app could persist its response.
            entry.deleted = true;
            entry.error = None;
            store::save(pool, &job.id, entry).await?;
        } else if current.as_ref() != Some(entry.snapshot()?) {
            let message = format!("Source object changed or disappeared: {}", entry.source);
            let result =
                object_failure(pool, job, entry, AppError::validation(message.clone())).await;
            if result.is_err() {
                problem.get_or_insert(message);
            }
        }
    }
    if let Some((key, _)) = listing.first_key_value() {
        problem.get_or_insert_with(|| format!("New source object was found: {key}"));
    }
    problem.map_or(Ok(()), |message| Err(AppError::validation(message)))
}

async fn delete_sources(
    pool: &SqlitePool,
    job: &store::Job,
    source: &Bucket,
    entries: &mut [store::Entry],
) -> AppResult<()> {
    let mut pending = entries
        .iter_mut()
        .filter(|entry| !entry.deleted && !entry.skipped)
        .collect::<Vec<_>>();
    let mut failed = false;
    for batch in pending.chunks_mut(1000) {
        let mut keys = Vec::with_capacity(batch.len());
        for entry in batch.iter_mut() {
            if entry.verified.is_none() {
                return Err(AppError::storage(
                    "An unverified S3 object was found before deletion.",
                ));
            }
            let key = ObjectIdentifier::builder()
                .key(&entry.source)
                .e_tag(entry.snapshot()?.etag.trim_matches('"'))
                .build()
                .map_err(|error| AppError::internal(error.to_string()))?;
            keys.push(key);
            entry.delete_attempted = true;
            store::save(pool, &job.id, entry).await?;
        }
        let response = source
            .client
            .delete_objects()
            .bucket(&source.name)
            .expected_bucket_owner(&source.owner)
            .delete(
                Delete::builder()
                    .set_objects(Some(keys))
                    .build()
                    .map_err(|error| AppError::internal(error.to_string()))?,
            )
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        let deleted: HashSet<_> = response
            .deleted()
            .iter()
            .filter_map(|item| item.key())
            .collect();
        let errors: HashMap<_, _> = response
            .errors()
            .iter()
            .filter_map(|item| Some((item.key()?, item)))
            .collect();
        for entry in batch.iter_mut() {
            entry.deleted = deleted.contains(entry.source.as_str())
                && !errors.contains_key(entry.source.as_str());
            entry.error = (!entry.deleted).then(|| {
                errors.get(entry.source.as_str()).map_or_else(
                    || "S3 did not acknowledge the deletion.".to_owned(),
                    |error| {
                        format!(
                            "{}: {}",
                            error.code().unwrap_or("Delete failed"),
                            error.message().unwrap_or("")
                        )
                    },
                )
            });
            failed |= !entry.deleted;
            store::save(pool, &job.id, entry).await?;
        }
    }
    if failed {
        return Err(AppError::validation(
            "Some source objects could not be deleted. Review the remaining keys.",
        ));
    }
    Ok(())
}

fn can_remove_copy(entry: &store::Entry) -> bool {
    entry.overwrite.is_none()
        || entry
            .receipt
            .as_ref()
            .and_then(|receipt| receipt.version.as_deref())
            .is_some_and(|version| version != "null")
}

async fn remove_copy(target: &Bucket, entry: &store::Entry) -> AppResult<()> {
    let receipt: &Receipt = required(entry.receipt.as_ref(), "copy receipt")?;
    let version = receipt
        .version
        .as_deref()
        .filter(|version| *version != "null");
    if version.is_none() {
        let Some(head) = target.head(&entry.target, false).await? else {
            return Ok(());
        };
        let current = identity(&head)?;
        if !receipt.matches(&current)
            || entry
                .verified
                .as_ref()
                .is_some_and(|verified| verified != &current)
        {
            return Err(AppError::validation(
                "Destination changed since this task wrote it. Cleanup left it in place.",
            ));
        }
    }
    target
        .client
        .delete_object()
        .bucket(&target.name)
        .key(&entry.target)
        .expected_bucket_owner(&target.owner)
        .set_version_id(version.map(str::to_owned))
        .if_match(&receipt.etag)
        .send()
        .await
        .map_err(|error| AppError::aws_sdk("s3", error))?;
    Ok(())
}

async fn cleanup(
    pool: &SqlitePool,
    job: &store::Job,
    target: &Bucket,
    entries: &mut [store::Entry],
) -> AppResult<()> {
    let mut failed = false;
    let mut uncertain = false;
    let mut preserved_overwrite = false;
    for entry in entries.iter_mut().filter(|entry| !entry.cleaned) {
        let result = async {
            if let Some(upload_id) = &entry.upload {
                target.abort(&entry.target, upload_id).await?;
                entry.upload = None;
                store::save(pool, &job.id, entry).await?;
            }
            if entry.receipt.is_some() && !can_remove_copy(entry) {
                preserved_overwrite = true;
                entry.cleaned = true;
                entry.error = Some("Cleanup kept an overwritten destination object without a recoverable prior version.".to_owned());
                return Ok::<_, AppError>(());
            }
            if entry.receipt.is_some() {
                remove_copy(target, entry).await?;
            } else if entry.writing && target.head(&entry.target, false).await?.is_some() {
                uncertain = true;
                return Ok::<_, AppError>(());
            }
            entry.cleaned = true;
            entry.writing = false;
            entry.error = None;
            Ok(())
        }
        .await;
        if let Err(error) = result {
            failed = true;
            entry.error = Some(error.message.to_string());
        }
        store::save(pool, &job.id, entry).await?;
    }
    if failed {
        return Err(AppError::validation(
            "Some task copies could not be cleaned up. Review the remaining keys.",
        ));
    }
    store::phase(
        pool,
        &job.id,
        "cleaned",
        false,
        match (uncertain, preserved_overwrite) {
            (true, true) => Some("Cleanup kept unconfirmed destination objects and overwrites without a recoverable prior version."),
            (true, false) => Some("Cleanup left destination objects whose ownership could not be established."),
            (false, true) => Some("Cleanup kept overwrites without a recoverable prior version."),
            (false, false) => None,
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_sdk_s3::config::{BehaviorVersion, Credentials, Region};
    use axum::extract::{Request, State};
    use axum::http::{Method, StatusCode};
    use axum::response::{IntoResponse, Response};
    use std::sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    };

    #[derive(Default)]
    struct MockS3 {
        copied: AtomicBool,
        source_deleted: AtomicBool,
        delete_requests: AtomicUsize,
        change_after_copy: bool,
        corrupt_copy: bool,
        reject_delete: bool,
        stream_check: bool,
        paginated: bool,
        quick: bool,
        wrong_key: bool,
        replace_version: bool,
        replace_source_version: bool,
        cross_region: bool,
        head_requests: AtomicUsize,
        tag_requests: AtomicUsize,
        body_requests: AtomicUsize,
        copy_requests: AtomicUsize,
        existing_target: bool,
        changed_existing: AtomicBool,
        different_target: bool,
        large: bool,
        part_requests: AtomicUsize,
        concurrent_failure: bool,
        in_flight: AtomicUsize,
        peak_in_flight: AtomicUsize,
    }

    const OWNER: &str = "123456789012";
    const MODIFIED: &str = "Thu, 01 Jan 2026 00:00:00 GMT";

    async fn s3(State(state): State<Arc<MockS3>>, request: Request) -> Response {
        let path = request.uri().path();
        let query = request.uri().query().unwrap_or_default();
        let source = path.starts_with("/source");
        assert_eq!(request.headers()["x-amz-expected-bucket-owner"], OWNER);
        let copied = state.copied.load(Ordering::SeqCst);
        let changed = state.change_after_copy && copied;
        let original = !state.source_deleted.load(Ordering::SeqCst);
        let size = if state.large { COPY_LIMIT + 1 } else { 4 };
        let tag = if source && changed {
            "\"changed\""
        } else if source {
            "\"original\""
        } else if state.existing_target && !copied {
            if state.changed_existing.load(Ordering::SeqCst) {
                "\"newer\""
            } else {
                "\"existing\""
            }
        } else {
            "\"copy\""
        };

        match *request.method() {
            Method::GET if query.contains("list-type=2") => {
                assert!(query.contains(if source { "prefix=from%2F" } else { "prefix=to%2F" }));
                if state.paginated && source {
                    let page = if query.contains("continuation-token=next") {
                        format!("<IsTruncated>false</IsTruncated>{}", listing_entry("from%2F%E7%9B%AE%E5%BD%95%20file", tag))
                    } else {
                        let entries: String = (0..1000).map(|i| listing_entry(&format!("from%2F{i}"), tag)).collect();
                        format!("<IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken>{entries}")
                    };
                    return (StatusCode::OK, format!("<ListBucketResult>{page}</ListBucketResult>")).into_response();
                }
                let contents = if (source && original) || (!source && (copied || state.existing_target)) {
                    let prefix = if source { "from" } else { "to" };
                    let name = if !source && state.wrong_key { "other" } else { "file" };
                    listing_entry(&format!("{prefix}%2F{name}"), tag).replace("<Size>4</Size>", &format!("<Size>{size}</Size>"))
                } else {
                    String::new()
                };
                (StatusCode::OK, format!("<ListBucketResult><IsTruncated>false</IsTruncated>{contents}</ListBucketResult>")).into_response()
            }
            Method::GET if source && query.starts_with("object-lock") => {
                (StatusCode::NOT_FOUND, "<Error><Code>ObjectLockConfigurationNotFoundError</Code></Error>").into_response()
            }
            Method::GET if !source && state.cross_region && query.starts_with("encryption") => (StatusCode::OK,
                "<ServerSideEncryptionConfiguration><Rule><ApplyServerSideEncryptionByDefault><SSEAlgorithm>AES256</SSEAlgorithm></ApplyServerSideEncryptionByDefault></Rule></ServerSideEncryptionConfiguration>"
            ).into_response(),
            Method::GET if !source && state.quick && query.starts_with("versioning") => (StatusCode::OK,
                if state.replace_version { "<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>" }
                else { "<VersioningConfiguration/>" }
            ).into_response(),
            Method::GET if query.starts_with("tagging") => {
                state.tag_requests.fetch_add(1, Ordering::SeqCst);
                (StatusCode::OK, "<Tagging><TagSet><Tag><Key>scope</Key><Value>test</Value></Tag></TagSet></Tagging>").into_response()
            }
            Method::GET if path.ends_with("/file") => {
                state.body_requests.fetch_add(1, Ordering::SeqCst);
                assert_eq!(request.headers()["if-match"], tag);
                (StatusCode::OK, [("etag", tag), ("last-modified", MODIFIED)],
                    if !source && state.corrupt_copy { "fail" } else { "data" }).into_response()
            }
            Method::HEAD if (source && original) || (!source && (copied || state.existing_target)) => {
                state.head_requests.fetch_add(1, Ordering::SeqCst);
                let mut response = (StatusCode::OK, [
                    ("etag", tag), ("content-type", "text/plain"),
                    ("last-modified", MODIFIED), ("x-amz-meta-owner", "test"),
                    ("x-amz-server-side-encryption", if source && state.cross_region { "aws:kms" } else { "AES256" }),
                ]).into_response();
                response.headers_mut().insert("content-length", size.to_string().parse().unwrap());
                if source && state.cross_region {
                    response.headers_mut().insert("x-amz-server-side-encryption-aws-kms-key-id",
                        "arn:aws:kms:us-east-1:123456789012:key/mock-key".parse().unwrap());
                }
                if source && state.replace_source_version {
                    response.headers_mut().insert("x-amz-version-id",
                        if copied { "source-replacement" } else { "source-original" }.parse().unwrap());
                }
                if !source && state.replace_version {
                    response.headers_mut().insert("x-amz-version-id", "replacement".parse().unwrap());
                }
                if request.headers().contains_key("x-amz-checksum-mode") && !state.stream_check {
                    let headers = response.headers_mut();
                    headers.insert("x-amz-checksum-type", "FULL_OBJECT".parse().unwrap());
                    headers.insert("x-amz-checksum-crc32",
                        if !source && (state.corrupt_copy || (state.different_target && !copied)) { "AQQDAg==" } else { "AQIDBA==" }.parse().unwrap());
                }
                response
            }
            Method::POST if state.large && path == "/target/to/file" && query.starts_with("uploads") => {
                assert_eq!(request.headers()["x-amz-tagging"], "scope=test");
                assert_eq!(request.headers()["x-amz-meta-owner"], "test");
                (StatusCode::OK, "<InitiateMultipartUploadResult><UploadId>upload-test</UploadId></InitiateMultipartUploadResult>").into_response()
            }
            Method::PUT if state.large && path == "/target/to/file" && query.contains("partNumber=") => {
                assert_eq!(request.headers()["x-amz-copy-source-if-match"], "\"original\"");
                assert_eq!(request.headers()["x-amz-copy-source"], "source/from/file");
                assert!(query.contains("uploadId=upload-test"));
                let range = request.headers()["x-amz-copy-source-range"].to_str().unwrap();
                let (first, last) = range.strip_prefix("bytes=").unwrap().split_once('-').unwrap();
                let (first, last) = (first.parse::<i64>().unwrap(), last.parse::<i64>().unwrap());
                assert!(first <= last && last < size);
                state.part_requests.fetch_add(1, Ordering::SeqCst);
                (StatusCode::OK, "<CopyPartResult><ETag>\"part\"</ETag></CopyPartResult>").into_response()
            }
            Method::POST if state.large && path == "/target/to/file" && query.contains("uploadId=upload-test") => {
                assert_eq!(request.headers()["if-none-match"], "*");
                assert!(state.part_requests.load(Ordering::SeqCst) > 1);
                state.copied.store(true, Ordering::SeqCst);
                (StatusCode::OK, "<CompleteMultipartUploadResult><Bucket>target</Bucket><Key>to/file</Key><ETag>\"copy\"</ETag></CompleteMultipartUploadResult>").into_response()
            }
            Method::PUT if state.concurrent_failure && path.starts_with("/target/to/item-") => {
                let number = state.copy_requests.fetch_add(1, Ordering::SeqCst);
                let current = state.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                state.peak_in_flight.fetch_max(current, Ordering::SeqCst);
                if number == 0 {
                    // Hold the failure until the entire first wave has been dispatched.
                    let ready = async {
                        while state.copy_requests.load(Ordering::SeqCst) < 8 {
                            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
                        }
                    };
                    tokio::time::timeout(std::time::Duration::from_secs(2), ready).await.unwrap();
                    state.in_flight.fetch_sub(1, Ordering::SeqCst);
                    return (StatusCode::FORBIDDEN, "<Error><Code>AccessDenied</Code></Error>").into_response();
                }
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                state.in_flight.fetch_sub(1, Ordering::SeqCst);
                (StatusCode::OK, "<CopyObjectResult><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>\"copy\"</ETag></CopyObjectResult>").into_response()
            }
            Method::PUT if path == "/target/to/file" => {
                if state.existing_target {
                    assert!(!request.headers().contains_key("if-none-match"));
                    assert_eq!(request.headers()["if-match"], "\"existing\"");
                } else {
                    assert_eq!(request.headers()["if-none-match"], "*");
                }
                assert_eq!(request.headers()["x-amz-copy-source-if-match"], "\"original\"");
                assert_eq!(request.headers()["x-amz-copy-source"], "source/from/file");
                assert_eq!(request.headers()["x-amz-source-expected-bucket-owner"], OWNER);
                state.copy_requests.fetch_add(1, Ordering::SeqCst);
                if state.quick {
                    assert_eq!(request.headers()["x-amz-tagging-directive"], "COPY");
                    assert_eq!(request.headers()["x-amz-metadata-directive"], "COPY");
                    assert!(!request.headers().contains_key("x-amz-tagging"));
                } else {
                    assert_eq!(request.headers()["x-amz-tagging"], "scope=test");
                    assert_eq!(request.headers()["x-amz-meta-owner"], "test");
                }
                assert_eq!(request.headers()["x-amz-storage-class"], "STANDARD");
                assert_eq!(request.headers()["x-amz-server-side-encryption"], "AES256");
                if state.quick || state.stream_check {
                    assert!(!request.headers().contains_key("x-amz-checksum-algorithm"));
                } else {
                    assert_eq!(request.headers()["x-amz-checksum-algorithm"], "CRC32");
                }
                state.copied.store(true, Ordering::SeqCst);
                let mut response = (StatusCode::OK, "<CopyObjectResult><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>\"copy\"</ETag></CopyObjectResult>").into_response();
                if state.replace_version {
                    response.headers_mut().insert("x-amz-version-id", "written".parse().unwrap());
                }
                response
            }
            Method::POST if source && query.starts_with("delete") => {
                assert!(copied && !changed && !state.corrupt_copy);
                let body = axum::body::to_bytes(request.into_body(), 10_000).await.unwrap();
                let body = std::str::from_utf8(&body).unwrap();
                assert!(body.contains("<Key>from/file</Key><ETag>original</ETag>"));
                state.delete_requests.fetch_add(1, Ordering::SeqCst);
                if state.reject_delete {
                    return (StatusCode::OK, "<DeleteResult><Error><Key>from/file</Key><Code>AccessDenied</Code><Message>Delete denied</Message></Error></DeleteResult>").into_response();
                }
                state.source_deleted.store(true, Ordering::SeqCst);
                (StatusCode::OK, "<DeleteResult><Deleted><Key>from/file</Key></Deleted></DeleteResult>").into_response()
            }
            _ => (StatusCode::FORBIDDEN, "<Error><Code>AccessDenied</Code></Error>").into_response(),
        }
    }

    fn listing_entry(key: &str, tag: &str) -> String {
        format!("<Contents><Key>{key}</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified><ETag>{tag}</ETag><Size>4</Size></Contents>")
    }

    async fn mock_s3(state: Arc<MockS3>) -> (tokio::task::JoinHandle<()>, Bucket, Bucket) {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let router = axum::Router::new().fallback(s3).with_state(state);
            axum::serve(listener, router).await.unwrap();
        });
        let client = aws_sdk_s3::Client::from_conf(
            aws_sdk_s3::Config::builder()
                .behavior_version(BehaviorVersion::latest())
                .region(Region::new("us-east-1"))
                .credentials_provider(Credentials::new(
                    "mock-access",
                    "mock-key",
                    None,
                    None,
                    "mock",
                ))
                .endpoint_url(endpoint)
                .force_path_style(true)
                .build(),
        );
        let source = Bucket {
            client: client.clone(),
            owner: OWNER.to_owned(),
            name: "source".to_owned(),
        };
        let target = Bucket {
            client,
            owner: OWNER.to_owned(),
            name: "target".to_owned(),
        };
        (server, source, target)
    }

    async fn mock_plan(
        pool: &SqlitePool,
        source: &Bucket,
        target: &Bucket,
        state: &MockS3,
    ) -> Review {
        let request = TransferRequest {
            account_id: "account".into(),
            operation: Operation::Move,
            source: Location {
                bucket: source.name.clone(),
                key: "from/".into(),
            },
            target_bucket: target.name.clone(),
            parent_prefix: String::new(),
            name: Some("to".into()),
            keep_both: false,
            detailed_verification: !state.quick,
        };
        prepare_plan(
            pool,
            request,
            source,
            target,
            "us-east-1".into(),
            if state.cross_region {
                "us-west-2".into()
            } else {
                "us-east-1".into()
            },
        )
        .await
        .unwrap()
    }

    async fn mock_move(state: Arc<MockS3>) -> (AppResult<()>, Vec<store::Entry>) {
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let result = run_job(&pool, &job, &source, &target, &CancellationToken::new()).await;
        let entries = store::entries(&pool, &review.id).await.unwrap();
        server.abort();
        (result, entries)
    }

    #[tokio::test]
    async fn previews_large_manifests_without_head_or_tagging_requests() {
        let state = Arc::new(MockS3 {
            paginated: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        assert_eq!(review.total, 1001);
        assert_eq!(review.bytes, 4004);
        assert_eq!(review.stream_bytes, None);
        assert_eq!(state.head_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.tag_requests.load(Ordering::SeqCst), 0);
        assert!(store::entries(&pool, &review.id)
            .await
            .unwrap()
            .iter()
            .all(|entry| entry.object.is_none()));
        server.abort();
    }

    #[tokio::test]
    async fn quick_move_uses_no_target_head_for_unversioned_small_objects_or_content_downloads() {
        let state = Arc::new(MockS3 {
            quick: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        result.unwrap();
        assert!(entries[0].deleted);
        assert_eq!(state.head_requests.load(Ordering::SeqCst), 1);
        assert_eq!(state.tag_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.body_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn quick_move_copies_large_objects_in_parts_and_preserves_metadata_without_downloads() {
        let state = Arc::new(MockS3 {
            quick: true,
            large: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        result.unwrap();
        assert!(entries[0].deleted);
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.part_requests.load(Ordering::SeqCst), 41);
        assert_eq!(state.tag_requests.load(Ordering::SeqCst), 1);
        assert_eq!(state.body_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn copy_stops_scheduling_on_failure_and_saves_the_in_flight_receipts() {
        let state = Arc::new(MockS3 {
            quick: true,
            concurrent_failure: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let mut review = mock_plan(&pool, &source, &target, &state).await;
        let object = source
            .inspect_for_transfer("from/file", false, false)
            .await
            .unwrap();
        review.id = uuid::Uuid::new_v4().to_string();
        review.total = 16;
        let mut entries = (0..16)
            .map(|index| {
                let mut entry = manifest_entry(
                    format!("from/item-{index}"),
                    format!("to/item-{index}"),
                    object.identity.snapshot.clone(),
                    None,
                );
                entry.object = Some(object.clone());
                entry
            })
            .collect::<Vec<_>>();
        store::plan(&pool, "account", &review, &entries)
            .await
            .unwrap();
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let result = copy_manifest(
            &pool,
            &job,
            &source,
            &target,
            &mut entries,
            &CancellationToken::new(),
        )
        .await;
        assert_eq!(result.unwrap_err().code.as_ref(), "AccessDenied");
        assert_eq!(state.peak_in_flight.load(Ordering::SeqCst), 8);
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 8);
        let stored = store::entries(&pool, &review.id).await.unwrap();
        assert_eq!(
            stored
                .iter()
                .filter(|entry| entry.receipt.is_some())
                .count(),
            7
        );
        assert_eq!(
            stored.iter().filter(|entry| entry.error.is_some()).count(),
            1
        );
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
        server.abort();
    }

    #[tokio::test]
    async fn identical_destination_is_skipped_without_copying_or_deleting() {
        let state = Arc::new(MockS3 {
            quick: true,
            existing_target: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        result.unwrap();
        assert!(entries[0].skipped && !entries[0].deleted);
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn overwrite_waits_for_confirmation_and_uses_the_reviewed_destination_etag() {
        let state = Arc::new(MockS3 {
            quick: true,
            existing_target: true,
            different_target: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let cancel = CancellationToken::new();
        assert!(run_job(&pool, &job, &source, &target, &cancel)
            .await
            .is_err());
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
        store::phase(&pool, &review.id, "waitingObject", false, None)
            .await
            .unwrap();
        let status = store::list(&pool, "account").await.unwrap().pop().unwrap();
        let problem = status.problem.unwrap().0;
        assert_eq!(
            problem.destination.as_ref().unwrap().snapshot.etag,
            "\"existing\""
        );
        let job = store::claim_with_resolution(
            &pool,
            "account",
            &review.id,
            "resolveObject",
            Some(store::Resolution {
                problem_id: problem.id,
                decision: store::ObjectDecision::Overwrite,
                apply_to_remaining: true,
            }),
        )
        .await
        .unwrap();
        assert_eq!(
            job.review.conflict_decision,
            Some(ConflictDecision::Overwrite)
        );
        run_job(&pool, &job, &source, &target, &cancel)
            .await
            .unwrap();
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 1);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 1);
        assert!(!can_remove_copy(
            &store::entries(&pool, &review.id).await.unwrap()[0]
        ));
        server.abort();
    }

    #[tokio::test]
    async fn changing_the_destination_after_approval_requires_a_new_decision() {
        let state = Arc::new(MockS3 {
            quick: true,
            existing_target: true,
            different_target: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let cancel = CancellationToken::new();
        assert!(run_job(&pool, &job, &source, &target, &cancel)
            .await
            .is_err());
        store::phase(&pool, &review.id, "waitingObject", false, None)
            .await
            .unwrap();
        let problem = store::list(&pool, "account")
            .await
            .unwrap()
            .pop()
            .unwrap()
            .problem
            .unwrap()
            .0;
        let job = store::claim_with_resolution(
            &pool,
            "account",
            &review.id,
            "resolveObject",
            Some(store::Resolution {
                problem_id: problem.id,
                decision: store::ObjectDecision::Overwrite,
                apply_to_remaining: true,
            }),
        )
        .await
        .unwrap();
        state.changed_existing.store(true, Ordering::SeqCst);
        assert!(run_job(&pool, &job, &source, &target, &cancel)
            .await
            .is_err());
        let entries = store::entries(&pool, &review.id).await.unwrap();
        let current = entries[0]
            .problem
            .as_ref()
            .unwrap()
            .destination
            .as_ref()
            .unwrap();
        assert_eq!(current.snapshot.etag, "\"newer\"");
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 0);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
        server.abort();
    }

    #[tokio::test]
    async fn skipping_an_error_preserves_its_source_and_scope_of_the_policy() {
        let state = Arc::new(MockS3 {
            corrupt_copy: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let cancel = CancellationToken::new();
        assert!(run_job(&pool, &job, &source, &target, &cancel)
            .await
            .is_err());
        store::phase(&pool, &review.id, "waitingObject", false, None)
            .await
            .unwrap();
        let problem = store::list(&pool, "account")
            .await
            .unwrap()
            .pop()
            .unwrap()
            .problem
            .unwrap()
            .0;
        assert!(problem.destination.is_none());
        let job = store::claim_with_resolution(
            &pool,
            "account",
            &review.id,
            "resolveObject",
            Some(store::Resolution {
                problem_id: problem.id,
                decision: store::ObjectDecision::Skip,
                apply_to_remaining: true,
            }),
        )
        .await
        .unwrap();
        assert!(job.review.skip_object_errors);
        assert_eq!(job.review.conflict_decision, None);
        run_job(&pool, &job, &source, &target, &cancel)
            .await
            .unwrap();
        let status = store::list(&pool, "account").await.unwrap().pop().unwrap();
        assert_eq!(status.phase, "completedWithSkips");
        assert_eq!(status.skipped, 1);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
        server.abort();
    }

    #[tokio::test]
    async fn quick_move_rejects_same_size_and_count_with_a_wrong_destination_key() {
        let state = Arc::new(MockS3 {
            quick: true,
            wrong_key: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert!(result
            .unwrap_err()
            .message
            .contains("Missing destination object"));
        assert!(!entries[0].deleted);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn quick_move_rejects_replaced_destination_version_with_the_same_etag() {
        let state = Arc::new(MockS3 {
            quick: true,
            replace_version: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert!(result
            .unwrap_err()
            .message
            .contains("Destination version changed"));
        assert!(!entries[0].deleted);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn quick_move_rejects_replaced_source_version_with_the_same_etag() {
        let state = Arc::new(MockS3 {
            quick: true,
            replace_source_version: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert!(result
            .unwrap_err()
            .message
            .contains("Source version changed"));
        assert!(!entries[0].deleted);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn pauses_a_cross_region_move_before_writes_until_encryption_is_approved() {
        let state = Arc::new(MockS3 {
            quick: true,
            cross_region: true,
            ..Default::default()
        });
        let (server, source, target) = mock_s3(state.clone()).await;
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        store::migrate(&pool).await.unwrap();
        let review = mock_plan(&pool, &source, &target, &state).await;
        let job = store::claim(&pool, "account", &review.id, "start")
            .await
            .unwrap();
        let cancel = CancellationToken::new();
        run_job(&pool, &job, &source, &target, &cancel)
            .await
            .unwrap();
        let pending = store::get(&pool, "account", &review.id).await.unwrap();
        assert_eq!(pending.phase, "waitingEncryption");
        assert!(pending.review.weaker_encryption);
        assert_eq!(state.copy_requests.load(Ordering::SeqCst), 0);
        assert!(store::claim(&pool, "account", &review.id, "resume")
            .await
            .is_err());
        let approved = store::claim(&pool, "account", &review.id, "approveEncryption")
            .await
            .unwrap();
        run_job(&pool, &approved, &source, &target, &cancel)
            .await
            .unwrap();
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 1);
        server.abort();
    }

    #[tokio::test]
    async fn moves_only_after_the_copy_is_verified_and_source_is_unchanged() {
        let state = Arc::new(MockS3::default());
        let (result, entries) = mock_move(state.clone()).await;
        result.unwrap();
        assert!(entries[0].verified.is_some());
        assert!(entries[0].deleted);
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 1);
        assert_eq!(state.head_requests.load(Ordering::SeqCst), 4);
        assert_eq!(state.tag_requests.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn leaves_source_intact_if_the_copy_fails_verification() {
        let state = Arc::new(MockS3 {
            corrupt_copy: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert_eq!(
            result.unwrap_err().code.as_ref(),
            "S3TransferVerificationFailed"
        );
        assert!(entries[0].receipt.is_some());
        assert!(entries[0].verified.is_none());
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn leaves_source_intact_if_it_changes_after_a_successful_copy() {
        let state = Arc::new(MockS3 {
            change_after_copy: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert!(result.unwrap_err().message.contains("Source changed"));
        assert!(entries[0].verified.is_some());
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }
    #[tokio::test]
    async fn records_keys_rejected_inside_a_successful_delete_objects_response() {
        let state = Arc::new(MockS3 {
            reject_delete: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert!(result.unwrap_err().message.contains("could not be deleted"));
        assert!(entries[0].verified.is_some());
        assert!(entries[0].delete_attempted);
        assert!(!entries[0].deleted);
        assert!(entries[0]
            .error
            .as_deref()
            .unwrap()
            .contains("AccessDenied"));
        assert!(!state.source_deleted.load(Ordering::SeqCst));
    }
    #[tokio::test]
    async fn streams_both_copies_when_no_full_checksum_is_available() {
        let state = Arc::new(MockS3 {
            stream_check: true,
            corrupt_copy: true,
            ..Default::default()
        });
        let (result, entries) = mock_move(state.clone()).await;
        assert_eq!(
            result.unwrap_err().code.as_ref(),
            "S3TransferVerificationFailed"
        );
        assert!(entries[0].verified.is_none());
        assert_eq!(state.delete_requests.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn scans_past_the_first_page_and_preserves_unicode_and_spaces() {
        let (server, source, _) = mock_s3(Arc::new(MockS3 {
            paginated: true,
            ..Default::default()
        }))
        .await;
        let entries = source.scan("from/").await.unwrap();
        server.abort();
        assert_eq!(entries.len(), 1001);
        assert!(entries.contains_key("from/目录 file"));
    }
}
