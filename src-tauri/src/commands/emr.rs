use crate::aws::runtime::runtime_for_context;
use crate::db::repository;
use crate::diagnostics;
use crate::error::{AppError, AppResult};
use crate::models::{
    AwsAccount, AwsCommandContext, DashboardJobRun, DashboardJobRunsRequest, JobLogConfiguration,
    JobRunDescribeDetails, JobRunRequest, JobRunSummary, ListVirtualClustersRequest,
    ListVirtualClustersResponse, StartJobRunRequest, VirtualCluster,
};
use aws_sdk_emrcontainers::config::interceptors::AfterDeserializationInterceptorContextRef;
use aws_sdk_emrcontainers::config::{ConfigBag, Intercept, RuntimeComponents};
use aws_sdk_emrcontainers::types::{
    CloudWatchMonitoringConfiguration, Configuration, ConfigurationOverrides, ContainerInfo,
    JobDriver, JobRun, MonitoringConfiguration, S3MonitoringConfiguration, SparkSubmitJobDriver,
};
use chrono::Utc;
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

const MAX_CONFIGURATION_DEPTH: usize = 32;
const MAX_EMR_PAGINATION_PAGES: usize = 100;
const EMR_JOB_NAME_MESSAGE: &str =
    "Job name can only contain letters, numbers, dot, hyphen, underscore, slash, or #. Replace spaces with hyphens or underscores.";

#[tauri::command]
pub async fn list_eks_releases() -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())?;
    client
        .get("https://docs.aws.amazon.com/emr/latest/EMR-on-EKS-DevelopmentGuide/emr-eks-releases.md")
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| error.to_string())?
        .text()
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_virtual_clusters(
    app: AppHandle,
    request: ListVirtualClustersRequest,
) -> AppResult<ListVirtualClustersResponse> {
    let runtime = runtime_for_context(
        &app,
        AwsCommandContext {
            account_id: request.account_id.clone(),
        },
    )
    .await?;
    let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
    let mut clusters = Vec::new();
    let mut next_token = request.next_token;
    let mut pages = 0usize;

    loop {
        pages += 1;
        if pages > MAX_EMR_PAGINATION_PAGES {
            diagnostics::append_log_line(
                "WARN",
                "Stopped ListVirtualClusters pagination after reaching the page limit.",
            );
            break;
        }
        let request_token = next_token.clone();
        let mut operation = client.list_virtual_clusters();
        if let Some(token) = request_token.as_deref() {
            operation = operation.next_token(token);
        }
        if let Some(max_results) = request.max_results {
            operation = operation.max_results(max_results);
        }

        let response = operation.send().await.map_err(|error| {
            let app_error = runtime.annotate_aws_error(AppError::aws_for_account_sdk(
                "emr-containers",
                runtime.account.id.clone(),
                error,
            ));
            diagnostics::log_aws_failure(
                "emr-containers",
                "ListVirtualClusters",
                Some(&runtime.account.id),
                &app_error.message,
            );
            app_error
        })?;

        clusters.extend(response.virtual_clusters().iter().map(map_virtual_cluster));
        next_token = normalize_pagination_token(response.next_token());
        if !should_continue_pagination(&next_token, &request_token) {
            break;
        }
    }

    Ok(ListVirtualClustersResponse {
        clusters,
        next_token: None,
    })
}

#[tauri::command]
pub async fn list_job_runs(request: JobRunRequest) -> AppResult<Vec<JobRunSummary>> {
    let pool = repository::pool().await?;
    let account = match request.account_id.as_deref() {
        Some(id) => repository::get_aws_account(&pool, id).await?,
        None => repository::active_aws_account(&pool).await?,
    };
    let Some(account) = account else {
        return Ok(Vec::new());
    };
    let keyword = request
        .keyword
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let virtual_cluster_id = normalized_virtual_cluster_id(request.virtual_cluster_id);
    // Local-first: never block the UI on AWS pagination. Callers trigger sync_job_runs separately.
    repository::list_job_history(
        &pool,
        Some(&account.id),
        Some(&account.region),
        virtual_cluster_id.as_deref(),
        keyword,
        request.history_filter.as_ref(),
    )
    .await
}

#[tauri::command]
pub async fn sync_job_runs(app: AppHandle, request: JobRunRequest) -> AppResult<usize> {
    let runtime = runtime_for_context(
        &app,
        AwsCommandContext {
            account_id: request.account_id.clone(),
        },
    )
    .await?;
    let Some(virtual_cluster_id) = normalized_virtual_cluster_id(request.virtual_cluster_id) else {
        return Err(AppError::validation(
            "virtualClusterId is required to sync job runs from AWS.",
        ));
    };
    if request
        .keyword
        .as_deref()
        .map(str::trim)
        .is_some_and(|value| !value.is_empty())
    {
        return Ok(0);
    }

    super::emr_job_sync::sync(
        app,
        runtime,
        virtual_cluster_id,
        request.created_after_days,
        request.max_results,
    )
    .await
}

#[tauri::command]
pub async fn list_dashboard_job_runs(
    request: DashboardJobRunsRequest,
) -> AppResult<Vec<DashboardJobRun>> {
    let pool = repository::pool().await?;
    let Some(account) = repository::get_aws_account(&pool, &request.account_id).await? else {
        return Ok(Vec::new());
    };
    repository::list_dashboard_job_runs(
        &pool,
        &account.id,
        &account.region,
        &request.virtual_cluster_id,
        &request.created_after,
    )
    .await
}

#[tauri::command]
pub async fn list_submission_history(request: JobRunRequest) -> AppResult<Vec<JobRunSummary>> {
    let pool = repository::pool().await?;
    let account = match request.account_id.as_deref() {
        Some(id) => repository::get_aws_account(&pool, id).await?,
        None => repository::active_aws_account(&pool).await?,
    };
    let Some(account) = account else {
        return Ok(Vec::new());
    };
    let virtual_cluster_id = normalized_virtual_cluster_id(request.virtual_cluster_id);
    repository::list_submission_history(
        &pool,
        &account.id,
        &account.region,
        virtual_cluster_id.as_deref(),
        repository::SUBMISSION_HISTORY_LIMIT,
    )
    .await
}

#[tauri::command]
pub async fn describe_job_run(app: AppHandle, request: JobRunRequest) -> AppResult<JobRunSummary> {
    let account_id = request.account_id.clone();
    let id = request
        .id
        .ok_or_else(|| AppError::validation("Job id is required."))?;
    let runtime = runtime_for_context(&app, AwsCommandContext { account_id }).await?;

    let pool = repository::pool().await?;
    let virtual_cluster_id = normalized_virtual_cluster_id(request.virtual_cluster_id);
    let cached = repository::get_job_history(&pool, &id)
        .await?
        .filter(|job| {
            job.account_id.as_deref() == Some(runtime.account.id.as_str())
                && job.region.as_deref() == Some(runtime.account.region.as_str())
                && virtual_cluster_id
                    .as_ref()
                    .is_none_or(|id| &job.virtual_cluster_id == id)
        });
    let Some(virtual_cluster_id) = virtual_cluster_id else {
        return cached.ok_or_else(|| {
            AppError::validation(format!("Job {id} was not found in local history."))
        });
    };
    if let Some(job) = cached.filter(|job| is_terminal_job_state(&job.state)) {
        return Ok(job);
    }

    let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
    let job = fetch_job_run(
        &client,
        &id,
        &virtual_cluster_id,
        &runtime.account.id,
        &runtime.account.region,
    )
    .await?;
    store_and_read_job_run(&pool, job).await
}

#[tauri::command]
pub async fn describe_job_run_json(app: AppHandle, request: JobRunRequest) -> AppResult<String> {
    let (id, cluster_id) = job_action_ids(&request)?;
    let pool = repository::pool().await?;
    let capture = JobRunResponseBody::default();
    fetch_job_for_action(
        &app,
        &pool,
        request.account_id,
        &id,
        &cluster_id,
        Some(capture.clone()),
    )
    .await?;
    capture
        .0
        .lock()
        .ok()
        .and_then(|mut body| body.take())
        .and_then(|body| String::from_utf8(body).ok())
        .ok_or_else(|| AppError::validation("EMR did not return a readable job run JSON response."))
}

#[tauri::command]
pub async fn get_job_log_configuration(
    app: AppHandle,
    request: JobRunRequest,
) -> AppResult<JobLogConfiguration> {
    let (id, cluster_id) = job_action_ids(&request)?;
    let pool = repository::pool().await?;
    let account = match request.account_id {
        Some(id) => repository::get_aws_account(&pool, &id).await?,
        None => repository::active_aws_account(&pool).await?,
    }
    .ok_or_else(|| AppError::validation("No AWS account is configured for this job."))?;
    if let Some(configuration) =
        repository::get_job_log_configuration(&pool, &account, &cluster_id, &id).await?
    {
        return Ok(configuration);
    }
    fetch_job_log_configuration(&app, &pool, &account.id, &id, &cluster_id).await
}

pub(crate) async fn fetch_job_log_configuration(
    app: &AppHandle,
    pool: &sqlx::SqlitePool,
    account_id: &str,
    id: &str,
    cluster_id: &str,
) -> AppResult<JobLogConfiguration> {
    fetch_job_for_action(app, pool, Some(account_id.to_owned()), id, cluster_id, None).await
}

fn job_action_ids(request: &JobRunRequest) -> AppResult<(String, String)> {
    let id = request
        .id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| AppError::validation("Job id is required."))?;
    let cluster_id = normalized_virtual_cluster_id(request.virtual_cluster_id.clone())
        .ok_or_else(|| AppError::validation("Virtual cluster id is required."))?;
    Ok((id.to_owned(), cluster_id))
}

/// Diagnosis needs the live driver even when history contains a terminal
/// summary. Share the log destination cache with the desktop log viewer.
pub(crate) async fn fetch_job_for_diagnosis(
    client: &aws_sdk_emrcontainers::Client,
    pool: &sqlx::SqlitePool,
    account: &AwsAccount,
    id: &str,
    cluster_id: &str,
) -> AppResult<JobRunSummary> {
    let job = fetch_described_job(client, id, cluster_id, &account.id, None).await?;
    cache_terminal_job_log_configuration(
        pool,
        account,
        cluster_id,
        id,
        &job,
        &job_log_configuration(&job),
    )
    .await;
    let mut summary = map_job_run(&job, Some(account.id.clone()), Some(account.region.clone()));
    // map_job_run has a UI fallback to "now". Never report that as an
    // observed AWS timestamp when a description has no creation time.
    if job.created_at().is_none() {
        summary.created_at.clear();
        summary.duration_seconds = None;
    }
    Ok(summary)
}

async fn fetch_job_for_action(
    app: &AppHandle,
    pool: &sqlx::SqlitePool,
    account_id: Option<String>,
    id: &str,
    cluster_id: &str,
    capture: Option<JobRunResponseBody>,
) -> AppResult<JobLogConfiguration> {
    let runtime = runtime_for_context(app, AwsCommandContext { account_id }).await?;
    let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
    let job = fetch_described_job(&client, id, cluster_id, &runtime.account.id, capture)
        .await
        .map_err(|error| runtime.annotate_aws_error(error))?;
    let configuration = job_log_configuration(&job);
    cache_terminal_job_log_configuration(
        pool,
        &runtime.account,
        cluster_id,
        id,
        &job,
        &configuration,
    )
    .await;
    Ok(configuration)
}

fn job_log_configuration(job: &JobRun) -> JobLogConfiguration {
    let monitoring = job
        .configuration_overrides()
        .and_then(|config| config.monitoring_configuration());
    let s3 = monitoring.and_then(|config| config.s3_monitoring_configuration());
    let cloud_watch = monitoring.and_then(|config| config.cloud_watch_monitoring_configuration());
    JobLogConfiguration {
        name: job.name().unwrap_or_default().to_owned(),
        s3_log_uri: s3.map(|config| config.log_uri().to_owned()),
        cloud_watch_log_group_name: cloud_watch.map(|config| config.log_group_name().to_owned()),
        cloud_watch_log_stream_name_prefix: cloud_watch
            .and_then(|config| config.log_stream_name_prefix())
            .map(ToOwned::to_owned),
    }
}

async fn cache_terminal_job_log_configuration(
    pool: &sqlx::SqlitePool,
    account: &AwsAccount,
    cluster_id: &str,
    id: &str,
    job: &JobRun,
    configuration: &JobLogConfiguration,
) {
    if job
        .state()
        .is_some_and(|state| is_terminal_job_state(state.as_str()))
        && repository::upsert_job_log_configuration(pool, account, cluster_id, id, configuration)
            .await
            .is_err()
    {
        diagnostics::append_log_line("WARN", "Could not cache the EMR job log configuration.");
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecutionRoleCheck {
    account_id: String,
    arn: String,
}

fn execution_role_name(arn: &str) -> Option<&str> {
    let (prefix, path) = arn.split_once(":role/")?;
    let (partition, account) = prefix.strip_prefix("arn:")?.split_once(":iam::")?;
    let name = path.rsplit('/').next()?;
    (!partition.is_empty()
        && account.len() == 12
        && account.bytes().all(|c| c.is_ascii_digit())
        && (1..=64).contains(&name.len())
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_+=,.@-".contains(&c)))
    .then_some(name)
}

#[tauri::command]
pub async fn execution_role_exists(app: AppHandle, request: ExecutionRoleCheck) -> AppResult<bool> {
    let name = execution_role_name(&request.arn)
        .ok_or_else(|| AppError::validation("Invalid execution role ARN."))?;
    let runtime = runtime_for_context(
        &app,
        AwsCommandContext {
            account_id: Some(request.account_id),
        },
    )
    .await?;
    let client = aws_sdk_iam::Client::new(&runtime.config);
    // GetRole takes only a name. Check the account, partition and path as well.
    match client.get_role().role_name(name).send().await {
        Ok(response) => Ok(response
            .role()
            .is_some_and(|role| role.arn() == request.arn)),
        Err(error)
            if error
                .as_service_error()
                .is_some_and(|e| e.is_no_such_entity_exception()) =>
        {
            Ok(false)
        }
        Err(error) => Err(runtime.annotate_aws_error(AppError::aws_for_account_sdk(
            "iam",
            runtime.account.id.clone(),
            error,
        ))),
    }
}

// Keep the on-disk request flat so existing job history remains readable.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubmitJobRequest {
    account_id: Option<String>,
    template_name: Option<String>,
    payload: StartJobRunRequest,
}

#[tauri::command]
pub async fn start_job_run(app: AppHandle, request: SubmitJobRequest) -> AppResult<JobRunSummary> {
    let stored = StartJobRunRequest {
        account_id: request.account_id,
        template_name: request.template_name,
        ..request.payload
    };
    submit_job(app, stored).await
}

pub(crate) async fn submit_job(
    app: AppHandle,
    request: StartJobRunRequest,
) -> AppResult<JobRunSummary> {
    validate_start_job_request(&request)?;
    let job_driver = build_job_driver(&request)?;
    let overrides = build_configuration_overrides(request.configuration_overrides.as_ref())?;
    let runtime = runtime_for_context(
        &app,
        AwsCommandContext {
            account_id: request.account_id.clone(),
        },
    )
    .await?;
    let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
    let client_token = uuid::Uuid::new_v4().to_string();
    let virtual_cluster_id = request.virtual_cluster_id.clone();
    let mut operation = client
        .start_job_run()
        .name(request.name.clone())
        .virtual_cluster_id(request.virtual_cluster_id.clone())
        .client_token(client_token)
        .execution_role_arn(request.execution_role_arn.clone())
        .release_label(request.release_label.clone())
        .set_tags(request.tags.clone())
        .job_driver(job_driver);
    if let Some(overrides) = overrides {
        operation = operation.configuration_overrides(overrides);
    }
    let response = operation.send().await.map_err(|error| {
        runtime.annotate_aws_error(AppError::aws_for_account_sdk(
            "emr-containers",
            runtime.account.id.clone(),
            error,
        ))
    })?;
    let now = Utc::now();
    let job = JobRunSummary {
        id: response
            .id()
            .ok_or_else(|| AppError::validation("StartJobRun did not return a job id."))?
            .to_string(),
        name: response.name().unwrap_or(&request.name).to_string(),
        state: "SUBMITTED".to_string(),
        account_id: Some(runtime.account.id.clone()),
        region: Some(runtime.account.region),
        virtual_cluster_id: response
            .virtual_cluster_id()
            .unwrap_or(&virtual_cluster_id)
            .to_string(),
        virtual_cluster_name: None,
        created_at: now.to_rfc3339(),
        started_at: Some(now.to_rfc3339()),
        finished_at: None,
        duration_seconds: None,
        source_request: Some(request),
        describe_details: None,
    };

    let pool = repository::pool().await?;
    store_and_read_job_run(&pool, job).await
}

#[tauri::command]
pub async fn cancel_job_run(app: AppHandle, request: JobRunRequest) -> AppResult<JobRunSummary> {
    let account_id = request.account_id.clone();
    let id = request
        .id
        .ok_or_else(|| AppError::validation("Job id is required."))?;
    let virtual_cluster_id = normalized_virtual_cluster_id(request.virtual_cluster_id)
        .ok_or_else(|| AppError::validation("Virtual cluster id is required."))?;
    let runtime = runtime_for_context(&app, AwsCommandContext { account_id }).await?;
    let client = aws_sdk_emrcontainers::Client::new(&runtime.config);
    client
        .cancel_job_run()
        .id(&id)
        .virtual_cluster_id(&virtual_cluster_id)
        .send()
        .await
        .map_err(|error| {
            AppError::aws_for_account_sdk("emr-containers", runtime.account.id.clone(), error)
        })?;

    let pool = repository::pool().await?;
    let mut job = repository::get_job_history(&pool, &id)
        .await?
        .filter(|job| {
            job.account_id.as_deref() == Some(runtime.account.id.as_str())
                && job.region.as_deref() == Some(runtime.account.region.as_str())
                && job.virtual_cluster_id == virtual_cluster_id
        })
        .unwrap_or_else(|| JobRunSummary {
            id: id.clone(),
            name: id,
            state: "CANCEL_PENDING".to_string(),
            account_id: Some(runtime.account.id.clone()),
            region: Some(runtime.account.region.clone()),
            virtual_cluster_id,
            virtual_cluster_name: None,
            created_at: Utc::now().to_rfc3339(),
            started_at: None,
            finished_at: None,
            duration_seconds: None,
            source_request: None,
            describe_details: None,
        });
    if is_terminal_job_state(&job.state) {
        return Ok(job);
    }
    job.state = "CANCEL_PENDING".to_string();
    job.finished_at = None;
    job.duration_seconds = None;
    store_and_read_job_run(&pool, job).await
}

fn build_job_driver(request: &StartJobRunRequest) -> AppResult<JobDriver> {
    let driver = &request.job_driver.spark_submit_job_driver;
    let spark_driver = SparkSubmitJobDriver::builder()
        .entry_point(driver.entry_point.clone())
        .set_entry_point_arguments(driver.entry_point_arguments.clone())
        .set_spark_submit_parameters(driver.spark_submit_parameters.clone())
        .build()
        .map_err(|error| AppError::validation(error.to_string()))?;

    Ok(JobDriver::builder()
        .spark_submit_job_driver(spark_driver)
        .build())
}

fn validate_start_job_request(request: &StartJobRunRequest) -> AppResult<()> {
    if request.name.trim().is_empty() {
        return Err(AppError::validation("Job name is required."));
    }
    if request.name.len() > 64 {
        return Err(AppError::validation(
            "Job name must be 64 characters or fewer.",
        ));
    }
    if !is_valid_emr_job_name(&request.name) {
        return Err(AppError::validation(EMR_JOB_NAME_MESSAGE));
    }
    let entry_point = request
        .job_driver
        .spark_submit_job_driver
        .entry_point
        .trim()
        .to_string();
    if !entry_point.starts_with("s3://") {
        return Err(AppError::validation("Spark entry point must be an S3 URI."));
    }
    if request.execution_role_arn.trim().is_empty() {
        return Err(AppError::validation("Execution role ARN is required."));
    }
    Ok(())
}

fn is_valid_emr_job_name(name: &str) -> bool {
    name.chars()
        .all(|value| value.is_ascii_alphanumeric() || matches!(value, '.' | '-' | '_' | '/' | '#'))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OverridesInput {
    application_configuration: Option<Vec<ConfigurationInput>>,
    monitoring_configuration: Option<MonitoringInput>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConfigurationInput {
    classification: String,
    properties: Option<std::collections::HashMap<String, String>>,
    configurations: Option<Vec<ConfigurationInput>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MonitoringInput {
    #[serde(rename = "persistentAppUI", alias = "persistentAppUi")]
    persistent_app_ui: Option<String>,
    cloud_watch_monitoring_configuration: Option<CloudWatchInput>,
    s3_monitoring_configuration: Option<S3Input>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CloudWatchInput {
    log_group_name: String,
    log_stream_name_prefix: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct S3Input {
    log_uri: String,
}

fn build_configuration_overrides(
    value: Option<&serde_json::Value>,
) -> AppResult<Option<ConfigurationOverrides>> {
    let Some(value) = value else {
        return Ok(None);
    };
    let input = OverridesInput::deserialize(value)
        .map_err(|error| AppError::validation(format!("configurationOverrides: {error}")))?;
    let mut builder = ConfigurationOverrides::builder();
    if let Some(items) = input.application_configuration {
        builder = builder.set_application_configuration(Some(build_configurations(items, 1)?));
    }
    if let Some(monitoring) = input.monitoring_configuration {
        builder = builder.monitoring_configuration(build_monitoring_configuration(monitoring)?);
    }
    Ok(Some(builder.build()))
}

fn build_configurations(
    items: Vec<ConfigurationInput>,
    depth: usize,
) -> AppResult<Vec<Configuration>> {
    if depth > MAX_CONFIGURATION_DEPTH && !items.is_empty() {
        return Err(AppError::validation(
            "Application configuration nesting exceeds 32 levels.",
        ));
    }
    items
        .into_iter()
        .map(|item| {
            let mut builder = Configuration::builder()
                .classification(item.classification)
                .set_properties(item.properties);
            if let Some(children) = item.configurations {
                builder =
                    builder.set_configurations(Some(build_configurations(children, depth + 1)?));
            }
            builder
                .build()
                .map_err(|error| AppError::validation(error.to_string()))
        })
        .collect()
}

fn build_monitoring_configuration(input: MonitoringInput) -> AppResult<MonitoringConfiguration> {
    use aws_sdk_emrcontainers::types::PersistentAppUi;
    let mut builder = MonitoringConfiguration::builder();
    if let Some(value) = input.persistent_app_ui {
        let setting = match value.to_ascii_uppercase().as_str() {
            "ENABLED" => PersistentAppUi::Enabled,
            "DISABLED" => PersistentAppUi::Disabled,
            _ => {
                return Err(AppError::validation(
                    "persistentAppUI must be ENABLED or DISABLED.",
                ))
            }
        };
        builder = builder.persistent_app_ui(setting);
    }
    if let Some(config) = input.cloud_watch_monitoring_configuration {
        let cloud_watch = CloudWatchMonitoringConfiguration::builder()
            .log_group_name(config.log_group_name)
            .set_log_stream_name_prefix(config.log_stream_name_prefix)
            .build()
            .map_err(|error| AppError::validation(error.to_string()))?;
        builder = builder.cloud_watch_monitoring_configuration(cloud_watch);
    }
    if let Some(config) = input.s3_monitoring_configuration {
        let s3 = S3MonitoringConfiguration::builder()
            .log_uri(config.log_uri)
            .build()
            .map_err(|error| AppError::validation(error.to_string()))?;
        builder = builder.s3_monitoring_configuration(s3);
    }
    Ok(builder.build())
}

fn normalized_virtual_cluster_id(virtual_cluster_id: Option<String>) -> Option<String> {
    virtual_cluster_id.and_then(|value| {
        let trimmed = value.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

pub(super) fn normalize_pagination_token(token: Option<&str>) -> Option<String> {
    token
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn should_continue_pagination(next_token: &Option<String>, request_token: &Option<String>) -> bool {
    match next_token {
        None => false,
        Some(token) if Some(token) == request_token.as_ref() => false,
        Some(_) => true,
    }
}

fn map_virtual_cluster(cluster: &aws_sdk_emrcontainers::types::VirtualCluster) -> VirtualCluster {
    let provider = cluster.container_provider();
    let namespace = provider
        .and_then(|provider| provider.info())
        .and_then(|info| match info {
            ContainerInfo::EksInfo(eks) => eks.namespace().map(ToString::to_string),
            _ => None,
        })
        .unwrap_or_else(|| "-".to_string());
    let eks_cluster_name = provider
        .map(|provider| provider.id().to_string())
        .unwrap_or_else(|| "-".to_string());

    VirtualCluster {
        id: cluster.id().unwrap_or_default().to_string(),
        name: cluster.name().unwrap_or_default().to_string(),
        state: cluster
            .state()
            .map(|state| state.as_str().to_string())
            .unwrap_or_else(|| "UNKNOWN".to_string()),
        namespace,
        eks_cluster_name,
        created_at: cluster
            .created_at()
            .map(|created_at| created_at.to_string())
            .unwrap_or_default(),
    }
}

pub fn map_job_run(
    job: &aws_sdk_emrcontainers::types::JobRun,
    account_id: Option<String>,
    region: Option<String>,
) -> JobRunSummary {
    let created_at = job
        .created_at()
        .map(|created_at| created_at.to_string())
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let finished_at = job.finished_at().map(|finished_at| finished_at.to_string());

    JobRunSummary {
        id: job.id().unwrap_or_default().to_string(),
        name: job.name().unwrap_or_default().to_string(),
        state: job
            .state()
            .map(|state| state.as_str().to_string())
            .unwrap_or_else(|| "PENDING".to_string()),
        account_id,
        region,
        virtual_cluster_id: job.virtual_cluster_id().unwrap_or_default().to_string(),
        virtual_cluster_name: None,
        created_at: created_at.clone(),
        started_at: None,
        finished_at: finished_at.clone(),
        duration_seconds: duration_seconds(&created_at, finished_at.as_deref()),
        source_request: None,
        describe_details: Some(map_describe_details(job)),
    }
}

fn map_describe_details(job: &aws_sdk_emrcontainers::types::JobRun) -> JobRunDescribeDetails {
    JobRunDescribeDetails {
        arn: job.arn().map(ToString::to_string),
        client_token: job.client_token().map(ToString::to_string),
        execution_role_arn: job.execution_role_arn().map(ToString::to_string),
        release_label: job.release_label().map(ToString::to_string),
        created_by: job.created_by().map(ToString::to_string),
        state_details: job.state_details().map(ToString::to_string),
        failure_reason: job
            .failure_reason()
            .map(|reason| reason.as_str().to_string()),
        tags: job.tags().cloned(),
        retry_max_attempts: job
            .retry_policy_configuration()
            .map(|config| config.max_attempts()),
        retry_current_attempt_count: job
            .retry_policy_execution()
            .map(|execution| execution.current_attempt_count()),
        job_driver: job.job_driver().and_then(map_job_driver),
        configuration_overrides: job
            .configuration_overrides()
            .and_then(map_configuration_overrides),
    }
}

pub fn map_configuration_overrides(
    overrides: &aws_sdk_emrcontainers::types::ConfigurationOverrides,
) -> Option<serde_json::Value> {
    let application_configuration = overrides
        .application_configuration()
        .iter()
        .map(map_configuration)
        .collect::<Vec<_>>();
    let monitoring_configuration = overrides
        .monitoring_configuration()
        .map(map_monitoring_configuration);

    if application_configuration.is_empty() && monitoring_configuration.is_none() {
        return None;
    }

    Some(serde_json::json!({
        "applicationConfiguration": application_configuration,
        "monitoringConfiguration": monitoring_configuration,
    }))
}

fn map_monitoring_configuration(
    monitoring: &aws_sdk_emrcontainers::types::MonitoringConfiguration,
) -> serde_json::Value {
    serde_json::json!({
        "persistentAppUI": monitoring.persistent_app_ui().map(|value| value.as_str()),
        "cloudWatchMonitoringConfiguration": monitoring
            .cloud_watch_monitoring_configuration()
            .map(|cloud_watch| {
                serde_json::json!({
                    "logGroupName": cloud_watch.log_group_name(),
                    "logStreamNamePrefix": cloud_watch.log_stream_name_prefix(),
                })
            }),
        "s3MonitoringConfiguration": monitoring
            .s3_monitoring_configuration()
            .map(|s3| {
                serde_json::json!({
                    "logUri": s3.log_uri(),
                })
            }),
    })
}

fn map_configuration(config: &aws_sdk_emrcontainers::types::Configuration) -> serde_json::Value {
    map_configuration_with_depth(config, 1)
}

fn map_configuration_with_depth(
    config: &aws_sdk_emrcontainers::types::Configuration,
    depth: usize,
) -> serde_json::Value {
    let configurations = if depth < MAX_CONFIGURATION_DEPTH {
        config
            .configurations()
            .iter()
            .map(|config| map_configuration_with_depth(config, depth + 1))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    serde_json::json!({
        "classification": config.classification(),
        "properties": config.properties(),
        "configurations": configurations,
    })
}

fn map_job_driver(
    job_driver: &aws_sdk_emrcontainers::types::JobDriver,
) -> Option<serde_json::Value> {
    if let Some(spark_submit) = job_driver.spark_submit_job_driver() {
        return Some(serde_json::json!({
            "type": "sparkSubmit",
            "entryPoint": spark_submit.entry_point(),
            "entryPointArguments": spark_submit.entry_point_arguments(),
            "sparkSubmitParameters": spark_submit.spark_submit_parameters(),
        }));
    }

    if let Some(spark_sql) = job_driver.spark_sql_job_driver() {
        return Some(serde_json::json!({
            "type": "sparkSql",
            "entryPoint": spark_sql.entry_point(),
            "sparkSqlParameters": spark_sql.spark_sql_parameters(),
        }));
    }

    None
}

fn is_terminal_job_state(state: &str) -> bool {
    matches!(state, "COMPLETED" | "FAILED" | "CANCELLED")
}

pub(super) async fn fetch_job_run(
    client: &aws_sdk_emrcontainers::Client,
    id: &str,
    virtual_cluster_id: &str,
    account_id: &str,
    region: &str,
) -> AppResult<JobRunSummary> {
    let job = fetch_described_job(client, id, virtual_cluster_id, account_id, None).await?;
    Ok(map_job_run(
        &job,
        Some(account_id.to_string()),
        Some(region.to_string()),
    ))
}

#[derive(Clone, Debug, Default)]
struct JobRunResponseBody(Arc<Mutex<Option<Vec<u8>>>>);

impl Intercept for JobRunResponseBody {
    fn name(&self) -> &'static str {
        "JobRunResponseBody"
    }

    fn read_after_deserialization(
        &self,
        context: &AfterDeserializationInterceptorContextRef<'_>,
        _components: &RuntimeComponents,
        _config: &mut ConfigBag,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        // The SDK buffers non-streaming responses during deserialization.
        if context.response().status().is_success() {
            *self
                .0
                .lock()
                .map_err(|_| "Unable to capture EMR response body")? =
                context.response().body().bytes().map(<[u8]>::to_vec);
        }
        Ok(())
    }
}

async fn fetch_described_job(
    client: &aws_sdk_emrcontainers::Client,
    id: &str,
    virtual_cluster_id: &str,
    account_id: &str,
    capture: Option<JobRunResponseBody>,
) -> AppResult<JobRun> {
    let operation = client
        .describe_job_run()
        .id(id)
        .virtual_cluster_id(virtual_cluster_id);
    let response = match capture {
        Some(capture) => operation.customize().interceptor(capture).send().await,
        None => operation.send().await,
    }
    .map_err(|error| AppError::aws_for_account_sdk("emr-containers", account_id, error))?;
    response
        .job_run
        .ok_or_else(|| AppError::validation(format!("Job {id} was not returned by EMR.")))
}

async fn store_and_read_job_run(
    pool: &sqlx::SqlitePool,
    job: JobRunSummary,
) -> AppResult<JobRunSummary> {
    repository::upsert_job_history(pool, &job).await?;
    Ok(repository::get_job_history(pool, &job.id)
        .await?
        .unwrap_or(job))
}

fn duration_seconds(started_at: &str, finished_at: Option<&str>) -> Option<i64> {
    let finished_at = finished_at?;
    let start = chrono::DateTime::parse_from_rfc3339(started_at).ok()?;
    let end = chrono::DateTime::parse_from_rfc3339(finished_at).ok()?;
    Some((end - start).num_seconds().max(0))
}

#[cfg(test)]
mod tests {
    use super::{
        map_job_run, normalize_pagination_token, normalized_virtual_cluster_id,
        should_continue_pagination, validate_start_job_request,
    };
    use crate::models::{JobDriverRequest, SparkSubmitJobDriverRequest, StartJobRunRequest};
    use aws_sdk_emrcontainers::types::{
        CloudWatchMonitoringConfiguration, ConfigurationOverrides, JobRun, JobRunState,
        MonitoringConfiguration, RetryPolicyConfiguration, RetryPolicyExecution,
        S3MonitoringConfiguration, SparkSubmitJobDriver,
    };

    #[test]
    fn extracts_iam_role_name_from_paths_only_for_role_arns() {
        assert_eq!(
            super::execution_role_name("arn:aws:iam::123456789012:role/team/job-role"),
            Some("job-role")
        );
        assert!(super::execution_role_name("arn:aws:iam::123456789012:user/job-role").is_none());
        assert!(super::execution_role_name("arn:aws:iam::123456789012:role/").is_none());
    }

    #[tokio::test]
    async fn captures_the_complete_describe_job_run_response() {
        use super::{fetch_described_job, job_log_configuration, JobRunResponseBody};
        use aws_sdk_emrcontainers::config::{BehaviorVersion, Credentials, Region};

        const RESPONSE: &str = r#"{
          "jobRun": {
            "id": "job-completed",
            "name": "daily-etl",
            "state": "COMPLETED",
            "jobDriver": {"sparkSubmitJobDriver": {"entryPoint": "s3://app/main.py"}},
            "configurationOverrides": {"monitoringConfiguration": {
              "cloudWatchMonitoringConfiguration": {"logGroupName": "/custom/jobs", "logStreamNamePrefix": "daily"},
              "s3MonitoringConfiguration": {"logUri": "s3://logs/jobs/"}
            }},
            "newServiceField": {"keptInExport": true}
          }
        }"#;
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let routes = axum::Router::new().route(
                "/virtualclusters/vc-1/jobruns/job-completed",
                axum::routing::get(|| async {
                    (
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        RESPONSE,
                    )
                }),
            );
            axum::serve(listener, routes).await.unwrap();
        });
        let client = aws_sdk_emrcontainers::Client::from_conf(
            aws_sdk_emrcontainers::Config::builder()
                .behavior_version(BehaviorVersion::latest())
                .region(Region::new("us-east-1"))
                .credentials_provider(Credentials::new("test", "test", None, None, "test"))
                .endpoint_url(endpoint)
                .build(),
        );

        let capture = JobRunResponseBody::default();
        let result = fetch_described_job(
            &client,
            "job-completed",
            "vc-1",
            "test",
            Some(capture.clone()),
        )
        .await;
        server.abort();

        let job = result.unwrap();
        assert_eq!(job.state(), Some(&JobRunState::Completed));
        assert!(job.job_driver().is_some());
        let configuration = job_log_configuration(&job);
        assert_eq!(configuration.s3_log_uri.as_deref(), Some("s3://logs/jobs/"));
        assert_eq!(
            configuration.cloud_watch_log_group_name.as_deref(),
            Some("/custom/jobs")
        );
        assert_eq!(
            configuration.cloud_watch_log_stream_name_prefix.as_deref(),
            Some("daily")
        );
        assert_eq!(
            capture.0.lock().unwrap().as_deref(),
            Some(RESPONSE.as_bytes())
        );
    }

    #[test]
    fn maps_describe_job_run_details_without_dropping_remote_fields() {
        let job_driver = aws_sdk_emrcontainers::types::JobDriver::builder()
            .spark_submit_job_driver(
                SparkSubmitJobDriver::builder()
                    .entry_point("s3://bucket/app.jar")
                    .entry_point_arguments("--date")
                    .entry_point_arguments("2026-06-10")
                    .spark_submit_parameters("--class Main")
                    .build()
                    .expect("spark driver builds"),
            )
            .build();
        let job = JobRun::builder()
            .id("job-running")
            .name("running-etl")
            .virtual_cluster_id("vc-1")
            .arn("arn:aws:emr-containers:us-east-1:123456789012:/virtualclusters/vc-1/jobruns/job-running")
            .state(JobRunState::Running)
            .client_token("client-token")
            .execution_role_arn("arn:aws:iam::123456789012:role/EMR")
            .release_label("emr-7.2.0-latest")
            .job_driver(job_driver)
            .created_by("tester")
            .state_details("Job is running")
            .tags("owner", "analytics")
            .retry_policy_configuration(
                RetryPolicyConfiguration::builder()
                    .max_attempts(3)
                    .build()
                    .expect("retry config builds"),
            )
            .retry_policy_execution(
                RetryPolicyExecution::builder()
                    .current_attempt_count(1)
                    .build()
                    .expect("retry execution builds"),
            )
            .build();

        let summary = map_job_run(
            &job,
            Some("account".to_string()),
            Some("us-east-1".to_string()),
        );
        let details = summary.describe_details.expect("describe details exist");

        assert_eq!(details.release_label.as_deref(), Some("emr-7.2.0-latest"));
        assert_eq!(
            details.execution_role_arn.as_deref(),
            Some("arn:aws:iam::123456789012:role/EMR")
        );
        assert_eq!(details.state_details.as_deref(), Some("Job is running"));
        assert_eq!(details.retry_max_attempts, Some(3));
        assert_eq!(details.retry_current_attempt_count, Some(1));
        assert_eq!(
            details
                .tags
                .as_ref()
                .and_then(|values| values.get("owner"))
                .map(String::as_str),
            Some("analytics")
        );
        assert_eq!(
            details
                .job_driver
                .as_ref()
                .and_then(|value| value.get("entryPoint"))
                .and_then(|value| value.as_str()),
            Some("s3://bucket/app.jar")
        );
    }

    #[test]
    fn maps_structured_monitoring_configuration() {
        let overrides = ConfigurationOverrides::builder()
            .monitoring_configuration(
                MonitoringConfiguration::builder()
                    .cloud_watch_monitoring_configuration(
                        CloudWatchMonitoringConfiguration::builder()
                            .log_group_name("/aws/emr-containers/jobs/custom")
                            .log_stream_name_prefix("custom-prefix")
                            .build()
                            .expect("cloudwatch config builds"),
                    )
                    .s3_monitoring_configuration(
                        S3MonitoringConfiguration::builder()
                            .log_uri("s3://logs-bucket/emr/")
                            .build()
                            .expect("s3 config builds"),
                    )
                    .build(),
            )
            .build();

        let monitoring = super::map_configuration_overrides(&overrides)
            .and_then(|value| value.get("monitoringConfiguration").cloned())
            .expect("monitoring configuration exists");
        let cloud_watch = monitoring
            .get("cloudWatchMonitoringConfiguration")
            .expect("cloudwatch config exists");
        let s3 = monitoring
            .get("s3MonitoringConfiguration")
            .expect("s3 config exists");

        assert_eq!(
            cloud_watch
                .get("logGroupName")
                .and_then(|value| value.as_str()),
            Some("/aws/emr-containers/jobs/custom")
        );
        assert_eq!(
            cloud_watch
                .get("logStreamNamePrefix")
                .and_then(|value| value.as_str()),
            Some("custom-prefix")
        );
        assert_eq!(
            s3.get("logUri").and_then(|value| value.as_str()),
            Some("s3://logs-bucket/emr/")
        );
    }

    #[test]
    fn submits_python_from_legacy_history_without_jar_metadata() {
        let mut stored = serde_json::to_value(valid_start_job_request()).unwrap();
        stored["application"] =
            serde_json::json!({"type":"jar","jarPath":"s3://bucket/network_test.py"});
        stored["arguments"] = serde_json::json!([]);
        stored["resources"] = serde_json::json!({});
        stored["sparkConfig"] = serde_json::json!({});
        stored["jobDriver"]["sparkSubmitJobDriver"] =
            serde_json::json!({"entryPoint":"s3://bucket/network_test.py"});
        let request: StartJobRunRequest = serde_json::from_value(stored).unwrap();
        validate_start_job_request(&request).unwrap();
        let driver = super::build_job_driver(&request).unwrap();
        let spark = driver.spark_submit_job_driver().unwrap();
        assert_eq!(spark.entry_point(), "s3://bucket/network_test.py");
        assert!(spark.spark_submit_parameters().is_none());
        assert!(serde_json::to_value(request)
            .unwrap()
            .get("application")
            .is_none());
    }

    #[test]
    fn forwards_persistent_app_ui_even_without_log_destinations() {
        for (key, value, expected) in [
            ("persistentAppUi", "Enabled", "ENABLED"),
            ("persistentAppUI", "DISABLED", "DISABLED"),
        ] {
            let input = serde_json::json!({"monitoringConfiguration": { (key): value }});
            let overrides = super::build_configuration_overrides(Some(&input))
                .unwrap()
                .unwrap();
            let monitoring = overrides.monitoring_configuration().unwrap();
            assert_eq!(monitoring.persistent_app_ui().unwrap().as_str(), expected);
            assert_eq!(
                super::map_monitoring_configuration(monitoring)["persistentAppUI"],
                expected
            );
        }
        for invalid in [
            serde_json::json!({"persistentAppUI":"other"}),
            serde_json::json!({"unknownField":true}),
            serde_json::json!({"cloudWatchMonitoringConfiguration":{}}),
        ] {
            let input = serde_json::json!({"monitoringConfiguration":invalid});
            assert!(super::build_configuration_overrides(Some(&input)).is_err());
        }
    }

    #[test]
    fn builds_configuration_overrides_for_submit() {
        let overrides = serde_json::json!({
            "applicationConfiguration": [{
                "classification": "spark-defaults",
                "properties": {
                    "spark.driver.cores": "2",
                    "spark.executor.instances": "3"
                }
            }],
            "monitoringConfiguration": {
                "cloudWatchMonitoringConfiguration": {
                    "logGroupName": "/aws/emr-containers/jobs",
                    "logStreamNamePrefix": "tester"
                }
            }
        });

        let built =
            super::build_configuration_overrides(Some(&overrides)).expect("overrides build");
        let mapped = super::map_configuration_overrides(&built.expect("built overrides"))
            .expect("overrides map back");
        let app_config = mapped
            .get("applicationConfiguration")
            .and_then(|value| value.as_array())
            .and_then(|items| items.first())
            .expect("application configuration exists");

        assert_eq!(
            app_config
                .get("properties")
                .and_then(|props| props.get("spark.driver.cores"))
                .and_then(|value| value.as_str()),
            Some("2")
        );
    }

    #[test]
    fn rejects_job_names_that_emr_start_job_run_will_reject() {
        let mut request = valid_start_job_request();
        request.name = "bigdata etl-xxxxx".to_string();

        let error = validate_start_job_request(&request).expect_err("job name is invalid");

        assert_eq!(
            error.message.as_ref(),
            "Job name can only contain letters, numbers, dot, hyphen, underscore, slash, or #. Replace spaces with hyphens or underscores."
        );
    }

    #[test]
    fn limits_deep_configuration_override_nesting() {
        let input = nested_configuration_json(80);
        let overrides = serde_json::json!({
            "applicationConfiguration": [input]
        });

        assert!(super::build_configuration_overrides(Some(&overrides)).is_err());
    }

    fn nested_configuration_json(depth: usize) -> serde_json::Value {
        let mut value = serde_json::json!({
            "classification": format!("level-{depth}")
        });
        for level in (0..depth).rev() {
            value = serde_json::json!({
                "classification": format!("level-{level}"),
                "configurations": [value]
            });
        }
        value
    }

    fn valid_start_job_request() -> StartJobRunRequest {
        StartJobRunRequest {
            account_id: None,
            name: "bigdata-etl-xxxxx".to_string(),
            virtual_cluster_id: "virtual-cluster-1".to_string(),
            execution_role_arn: "arn:aws:iam::123456789012:role/EMR".to_string(),
            release_label: "emr-7.2.0-latest".to_string(),
            tags: None,
            job_driver: JobDriverRequest {
                spark_submit_job_driver: SparkSubmitJobDriverRequest {
                    entry_point: "s3://bucket/app.jar".to_string(),
                    entry_point_arguments: Some(Vec::new()),
                    spark_submit_parameters: Some("--class com.example.Main".to_string()),
                },
            },
            configuration_overrides: None,
            template_name: None,
        }
    }

    #[test]
    fn treats_blank_virtual_cluster_ids_as_missing() {
        assert_eq!(normalized_virtual_cluster_id(None), None);
        assert_eq!(normalized_virtual_cluster_id(Some("".to_string())), None);
        assert_eq!(normalized_virtual_cluster_id(Some("   ".to_string())), None);
        assert_eq!(
            normalized_virtual_cluster_id(Some(" vc-1 ".to_string())),
            Some("vc-1".to_string())
        );
    }

    #[test]
    fn stops_pagination_on_empty_or_repeated_tokens() {
        assert_eq!(normalize_pagination_token(None), None);
        assert_eq!(normalize_pagination_token(Some("")), None);
        assert_eq!(normalize_pagination_token(Some("  ")), None);
        assert_eq!(
            normalize_pagination_token(Some("token-1")),
            Some("token-1".to_string())
        );
        assert!(!should_continue_pagination(&None, &None));
        assert!(!should_continue_pagination(
            &Some("token-1".to_string()),
            &Some("token-1".to_string())
        ));
        assert!(should_continue_pagination(
            &Some("token-2".to_string()),
            &Some("token-1".to_string())
        ));
    }
}
