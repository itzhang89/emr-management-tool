//! The real [`JobDataSource`]: the MCP tools' view of AWS, backed by the app's
//! own SDK clients and SQLite job history.
//!
//! This replaces the old Node→HTTP bridge (`mcp_bridge.rs`): the tools now call
//! straight into the same code paths the desktop UI uses, so there is no
//! cross-process DTO to keep in sync.

use std::collections::VecDeque;
use std::io::Write;

use tauri::AppHandle;
use tokio::io::AsyncReadExt;

use crate::aws::runtime::{runtime_for_context, AwsRuntime};
use crate::db::repository;
use crate::error::{AppError, AppResult};
use crate::mcp::log_destinations;
use crate::mcp::tools::analyze_job_failure::{
    FoundJob, JobDataSource, JobLookup, JobRef, JobScope, LogEvent, LogObject, LogSelection,
};
use crate::models::{AwsAccount, AwsCommandContext, JobLogConfiguration, JobRunSummary};

/// Bounded pagination, matching the limit the app uses elsewhere so a huge
/// account cannot loop forever.
const MAX_EMR_PAGINATION_PAGES: usize = 100;

/// The production [`JobDataSource`]: the MCP tools' view of AWS, backed by the
/// app's own SDK clients and SQLite job history.
///
/// This replaces the old Node→HTTP bridge (`mcp_bridge.rs`): the tools now call
/// straight into the same code paths the desktop UI uses, so there is no
/// cross-process DTO to keep in sync.
///
/// The wrapper holds an `Option<AppHandle>` so a raw variant can be built for
/// unit tests, where no real Tauri runtime exists. Tool methods check the
/// handle before touching it and return a readable error instead of panicking.
pub struct AppJobDataSource {
    app: Option<AppHandle>,
}

impl AppJobDataSource {
    pub fn new(app: AppHandle) -> Self {
        Self { app: Some(app) }
    }

    /// Construct a data source for tests that never reach AWS: every tool
    /// fails with a "no app handle" error rather than panicking, which is what
    /// the transport tests assert on (they only verify the handshake and tool
    /// advertisement).
    #[doc(hidden)]
    #[cfg(test)]
    pub fn new_unavailable_for_test() -> Self {
        Self { app: None }
    }

    /// The app handle, for tool families (DBHub SQL) that resolve connections
    /// themselves rather than going through a JobDataSource method. Returns a
    /// readable error instead of panicking in test mode.
    pub fn app(&self) -> AppResult<&AppHandle> {
        self.app
            .as_ref()
            .ok_or_else(|| AppError::internal("MCP data source has no app handle (test mode)."))
    }
}

/// Project a job-history row into the shape the tools consume.
fn job_ref_from_summary(job: &JobRunSummary) -> JobRef {
    let describe = job.describe_details.as_ref();
    JobRef {
        id: job.id.clone(),
        name: Some(job.name.clone()).filter(|name| !name.is_empty()),
        state: job.state.clone(),
        virtual_cluster_id: job.virtual_cluster_id.clone(),
        created_at: Some(job.created_at.clone()).filter(|value| !value.is_empty()),
        finished_at: job.finished_at.clone(),
        started_at: job.started_at.clone(),
        failure_reason: describe.and_then(|d| d.failure_reason.clone()),
        state_details: describe.and_then(|d| d.state_details.clone()),
        release_label: describe.and_then(|d| d.release_label.clone()),
        driver: describe.and_then(|d| d.job_driver.clone()),
        application: describe.and_then(|d| {
            d.configuration_overrides
                .as_ref()?
                .get("applicationConfiguration")
                .cloned()
        }),
        log_destinations: log_destinations::resolve(
            &job.id,
            &job.virtual_cluster_id,
            describe.and_then(|details| details.configuration_overrides.as_ref()),
        ),
    }
}

async fn resolve_cached_job(
    pool: &sqlx::SqlitePool,
    account: &AwsAccount,
    summary: &JobRunSummary,
    fetch_configuration: impl std::future::Future<Output = AppResult<JobLogConfiguration>>,
) -> AppResult<JobRef> {
    let mut job = job_ref_from_summary(summary);
    if !job.log_destinations.is_empty() || job.virtual_cluster_id.is_empty() {
        return Ok(job);
    }

    let resolve = |config: &JobLogConfiguration| {
        log_destinations::resolve_monitoring(
            &summary.id,
            &summary.virtual_cluster_id,
            config.s3_log_uri.as_deref(),
            config.cloud_watch_log_group_name.as_deref(),
            config.cloud_watch_log_stream_name_prefix.as_deref(),
        )
    };
    if let Ok(Some(config)) =
        repository::get_job_log_configuration(pool, account, &job.virtual_cluster_id, &job.id).await
    {
        job.log_destinations = resolve(&config);
        if !job.log_destinations.is_empty() {
            return Ok(job);
        }
    }

    // Terminal history rows can lack monitoring settings too. The live lookup
    // bypasses that history and refreshes the separate log configuration cache.
    job.log_destinations = resolve(&fetch_configuration.await?);
    Ok(job)
}

impl JobScope {
    fn matches(&self, job: &JobRunSummary) -> bool {
        job.account_id.as_ref() == Some(&self.account_id)
            && job.region.as_ref() == Some(&self.region)
            && !job.virtual_cluster_id.is_empty()
    }
}

impl AppJobDataSource {
    async fn runtime(&self, scope: &JobScope) -> AppResult<AwsRuntime> {
        let runtime = runtime_for_context(
            self.app()?,
            AwsCommandContext {
                account_id: Some(scope.account_id.clone()),
            },
        )
        .await?;
        if !runtime.account.is_active || runtime.account.region != scope.region {
            return Err(AppError::validation(
                "AWS account or region changed during diagnosis.",
            ));
        }
        Ok(runtime)
    }
}

impl JobDataSource for AppJobDataSource {
    async fn find_job(&self, job_id: &str, lookup: JobLookup) -> AppResult<FoundJob> {
        let pool = repository::pool().await?;
        let account = repository::active_aws_account(&pool)
            .await?
            .ok_or_else(|| AppError::validation("Select an AWS account first."))?;
        let scope = JobScope {
            account_id: account.id.clone(),
            region: account.region.clone(),
        };
        let history = repository::get_job_history(&pool, job_id).await?;
        let cached = history.as_ref().filter(|job| scope.matches(job));
        if let Some(job) = cached {
            match lookup {
                JobLookup::Summary => {
                    return Ok(FoundJob {
                        job: job_ref_from_summary(job),
                        scope,
                    })
                }
                JobLookup::Logs => {
                    let job = resolve_cached_job(&pool, &account, job, async {
                        crate::commands::emr::fetch_job_log_configuration(
                            self.app()?,
                            &pool,
                            &account.id,
                            job_id,
                            &job.virtual_cluster_id,
                        )
                        .await
                    })
                    .await?;
                    return Ok(FoundJob { job, scope });
                }
                JobLookup::Diagnosis => {}
            }
        }
        let runtime = self.runtime(&scope).await?;
        let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
        let clusters = match cached {
            Some(job) => vec![job.virtual_cluster_id.clone()],
            None => list_virtual_cluster_ids(&client).await?,
        };
        let mut failure = None;
        for cluster_id in clusters {
            match crate::commands::emr::fetch_job_for_diagnosis(
                &client,
                &pool,
                &account,
                job_id,
                &cluster_id,
            )
            .await
            {
                Ok(mut job) => {
                    if job.id != job_id
                        || job.virtual_cluster_id != cluster_id
                        || !scope.matches(&job)
                    {
                        return Err(AppError::validation("Unexpected EMR job identity."));
                    }
                    let projected = job_ref_from_summary(&job);
                    if history.is_none() && !job.created_at.is_empty() {
                        // Keep only the normal history summary. A live description
                        // contains roles, tokens and other non-diagnostic details.
                        job.describe_details = None;
                        repository::upsert_job_history(&pool, &job).await?;
                    }
                    return Ok(FoundJob {
                        job: projected,
                        scope,
                    });
                }
                Err(error) if error.code.as_ref() == "ResourceNotFoundException" => continue,
                Err(error) => failure = Some(error),
            }
        }
        Err(failure.unwrap_or_else(|| {
            AppError::validation("Job not found in the active AWS account and region.")
        }))
    }

    async fn list_s3_objects(
        &self,
        scope: &JobScope,
        bucket: &str,
        prefix: &str,
    ) -> AppResult<Vec<LogObject>> {
        let runtime = self.runtime(scope).await?;
        let client = crate::aws::s3_client::client_for_bucket(&runtime, bucket).await?;

        let mut pages = client
            .list_objects_v2()
            .bucket(bucket)
            .prefix(prefix)
            .into_paginator()
            .send();
        // Classify each object the same way the desktop Logs page does, so the
        // tool can tell controller (control-logs/…) from driver/executor pods.
        let job_id = crate::emr_log_path::job_id_from_prefix(prefix).unwrap_or_default();
        let mut objects = Vec::new();
        while let Some(page) = pages.next().await {
            let response = page.map_err(|error| AppError::aws_sdk("s3", error))?;
            for object in response.contents() {
                let key = object.key().unwrap_or_default();
                if key.is_empty() || key.ends_with('/') {
                    continue;
                }
                if object.size() == Some(0) {
                    continue;
                }
                let normalized_key = key.strip_suffix(".gz").unwrap_or(key);
                let log_type = crate::emr_log_path::parse_emr_log_path(normalized_key, &job_id)
                    .map(|parsed| parsed.log_type)
                    // Objects outside the pod-log subtrees (e.g. job-metadata.log)
                    // have no pod identity; keep them listed but unclassified.
                    .unwrap_or_else(|| "sparkLog".to_string());
                objects.push((
                    object.last_modified().cloned(),
                    LogObject {
                        s3_key: key.to_string(),
                        log_type,
                    },
                ));
            }
        }
        // Rotation suffixes are not necessarily lexicographic timestamps.
        objects.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
        Ok(objects.into_iter().map(|(_, object)| object).collect())
    }

    async fn get_s3_object(&self, scope: &JobScope, bucket: &str, key: &str) -> AppResult<String> {
        let runtime = self.runtime(scope).await?;
        let client = crate::aws::s3_client::client_for_bucket(&runtime, bucket).await?;

        let response = client
            .get_object()
            .bucket(bucket)
            .key(key)
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        decode_s3_text_object(key, response.body).await
    }

    async fn get_logs(
        &self,
        scope: &JobScope,
        selection: &LogSelection<'_>,
        log_group_name: &str,
        stream_name_prefix: &str,
        limit: i32,
    ) -> AppResult<Vec<LogEvent>> {
        let runtime = self.runtime(scope).await?;
        let client = aws_sdk_cloudwatchlogs::Client::new(&runtime.config);

        let log_group = if log_group_name.is_empty() {
            format!("/aws/emr-containers/jobs/{}", selection.job_id)
        } else {
            log_group_name.to_string()
        };

        let mut operation = client
            .filter_log_events()
            .log_group_name(&log_group)
            .limit(limit);
        if stream_name_prefix.is_empty() {
            return Err(AppError::validation("Missing job log stream prefix."));
        }
        // FilterLogEvents accepts stream names or a prefix, never both.
        // Listing may not be permitted for an otherwise readable log group.
        let named = tokio::time::timeout(
            std::time::Duration::from_secs(4),
            selected_streams(&client, &log_group, stream_name_prefix, selection),
        )
        .await
        .ok()
        .flatten();
        operation = match named {
            Some(names) if names.is_empty() => return Ok(Vec::new()),
            Some(names) => operation.set_log_stream_names(Some(names)),
            None => operation.log_stream_name_prefix(stream_name_prefix),
        };

        // FilterLogEvents is oldest-first and can return empty intermediate
        // pages. Keep a bounded tail so the final ETLLogger summary survives.
        // A noisy executor stream must not displace the final driver summary
        // or the controller's first indication of an infrastructure error.
        let mut tails = [EventTail::default(), EventTail::default()];
        let mut pages = operation.into_paginator().send();
        while let Some(page) = pages.next().await {
            let page = page.map_err(|error| AppError::aws_sdk("cloudwatchlogs", error))?;
            for event in page.events() {
                let Some(message) = event.message() else {
                    continue;
                };
                let name = event.log_stream_name().unwrap_or_default();
                if !name.starts_with(stream_name_prefix) {
                    continue;
                }
                let Some(kind) = selection.selected_kind(name) else {
                    continue;
                };
                let controller = kind == "controller";
                let log = LogEvent {
                    message: message.to_owned(),
                    stream_name: name.to_owned(),
                };
                tails[usize::from(controller)].push(log, limit as usize);
            }
        }
        Ok(tails.into_iter().flat_map(EventTail::into_events).collect())
    }
}

async fn selected_streams(
    client: &aws_sdk_cloudwatchlogs::Client,
    group: &str,
    prefix: &str,
    selection: &LogSelection<'_>,
) -> Option<Vec<String>> {
    let mut pages = client
        .describe_log_streams()
        .log_group_name(group)
        .log_stream_name_prefix(prefix)
        .into_paginator()
        .send();
    let mut names = Vec::new();
    while let Some(page) = pages.next().await {
        let page = page.ok()?;
        for name in page
            .log_streams()
            .iter()
            .filter_map(|stream| stream.log_stream_name())
        {
            if name.starts_with(prefix) && selection.selected_kind(name).is_some() {
                names.push(name.to_owned());
                if names.len() > 100 {
                    return None;
                }
            }
        }
    }
    Some(names)
}

/// List the ids of all virtual clusters in an account, across every state
/// (RUNNING, TERMINATED, …) and all pages.
async fn list_virtual_cluster_ids(
    client: &aws_sdk_emrcontainers::Client,
) -> AppResult<Vec<String>> {
    let mut ids = Vec::new();
    let mut next_token: Option<String> = None;
    let mut pages = 0usize;

    loop {
        pages += 1;
        if pages > MAX_EMR_PAGINATION_PAGES {
            crate::diagnostics::append_log_line(
                "WARN",
                "mcp find_job: stopped ListVirtualClusters pagination after reaching the page limit.",
            );
            break;
        }

        let mut operation = client.list_virtual_clusters();
        if let Some(token) = next_token.as_deref() {
            operation = operation.next_token(token);
        }
        let response = operation
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("emr-containers", error))?;

        ids.extend(
            response
                .virtual_clusters()
                .iter()
                .filter_map(|cluster| cluster.id().map(ToString::to_string)),
        );

        next_token = response.next_token().map(String::from);
        if next_token.is_none() {
            break;
        }
    }

    Ok(ids)
}

// Limit decoded data per object/tier, including compressed log archives.
const MAX_LOG_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
struct EventTail {
    truncated: bool,
    bytes: usize,
    events: VecDeque<LogEvent>,
}

impl EventTail {
    fn push(&mut self, event: LogEvent, limit: usize) {
        self.bytes += event.message.len();
        self.events.push_back(event);
        while self.events.len() > limit || self.bytes > MAX_LOG_BYTES {
            let Some(first) = self.events.pop_front() else {
                break;
            };
            self.bytes -= first.message.len();
            self.truncated = true;
        }
    }

    fn into_events(mut self) -> VecDeque<LogEvent> {
        if self.truncated {
            if let Some(first) = self.events.front_mut() {
                first.message.insert_str(0, "[earlier log lines omitted]\n");
            }
        }
        self.events
    }
}

#[derive(Default)]
struct LogTail {
    bytes: VecDeque<u8>,
    truncated: bool,
}

impl Write for LogTail {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let discard = (self.bytes.len() + buf.len()).saturating_sub(MAX_LOG_BYTES);
        self.truncated |= discard > 0;
        self.bytes.drain(..discard.min(self.bytes.len()));
        self.bytes
            .extend(&buf[buf.len().saturating_sub(MAX_LOG_BYTES)..]);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl LogTail {
    fn text(mut self) -> String {
        let text = String::from_utf8_lossy(self.bytes.make_contiguous());
        if self.truncated {
            // The first line may start in the middle of a sensitive value.
            let whole = text.split_once('\n').map_or("", |(_, rest)| rest);
            format!("[earlier log lines omitted]\n{whole}")
        } else {
            text.into_owned()
        }
    }
}

/// Decode as the SDK streams the body. Never hold the full compressed and
/// decompressed copies of a long-running driver's log in memory together.
async fn decode_s3_text_object(
    key: &str,
    body: aws_sdk_s3::primitives::ByteStream,
) -> AppResult<String> {
    let invalid = |e| AppError::internal(format!("Failed to read S3 log: {e}"));
    let mut reader = body.into_async_read();
    let mut prefix = Vec::with_capacity(2);
    (&mut reader)
        .take(2)
        .read_to_end(&mut prefix)
        .await
        .map_err(invalid)?;
    let mut tail = LogTail::default();
    let mut gzip = (key.ends_with(".gz") || prefix == [0x1f, 0x8b])
        .then(|| flate2::write::MultiGzDecoder::new(LogTail::default()));
    let output: &mut (dyn Write + Send) = match &mut gzip {
        Some(decoder) => decoder,
        None => &mut tail,
    };
    output.write_all(&prefix).map_err(invalid)?;
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = reader.read(&mut buf).await.map_err(invalid)?;
        if n == 0 {
            break;
        }
        output.write_all(&buf[..n]).map_err(invalid)?;
    }
    if let Some(decoder) = gzip {
        tail = decoder.finish().map_err(invalid)?;
    }
    Ok(tail.text())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn decodes_gzip_and_plain_s3_objects() {
        use flate2::write::GzEncoder;
        use std::io::Write;

        let mut encoder = GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(b"ERROR SparkContext: boom").unwrap();
        let gzipped = encoder.finish().unwrap();

        // Suffix-driven and magic-byte-driven detection both decompress.
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr.gz", gzipped.clone().into())
                .await
                .unwrap(),
            "ERROR SparkContext: boom"
        );
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr", gzipped.clone().into())
                .await
                .unwrap(),
            "ERROR SparkContext: boom"
        );
        // Plain text passes through untouched.
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr", b"plain line".to_vec().into())
                .await
                .unwrap(),
            "plain line"
        );
    }

    #[test]
    fn cloudwatch_reports_clipped_tails_and_preserves_the_last_event() {
        let mut tail = EventTail::default();
        for message in ["old", "middle", "final"] {
            tail.push(
                LogEvent {
                    stream_name: "driver-stderr".into(),
                    message: message.into(),
                },
                2,
            );
        }
        let events = tail.into_events();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].message, "[earlier log lines omitted]\nmiddle");
        assert_eq!(events[1].message, "final");
    }

    #[test]
    fn oversized_logs_keep_only_whole_recent_lines() {
        let mut tail = LogTail::default();
        tail.write_all(&vec![b'x'; MAX_LOG_BYTES]).unwrap();
        tail.write_all(b"private-fragment\nTotal jobs: 1").unwrap();
        assert_eq!(tail.text(), "[earlier log lines omitted]\nTotal jobs: 1");
    }

    fn job_summary() -> JobRunSummary {
        JobRunSummary {
            id: "job-1".to_string(),
            name: "nightly".to_string(),
            state: "FAILED".to_string(),
            account_id: Some("acct-1".to_string()),
            region: Some("us-east-1".to_string()),
            virtual_cluster_id: "vc-1".to_string(),
            virtual_cluster_name: None,
            created_at: "2026-08-01T10:00:00Z".to_string(),
            started_at: None,
            finished_at: Some("2026-08-01T10:05:00Z".to_string()),
            duration_seconds: Some(300),
            source_request: None,
            describe_details: Some(crate::models::JobRunDescribeDetails {
                arn: None,
                client_token: None,
                execution_role_arn: None,
                release_label: Some("emr-7.2.0-latest".to_string()),
                created_by: None,
                state_details: Some("pod failed".to_string()),
                failure_reason: Some("USER_ERROR".to_string()),
                tags: None,
                retry_max_attempts: None,
                retry_current_attempt_count: None,
                job_driver: None,
                configuration_overrides: Some(serde_json::json!({
                    "monitoringConfiguration": {
                        "s3MonitoringConfiguration": {"logUri": "s3://bucket/logs/"}
                    }
                })),
            }),
        }
    }

    #[test]
    fn a_cached_job_requires_both_the_active_account_and_region() {
        let mut job = job_summary();
        let scope = JobScope {
            account_id: "acct-1".into(),
            region: "us-east-1".into(),
        };
        assert!(scope.matches(&job));
        job.account_id = Some("other".into());
        assert!(!scope.matches(&job));
        job.account_id = Some("acct-1".into());
        job.region = Some("us-east-2".into());
        assert!(!scope.matches(&job));
        job.region = None;
        assert!(!scope.matches(&job));
    }

    #[test]
    fn projects_a_job_summary_into_a_job_ref() {
        let job = job_ref_from_summary(&job_summary());
        assert_eq!(job.id, "job-1");
        assert_eq!(job.state, "FAILED");
        assert_eq!(job.virtual_cluster_id, "vc-1");
        assert_eq!(job.failure_reason.as_deref(), Some("USER_ERROR"));
        assert_eq!(job.state_details.as_deref(), Some("pod failed"));
        assert_eq!(job.release_label.as_deref(), Some("emr-7.2.0-latest"));
        let s3 = job.log_destinations.s3.unwrap();
        assert_eq!(s3.bucket, "bucket");
        assert_eq!(s3.prefix, "logs/vc-1/jobs/job-1/");
    }

    #[tokio::test]
    async fn fetches_missing_log_configuration_for_a_cached_terminal_job() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        repository::migrate(&pool).await.unwrap();
        let account: AwsAccount = serde_json::from_value(serde_json::json!({
            "id": "acct-1",
            "name": "test",
            "region": "us-east-1",
            "accessKeyIdMasked": "",
            "isActive": true,
            "createdAt": "2026-08-01T00:00:00Z",
            "updatedAt": "2026-08-01T00:00:00Z"
        }))
        .unwrap();
        repository::upsert_aws_account(&pool, &account)
            .await
            .unwrap();

        let summary = job_summary();
        resolve_cached_job(&pool, &account, &summary, async {
            panic!("a usable history entry should skip the live describe");
        })
        .await
        .unwrap();

        let summary = JobRunSummary {
            describe_details: None,
            ..summary
        };
        // An existing, empty log-cache row must also trigger the live describe.
        let empty = JobLogConfiguration {
            name: summary.name.clone(),
            s3_log_uri: None,
            cloud_watch_log_group_name: None,
            cloud_watch_log_stream_name_prefix: None,
        };
        repository::upsert_job_log_configuration(
            &pool,
            &account,
            &summary.virtual_cluster_id,
            &summary.id,
            &empty,
        )
        .await
        .unwrap();
        let configuration = JobLogConfiguration {
            name: summary.name.clone(),
            s3_log_uri: Some("s3://logs/jobs".to_owned()),
            cloud_watch_log_group_name: Some("/custom/jobs".to_owned()),
            cloud_watch_log_stream_name_prefix: Some("daily".to_owned()),
        };
        let job = resolve_cached_job(&pool, &account, &summary, async {
            Ok(configuration.clone())
        })
        .await
        .unwrap();
        assert_eq!(job.state, "FAILED");
        let s3 = job.log_destinations.s3.as_ref().unwrap();
        assert_eq!(s3.bucket, "logs");
        assert_eq!(s3.prefix, "jobs/vc-1/jobs/job-1/");
        let cloud_watch = job.log_destinations.cloud_watch.as_ref().unwrap();
        assert_eq!(cloud_watch.log_group_name, "/custom/jobs");
        assert_eq!(
            cloud_watch.stream_name_prefix.as_deref(),
            Some("daily/vc-1/jobs/job-1/")
        );

        repository::upsert_job_log_configuration(
            &pool,
            &account,
            &summary.virtual_cluster_id,
            &summary.id,
            &configuration,
        )
        .await
        .unwrap();
        let cached = resolve_cached_job(&pool, &account, &summary, async {
            panic!("a usable log-cache entry should skip the live describe");
        })
        .await
        .unwrap();
        assert_eq!(cached.log_destinations, job.log_destinations);
    }
}
