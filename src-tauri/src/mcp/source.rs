//! The real [`JobDataSource`]: the MCP tools' view of AWS, backed by the app's
//! own SDK clients and SQLite job history.
//!
//! This replaces the old Node→HTTP bridge (`mcp_bridge.rs`): the tools now call
//! straight into the same code paths the desktop UI uses, so there is no
//! cross-process DTO to keep in sync.

use tauri::AppHandle;

use crate::aws::runtime::runtime_for_context;
use crate::db::repository;
use crate::error::{AppError, AppResult};
use crate::mcp::log_destinations;
use crate::mcp::tools::analyze_job_failure::{
    FoundJob, JobDataSource, JobRef, LogEvent, LogObject,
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

    fn handle(&self) -> AppResult<&AppHandle> {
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
) -> JobRef {
    let mut job = job_ref_from_summary(summary);
    if !job.log_destinations.is_empty() || job.virtual_cluster_id.is_empty() {
        return job;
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
            return job;
        }
    }

    // Terminal history rows can lack monitoring settings too. The live lookup
    // bypasses that history and refreshes the separate log configuration cache.
    match fetch_configuration.await {
        Ok(config) => job.log_destinations = resolve(&config),
        Err(error) => crate::diagnostics::append_log_line(
            "WARN",
            &format!(
                "mcp find_job: could not retrieve log configuration for job {} in account {}: {error}",
                job.id, account.id
            ),
        ),
    }
    job
}

impl JobDataSource for AppJobDataSource {
    /// Locate a job by id across every configured account, active account first.
    ///
    /// For each account, use the job history first and fetch missing monitoring
    /// settings directly from the known cluster. On a history miss, enumerate
    /// all virtual clusters, including terminated ones, and describe the job.
    ///
    /// Account/credential errors are logged and skipped rather than aborting the
    /// search, so one misconfigured account can't block lookup in the others.
    async fn find_job(&self, job_id: &str) -> AppResult<FoundJob> {
        let pool = repository::pool().await?;
        let mut accounts = repository::list_aws_accounts(&pool).await?;
        // Active account first so it is always searched before the others;
        // the stable sort keeps the remaining accounts in their name order.
        accounts.sort_by_key(|account| !account.is_active);

        for account in accounts {
            // 1. Local cache first. Job ids are matched exactly; no prefix
            //    matching is allowed anywhere.
            if let Ok(history) = repository::list_job_history(
                &pool,
                Some(&account.id),
                Some(&account.region),
                None,
                None,
                None,
            )
            .await
            {
                if let Some(job) = history.into_iter().find(|job| job.id == job_id) {
                    let resolved = resolve_cached_job(&pool, &account, &job, async {
                        crate::commands::emr::fetch_job_log_configuration(
                            self.handle()?,
                            &pool,
                            &account.id,
                            &job.id,
                            &job.virtual_cluster_id,
                        )
                        .await
                    })
                    .await;
                    return Ok(FoundJob {
                        job: resolved,
                        account_id: Some(account.id.clone()),
                        account_name: Some(account.name.clone()),
                        region: Some(account.region.clone()),
                        found_in_other_account: !account.is_active,
                    });
                }
            }

            // 2. Enumerate virtual clusters and probe each one via AWS.
            let runtime = match runtime_for_context(
                self.handle()?,
                AwsCommandContext {
                    account_id: Some(account.id.clone()),
                },
            )
            .await
            {
                Ok(runtime) => runtime,
                Err(error) => {
                    crate::diagnostics::append_log_line(
                        "WARN",
                        &format!(
                            "mcp find_job: skipping account {} ({}): {error}",
                            account.name, account.id
                        ),
                    );
                    continue;
                }
            };
            let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
            let cluster_ids = match list_virtual_cluster_ids(&client).await {
                Ok(ids) => ids,
                Err(error) => {
                    crate::diagnostics::append_log_line(
                        "WARN",
                        &format!(
                            "mcp find_job: skipping account {} ({}): {error}",
                            account.name, account.id
                        ),
                    );
                    continue;
                }
            };

            for cluster_id in cluster_ids {
                let Ok(response) = client
                    .describe_job_run()
                    .id(job_id)
                    .virtual_cluster_id(&cluster_id)
                    .send()
                    .await
                else {
                    continue;
                };
                let Some(job_run) = response.job_run() else {
                    continue;
                };
                let job = crate::commands::emr::map_job_run(
                    job_run,
                    Some(account.id.clone()),
                    Some(account.region.clone()),
                );
                repository::upsert_job_history(&pool, &job).await?;
                return Ok(FoundJob {
                    job: job_ref_from_summary(&job),
                    account_id: Some(account.id.clone()),
                    account_name: Some(account.name.clone()),
                    region: Some(account.region.clone()),
                    found_in_other_account: !account.is_active,
                });
            }
        }

        Err(AppError::validation(format!(
            "Job {job_id} was not found in any configured account."
        )))
    }

    async fn describe_job(
        &self,
        account_id: Option<&str>,
        job_id: &str,
        virtual_cluster_id: &str,
    ) -> AppResult<JobRef> {
        // Delegate to the same command the desktop UI uses: it resolves the job
        // via AWS when a cluster id is given and falls back to local history.
        let job = crate::commands::emr::describe_job_run(
            self.handle()?.clone(),
            crate::models::JobRunRequest {
                account_id: account_id.map(ToString::to_string),
                id: Some(job_id.to_string()),
                virtual_cluster_id: Some(virtual_cluster_id.to_string()),
                keyword: None,
                next_token: None,
                max_results: None,
                created_after_days: None,
                history_filter: None,
            },
        )
        .await?;
        Ok(job_ref_from_summary(&job))
    }

    async fn list_s3_objects(
        &self,
        account_id: Option<&str>,
        bucket: &str,
        prefix: &str,
    ) -> AppResult<Vec<LogObject>> {
        let runtime = runtime_for_context(
            self.handle()?,
            AwsCommandContext {
                account_id: account_id.map(ToString::to_string),
            },
        )
        .await?;
        let client = aws_sdk_s3::Client::new(&runtime.config);

        let response = client
            .list_objects_v2()
            .bucket(bucket)
            .prefix(prefix)
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;

        // Classify each object the same way the desktop Logs page does, so the
        // tool can tell controller (control-logs/…) from driver/executor pods.
        let job_id = crate::emr_log_path::job_id_from_prefix(prefix).unwrap_or_default();
        let mut objects = Vec::new();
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
            objects.push(LogObject {
                s3_key: key.to_string(),
                log_type,
            });
        }
        Ok(objects)
    }

    async fn get_s3_object(
        &self,
        account_id: Option<&str>,
        bucket: &str,
        key: &str,
    ) -> AppResult<String> {
        let runtime = runtime_for_context(
            self.handle()?,
            AwsCommandContext {
                account_id: account_id.map(ToString::to_string),
            },
        )
        .await?;
        let client = aws_sdk_s3::Client::new(&runtime.config);

        let response = client
            .get_object()
            .bucket(bucket)
            .key(key)
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        let bytes = response
            .body
            .collect()
            .await
            .map_err(|error| AppError::internal(format!("Failed to read S3 object: {error}")))?
            .into_bytes();

        decode_s3_text_object(key, bytes.as_ref())
    }

    async fn get_logs(
        &self,
        account_id: Option<&str>,
        job_id: &str,
        log_group_name: &str,
        stream_name_prefix: &str,
        limit: i32,
    ) -> AppResult<Vec<LogEvent>> {
        let runtime = runtime_for_context(
            self.handle()?,
            AwsCommandContext {
                account_id: account_id.map(ToString::to_string),
            },
        )
        .await?;
        let client = aws_sdk_cloudwatchlogs::Client::new(&runtime.config);

        let log_group = if log_group_name.is_empty() {
            format!("/aws/emr-containers/jobs/{job_id}")
        } else {
            log_group_name.to_string()
        };

        let mut operation = client
            .filter_log_events()
            .log_group_name(&log_group)
            .limit(limit);
        if !stream_name_prefix.is_empty() {
            operation = operation.log_stream_name_prefix(stream_name_prefix);
        }

        let response = operation
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("cloudwatchlogs", error))?;

        Ok(response
            .events()
            .iter()
            .filter_map(|event| {
                Some(LogEvent {
                    message: event.message()?.to_string(),
                    stream_name: event.log_stream_name().unwrap_or_default().to_string(),
                })
            })
            .collect())
    }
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
            .map_err(|error| AppError::aws_for_account_sdk("emr-containers", "unknown", error))?;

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

/// Decode an S3 object body to text, decompressing gzip when the key ends in
/// `.gz` or the content carries the gzip magic bytes — EMR on EKS archives
/// container logs compressed, so the tool would otherwise see binary.
fn decode_s3_text_object(key: &str, bytes: &[u8]) -> AppResult<String> {
    let is_gzip = key.ends_with(".gz") || bytes.starts_with(&[0x1f, 0x8b]);
    if is_gzip {
        let mut decoder = flate2::read::GzDecoder::new(bytes);
        let mut content = String::new();
        std::io::Read::read_to_string(&mut decoder, &mut content).map_err(|error| {
            AppError::validation(format!("Gzip log object is not valid text: {error}"))
        })?;
        return Ok(content);
    }
    Ok(String::from_utf8_lossy(bytes).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_gzip_and_plain_s3_objects() {
        use flate2::write::GzEncoder;
        use std::io::Write;

        let mut encoder = GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(b"ERROR SparkContext: boom").unwrap();
        let gzipped = encoder.finish().unwrap();

        // Suffix-driven and magic-byte-driven detection both decompress.
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr.gz", &gzipped).unwrap(),
            "ERROR SparkContext: boom"
        );
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr", &gzipped).unwrap(),
            "ERROR SparkContext: boom"
        );
        // Plain text passes through untouched.
        assert_eq!(
            decode_s3_text_object("logs/driver/stderr", b"plain line").unwrap(),
            "plain line"
        );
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
        .await;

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
        .await;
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
        .await;
        assert_eq!(cached.log_destinations, job.log_destinations);
    }
}
