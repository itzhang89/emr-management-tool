use crate::aws::s3_transfer::objects::{Identity, Object, Receipt, Snapshot};
use crate::aws::s3_transfer::{ConflictDecision, Review};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use sqlx::{FromRow, SqlitePool};

#[derive(Debug, Clone, FromRow)]
pub struct Job {
    pub id: String,
    pub account_id: String,
    pub review: Json<Review>,
    pub phase: String,
    pub committed: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectProblem {
    pub id: String,
    pub source: String,
    pub target: String,
    pub message: String,
    pub destination: Option<Identity>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ObjectDecision {
    Skip,
    Overwrite,
    Retry,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    pub problem_id: String,
    pub decision: ObjectDecision,
    #[serde(default)]
    pub apply_to_remaining: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub source: String,
    pub target: String,
    pub object: Option<Object>,
    #[serde(default)]
    pub planned_snapshot: Option<Snapshot>,
    pub existing: Option<Identity>,
    pub upload: Option<String>,
    pub writing: bool,
    pub receipt: Option<Receipt>,
    pub verified: Option<Identity>,
    pub delete_attempted: bool,
    pub deleted: bool,
    pub cleaned: bool,
    pub error: Option<String>,
    #[serde(default)]
    pub problem: Option<ObjectProblem>,
    #[serde(default)]
    pub overwrite: Option<Identity>,
    #[serde(default)]
    pub skipped: bool,
}

impl Entry {
    pub fn object(&self) -> AppResult<&Object> {
        self.object
            .as_ref()
            .ok_or_else(|| AppError::storage("S3 object preflight is incomplete."))
    }

    pub fn snapshot(&self) -> AppResult<&Snapshot> {
        self.planned_snapshot
            .as_ref()
            .or_else(|| self.object.as_ref().map(|object| &object.identity.snapshot))
            .ok_or_else(|| AppError::storage("S3 object snapshot is missing."))
    }
}

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub review: Json<Review>,
    pub phase: String,
    pub committed: bool,
    pub error: Option<String>,
    pub checked: i64,
    pub copied: i64,
    pub verified: i64,
    pub deleted: i64,
    pub skipped: i64,
    pub problem: Option<Json<ObjectProblem>>,
}

pub async fn migrate(pool: &SqlitePool) -> AppResult<()> {
    for statement in [
        "create table if not exists s3_transfer_jobs (
            id text primary key, account_id text not null, owner text not null,
            review text not null, phase text not null, committed integer not null default 0,
            error text, created_at integer not null default (unixepoch())
        )",
        "create index if not exists s3_transfer_account on s3_transfer_jobs(account_id, created_at)",
        "create table if not exists s3_transfer_entries (
            job_id text not null references s3_transfer_jobs(id) on delete cascade,
            source text not null, entry text not null, primary key (job_id, source)
        )",
    ] {
        sqlx::query(statement).execute(pool).await.map_err(storage)?;
    }
    Ok(())
}

fn storage(error: sqlx::Error) -> AppError {
    AppError::storage(error.to_string())
}

pub async fn plan(
    pool: &SqlitePool,
    account_id: &str,
    review: &Review,
    entries: &[Entry],
) -> AppResult<()> {
    let mut tx = pool.begin().await.map_err(storage)?;
    sqlx::query(
        "delete from s3_transfer_jobs where phase = 'planned' and created_at < unixepoch() - 3600",
    )
    .execute(&mut *tx)
    .await
    .map_err(storage)?;
    sqlx::query("insert into s3_transfer_jobs(id, account_id, owner, review, phase) values(?, ?, ?, ?, 'planned')")
        .bind(&review.id).bind(account_id).bind(&review.owner).bind(Json(review))
        .execute(&mut *tx).await.map_err(storage)?;
    for batch in entries.chunks(200) {
        let mut insert =
            sqlx::QueryBuilder::new("insert into s3_transfer_entries (job_id, source, entry) ");
        insert.push_values(batch, |mut row, entry| {
            row.push_bind(&review.id)
                .push_bind(&entry.source)
                .push_bind(Json(entry));
        });
        insert.build().execute(&mut *tx).await.map_err(storage)?;
    }
    tx.commit().await.map_err(storage)
}

pub async fn get(pool: &SqlitePool, account_id: &str, id: &str) -> AppResult<Job> {
    sqlx::query_as::<_, Job>(
        "select id, account_id, review, phase, committed, error
        from s3_transfer_jobs where id = ? and account_id = ?",
    )
    .bind(id)
    .bind(account_id)
    .fetch_optional(pool)
    .await
    .map_err(storage)?
    .ok_or_else(|| AppError::validation("S3 transfer task was not found."))
}

#[cfg(test)]
pub async fn claim(pool: &SqlitePool, account_id: &str, id: &str, action: &str) -> AppResult<Job> {
    claim_with_resolution(pool, account_id, id, action, None).await
}

pub async fn claim_with_resolution(
    pool: &SqlitePool,
    account_id: &str,
    id: &str,
    action: &str,
    resolution: Option<Resolution>,
) -> AppResult<Job> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
    let mut job: Job = sqlx::query_as(
        "select id, account_id, review, phase, committed, error
        from s3_transfer_jobs where id = ? and account_id = ?",
    )
    .bind(id)
    .bind(account_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(storage)?
    .ok_or_else(|| AppError::validation("S3 transfer task was not found."))?;
    let phase = match (action, job.phase.as_str(), job.committed) {
        ("start", "planned", false)
        | (
            "resume",
            "inspecting" | "copying" | "verifying" | "failed" | "paused" | "encryptionUnknown",
            false,
        )
        | ("approveEncryption", "waitingEncryption", false)
        | ("resolveObject", "waitingObject", false) => "inspecting",
        ("resume", "deleting" | "failed", true) => "deleting",
        (
            "cleanup",
            "inspecting" | "copying" | "verifying" | "failed" | "paused" | "waitingEncryption"
            | "encryptionUnknown" | "waitingObject" | "cleaning" | "cleanupFailed",
            false,
        ) => "cleaning",
        _ => {
            return Err(AppError::validation(
                "This action is unavailable for the current task state.",
            ))
        }
    };
    let conflicts: Vec<Json<Review>> = sqlx::query_scalar(
        "select review from s3_transfer_jobs
        where owner = ? and id != ? and phase not in ('planned', 'completed', 'completedWithSkips', 'cleaned')",
    )
    .bind(&job.review.owner)
    .bind(&job.id)
    .fetch_all(&mut *tx)
    .await
    .map_err(storage)?;
    if conflicts.iter().any(|other| job.review.overlaps(other)) {
        return Err(AppError::validation(
            "Another S3 transfer holds the source or destination path.",
        ));
    }
    if action == "approveEncryption" {
        if job.review.encryption_risk_rank == 0 {
            return Err(AppError::validation(
                "No encryption warning is awaiting approval.",
            ));
        }
        job.review.approved_encryption_rank = Some(job.review.encryption_risk_rank);
    }
    if action == "resolveObject" {
        let resolution = resolution
            .ok_or_else(|| AppError::validation("Choose how to handle the S3 object."))?;
        let pending: Json<Entry> = sqlx::query_scalar(
            "select entry from s3_transfer_entries where job_id = ? and json_extract(entry, '$.problem.id') = ?",
        ).bind(id).bind(&resolution.problem_id).fetch_optional(&mut *tx).await.map_err(storage)?
            .ok_or_else(|| AppError::validation("The S3 object decision is no longer pending."))?;
        let mut entry = pending.0;
        let problem = entry
            .problem
            .take()
            .ok_or_else(|| AppError::storage("Missing S3 object decision."))?;
        let conflict_decision = match resolution.decision {
            ObjectDecision::Skip => {
                entry.skipped = true;
                entry.error = Some(problem.message);
                Some(ConflictDecision::Skip)
            }
            ObjectDecision::Overwrite => {
                entry.overwrite = Some(problem.destination.clone().ok_or_else(|| {
                    AppError::validation("Only an existing destination object can be overwritten.")
                })?);
                entry.error = None;
                Some(ConflictDecision::Overwrite)
            }
            ObjectDecision::Retry => {
                entry.error = None;
                None
            }
        };
        if let Some(decision) = conflict_decision.filter(|_| resolution.apply_to_remaining) {
            if problem.destination.is_some() {
                job.review.conflict_decision = Some(decision);
            } else {
                job.review.skip_object_errors = true;
            }
        }
        sqlx::query("update s3_transfer_entries set entry = ? where job_id = ? and source = ?")
            .bind(Json(&entry))
            .bind(id)
            .bind(&entry.source)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
    }
    let changed = sqlx::query(
        "update s3_transfer_jobs set phase = ?, review = ?, error = null where id = ?
        and (phase != 'planned' or created_at >= unixepoch() - 3600)",
    )
    .bind(phase)
    .bind(&job.review)
    .bind(id)
    .execute(&mut *tx)
    .await
    .map_err(storage)?
    .rows_affected();
    if changed != 1 {
        return Err(AppError::validation(
            "The S3 transfer review expired. Preview the transfer again.",
        ));
    }
    tx.commit().await.map_err(storage)?;
    Ok(Job {
        phase: phase.to_owned(),
        error: None,
        ..job
    })
}

pub async fn list(pool: &SqlitePool, account_id: &str) -> AppResult<Vec<Status>> {
    sqlx::query_as(
        "select j.review, j.phase, j.committed, j.error,
        coalesce(e.checked, json_extract(j.review, '$.total')) as checked,
        coalesce(e.copied, json_extract(j.review, '$.total')) as copied,
        case when j.phase = 'completed' then json_extract(j.review, '$.total')
             else coalesce(e.verified, 0) end as verified,
        case when j.phase = 'completed' and j.committed then json_extract(j.review, '$.total')
             else coalesce(e.deleted, 0) end as deleted,
        coalesce(e.skipped, 0) as skipped,
        case when j.phase = 'waitingObject' then (
            select json_extract(entry, '$.problem') from s3_transfer_entries
            where job_id = j.id and json_extract(entry, '$.problem') is not null order by source limit 1
        ) end as problem
        from s3_transfer_jobs j
        left join (
            select job_id, sum(json_extract(entry,'$.object') is not null) as checked,
            sum(json_extract(entry,'$.receipt') is not null or json_extract(entry,'$.verified') is not null) as copied,
            sum(json_extract(entry,'$.verified') is not null) as verified,
            sum(json_extract(entry,'$.deleted')) as deleted,
            sum(coalesce(json_extract(entry,'$.skipped'), 0)) as skipped
            from s3_transfer_entries
            where job_id in (select id from s3_transfer_jobs where account_id = ?
                and phase not in ('planned', 'completed', 'cleaned'))
            group by job_id
        ) e on e.job_id = j.id
        where j.account_id = ? and j.phase != 'planned'
        order by j.created_at desc, j.id desc",
    )
    .bind(account_id)
    .bind(account_id)
    .fetch_all(pool)
    .await
    .map_err(storage)
}

pub async fn has_object_problem(pool: &SqlitePool, id: &str) -> AppResult<bool> {
    sqlx::query_scalar("select exists (select 1 from s3_transfer_entries where job_id = ? and json_extract(entry, '$.problem') is not null)")
        .bind(id).fetch_one(pool).await.map_err(storage)
}

pub async fn entries(pool: &SqlitePool, id: &str) -> AppResult<Vec<Entry>> {
    let rows: Vec<Json<Entry>> = sqlx::query_scalar(
        "select entry from s3_transfer_entries where job_id = ? order by source",
    )
    .bind(id)
    .fetch_all(pool)
    .await
    .map_err(storage)?;
    Ok(rows.into_iter().map(|row| row.0).collect())
}

pub async fn save(pool: &SqlitePool, id: &str, entry: &Entry) -> AppResult<()> {
    let changed =
        sqlx::query("update s3_transfer_entries set entry = ? where job_id = ? and source = ?")
            .bind(Json(entry))
            .bind(id)
            .bind(&entry.source)
            .execute(pool)
            .await
            .map_err(storage)?
            .rows_affected();
    if changed != 1 {
        return Err(AppError::storage(
            "S3 transfer entry could not be persisted.",
        ));
    }
    Ok(())
}

pub async fn update_review(pool: &SqlitePool, review: &Review) -> AppResult<()> {
    sqlx::query("update s3_transfer_jobs set review = ? where id = ?")
        .bind(Json(review))
        .bind(&review.id)
        .execute(pool)
        .await
        .map_err(storage)?;
    Ok(())
}

pub async fn phase(
    pool: &SqlitePool,
    id: &str,
    phase: &str,
    commit: bool,
    error: Option<&str>,
) -> AppResult<()> {
    sqlx::query(
        "update s3_transfer_jobs set phase = ?, committed = committed or ?, error = ? where id = ?",
    )
    .bind(phase)
    .bind(commit)
    .bind(error)
    .bind(id)
    .execute(pool)
    .await
    .map_err(storage)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aws::s3_transfer::{Location, Operation};

    fn review(id: &str, source: &str, target: &str) -> Review {
        let location = |key: &str| Location {
            bucket: "bucket".into(),
            key: key.into(),
        };
        Review {
            id: id.into(),
            owner: "123456789012".into(),
            operation: Operation::Move,
            source: location(source),
            target: location(target),
            source_region: "us-east-1".into(),
            target_region: "us-east-1".into(),
            example_source: source.into(),
            example_target: target.into(),
            total: 1,
            bytes: 1,
            stream_bytes: Some(2),
            verification: Default::default(),
            conflict_decision: None,
            skip_object_errors: false,
            encryption_risk_rank: 0,
            approved_encryption_rank: None,
            settings: Default::default(),
            source_versioning: None,
            weaker_encryption: false,
            kms: false,
            archive_restore: false,
            target_marker: None,
        }
    }

    #[test]
    fn legacy_reviews_keep_detailed_verification_and_their_estimated_bytes() {
        let mut payload = serde_json::to_value(review("legacy", "from/", "to/")).unwrap();
        payload.as_object_mut().unwrap().remove("verification");
        let loaded: Review = serde_json::from_value(payload).unwrap();
        assert_eq!(
            loaded.verification,
            crate::aws::s3_transfer::Verification::Detailed
        );
        assert_eq!(loaded.stream_bytes, Some(2));
    }

    #[tokio::test]
    async fn persistent_tasks_reserve_both_paths_across_profiles_for_the_same_aws_account() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        migrate(&pool).await.unwrap();
        let first = review("first", "from/", "to/");
        let conflicting = review("conflicting", "to/nested/", "elsewhere/");
        let sibling = review("sibling", "from2/", "to2/");
        plan(&pool, "profile-a", &first, &[]).await.unwrap();
        plan(&pool, "profile-b", &conflicting, &[]).await.unwrap();
        plan(&pool, "profile-b", &sibling, &[]).await.unwrap();
        claim(&pool, "profile-a", "first", "start").await.unwrap();
        phase(&pool, "first", "paused", false, None).await.unwrap();

        assert!(claim(&pool, "profile-b", "first", "resume").await.is_err());
        assert!(claim(&pool, "profile-b", "conflicting", "start")
            .await
            .is_err());
        assert!(claim(&pool, "profile-b", "sibling", "start").await.is_ok());
        assert!(claim(&pool, "profile-a", "first", "cleanup").await.is_ok());
        phase(&pool, "first", "cleaned", false, None).await.unwrap();
        assert!(claim(&pool, "profile-b", "conflicting", "start")
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn recovering_a_task_after_source_deletion_starts_cannot_clean_its_copies() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        migrate(&pool).await.unwrap();
        plan(&pool, "profile", &review("task", "from/", "to/"), &[])
            .await
            .unwrap();
        claim(&pool, "profile", "task", "start").await.unwrap();
        phase(&pool, "task", "deleting", true, None).await.unwrap();
        phase(&pool, "task", "failed", false, Some("one pending object"))
            .await
            .unwrap();

        assert!(claim(&pool, "profile", "task", "cleanup").await.is_err());
        let resumed = claim(&pool, "profile", "task", "resume").await.unwrap();
        assert!(resumed.committed);
        assert_eq!(resumed.phase, "deleting");
    }
}
