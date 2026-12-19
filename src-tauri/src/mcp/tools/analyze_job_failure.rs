//! The `analyze_job_failure` tool.
//!
//! Ported from `mcp/src/tools/analyzeJobFailure.ts`. Flow:
//!
//!  0. Validate the job id. A malformed id is returned to the caller as a
//!     correction request — never searched for.
//!  1. Resolve the job in the active account and fetch its live description.
//!  2. If COMPLETED, short-circuit: the job ran normally — no log digging.
//!  3. Otherwise fetch the job's logs — S3 preferred, CloudWatch fallback —
//!     resolving the destination exactly like the desktop Logs page does.
//!     Controller (pod-level) logs are always collected alongside the Spark
//!     application logs: a pod that never started leaves nothing in the driver
//!     log, so its errors must not be buried behind the application logs.
//!  4. Filter noise, extract the error-relevant evidence, and — so the caller
//!     never comes away empty-handed — also return the sanitized raw logs for
//!     the calling model to judge.

use std::future::Future;

use serde::Serialize;

use super::etl;
use crate::error::AppResult;
use crate::mcp::{analysis, job_id, log_destinations, noise};

const RAW_LOG_TAIL_LINES: usize = 300;
const RAW_LOG_MAX_CHARS: usize = 16_000;
const CONTROLLER_TAIL_LINES: usize = 100;
const MAX_S3_OBJECTS_PER_TIER: usize = 5;
/// Retained CloudWatch events per tier across paginated responses.
const CLOUDWATCH_EVENT_LIMIT: i32 = 5000;

// --- Data source ----------------------------------------------------------
// The tool is written against this trait rather than the AWS SDK directly, so
// the report logic is testable without AWS (the TS version took a
// `BridgeClient` for the same reason). `source.rs` holds the real
// implementation over the app's existing commands.

/// The subset of a job the report needs.
#[derive(Debug, Clone, Default)]
pub struct JobRef {
    pub id: String,
    pub name: Option<String>,
    pub state: String,
    pub virtual_cluster_id: String,
    pub created_at: Option<String>,
    pub finished_at: Option<String>,
    pub started_at: Option<String>,
    pub failure_reason: Option<String>,
    pub state_details: Option<String>,
    pub release_label: Option<String>,
    pub driver: Option<serde_json::Value>,
    pub application: Option<serde_json::Value>,
    pub log_destinations: log_destinations::JobLogDestinations,
}

/// Routing information stays in Rust across lookup and log reads.
#[derive(Debug, Clone)]
pub struct JobScope {
    pub account_id: String,
    pub region: String,
}

#[derive(Debug, Clone)]
pub struct FoundJob {
    pub job: JobRef,
    pub scope: JobScope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobLookup {
    Summary,
    Logs,
    Diagnosis,
}

/// One S3 log object, already classified by the app's path rules.
#[derive(Debug, Clone)]
pub struct LogObject {
    pub s3_key: String,
    /// "controller" | "driver" | "executor", or "sparkLog" when unclassified.
    pub log_type: String,
}

/// Only inspect the filename. A bucket prefix, cluster or pod may also
/// contain the words stdout or stderr.
fn stream_of(path: &str) -> &'static str {
    let name = path.rsplit('/').next().unwrap_or_default();
    if name.contains("stderr") {
        "stderr"
    } else if name.contains("stdout") {
        "stdout"
    } else {
        "other"
    }
}

pub(super) fn normalize_log(text: String) -> String {
    if !text
        .lines()
        .any(|line| line.trim_start().starts_with(['{', '"']))
    {
        return text;
    }
    text.lines()
        .map(|line| {
            if line.trim_start().starts_with(['{', '"']) {
                crate::commands::logs::log_event_text(line)
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

impl LogObject {
    pub(super) fn stream(&self) -> &'static str {
        stream_of(&self.s3_key)
    }

    /// Controller (pod-level) objects. The classification is trusted first; the
    /// key is checked as a fallback for objects the classifier could not place.
    fn is_controller(&self) -> bool {
        self.log_type == "controller" || self.s3_key.contains("/control-logs/")
    }
}

/// One CloudWatch log event.
#[derive(Debug, Clone)]
pub struct LogEvent {
    pub message: String,
    pub stream_name: String,
}

/// CloudWatch uses the same pod paths as the S3 archive. Select streams
/// before fetching events when DescribeLogStreams is permitted.
pub struct LogSelection<'a> {
    pub job_id: &'a str,
    pub log_type: &'a str,
    pub stream: &'a str,
}

impl LogSelection<'_> {
    fn kind(&self, name: &str) -> String {
        if let Some(parsed) = crate::emr_log_path::parse_emr_log_path(name, self.job_id) {
            return parsed.log_type;
        }
        // Older/custom groups may only provide a short pod/stream label.
        let mut parts = name.rsplit('/');
        let last = parts.next().unwrap_or_default();
        let pod = if last.contains("driver") || last.contains("exec") {
            last
        } else {
            parts.next().unwrap_or(last)
        };
        crate::emr_log_path::classify_pod(pod, self.job_id)
    }

    pub(crate) fn selected_kind(&self, name: &str) -> Option<String> {
        let kind = self.kind(name);
        let controller = kind == "controller" && self.log_type != "controller";
        let requested =
            kind == self.log_type && (self.stream == "auto" || self.stream == stream_of(name));
        (controller || requested).then_some(kind)
    }
}

pub trait JobDataSource {
    /// Resolve only in the active account and region. Diagnosis always
    /// fetches the current driver, even for a cached terminal job.
    fn find_job(
        &self,
        job_id: &str,
        lookup: JobLookup,
    ) -> impl Future<Output = AppResult<FoundJob>> + Send;

    fn list_s3_objects(
        &self,
        scope: &JobScope,
        bucket: &str,
        prefix: &str,
    ) -> impl Future<Output = AppResult<Vec<LogObject>>> + Send;

    fn get_s3_object(
        &self,
        scope: &JobScope,
        bucket: &str,
        key: &str,
    ) -> impl Future<Output = AppResult<String>> + Send;

    fn get_logs(
        &self,
        scope: &JobScope,
        selection: &LogSelection<'_>,
        log_group_name: &str,
        stream_name_prefix: &str,
        limit: i32,
    ) -> impl Future<Output = AppResult<Vec<LogEvent>>> + Send;
}

// --- Tool arguments -------------------------------------------------------

#[derive(Debug, Clone, serde::Deserialize, schemars::JsonSchema, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeJobFailureArgs {
    /// Complete EMR job run ID — a lowercase alphanumeric id of 16-64 chars
    /// (e.g. "0000000381t77o3g8f5"), optionally "spark-" prefixed. Never
    /// truncate or invent it.
    pub job_id: String,
    /// Log type to analyze: "driver" (default), "executor" or "controller".
    #[serde(default)]
    pub log_type: Option<String>,
    /// Optional explicit stderr or stdout. By default inspect stderr and look for a missing ETL summary in stdout.
    #[serde(default)]
    pub stream: Option<String>,
}

// --- Report shape ---------------------------------------------------------
// Only the explicitly selected job fields can cross the model boundary.
// The original JobRef retains its cluster and destinations for log tools.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobReport {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_details: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub candidate_causes: Vec<analysis::CandidateCause>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_label: Option<String>,
}

impl From<&JobRef> for JobReport {
    fn from(job: &JobRef) -> Self {
        let clean = |text: &str| etl::clean(text, &job.virtual_cluster_id);
        Self {
            id: job.id.clone(),
            name: job.name.as_deref().map(clean),
            state: job.state.clone(),
            failure_reason: job.failure_reason.as_deref().map(clean),
            state_details: job.state_details.as_deref().map(clean),
            candidate_causes: sanitize_causes(
                analysis::match_causes(job.state_details.as_slice()),
                &job.virtual_cluster_id,
            ),
            created_at: job.created_at.clone(),
            started_at: job.started_at.clone(),
            finished_at: job.finished_at.clone(),
            release_label: job.release_label.as_deref().map(clean),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControllerEvidence {
    pub log_source: String,
    pub error_tail: Vec<String>,
    pub tracebacks: Vec<String>,
    pub deepest_caused_by: Option<String>,
    pub candidate_causes: Vec<analysis::CandidateCause>,
    pub raw_logs: String,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub log_source: String,
    pub error_tail: Vec<String>,
    pub tracebacks: Vec<String>,
    pub deepest_caused_by: Option<String>,
    pub step_ids: Vec<String>,
    pub candidate_causes: Vec<analysis::CandidateCause>,
    /// The actual (noise-filtered, sanitized) log text: the last
    /// RAW_LOG_TAIL_LINES lines. Always present so the caller can judge even
    /// when the heuristic fields above are empty.
    pub raw_logs: String,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportMeta {
    pub total_log_lines: usize,
    pub noise_filtered_lines: usize,
    pub raw_log_tail_lines: usize,
    pub controller_log_lines: usize,
    pub analysis_generated: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailureReport {
    #[serde(flatten)]
    pub diagnosis: etl::Diagnosis,
    pub job: JobReport,
    pub summary: String,
    /// Pod-level evidence, reported ahead of the application logs: check this
    /// first — an image pull failure, OOMKill, or rejected service account
    /// never reaches the Spark driver log.
    pub controller_evidence: ControllerEvidence,
    pub evidence: Evidence,
    pub meta: ReportMeta,
}

/// A job that finished successfully: no logs are fetched, just a clean status.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionReport {
    pub ok: bool,
    pub summary: String,
    pub job: JobReport,
}

/// A malformed job id is a caller mistake, not a lookup failure.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvalidJobIdReport {
    pub ok: bool,
    pub error: String,
    pub provided_job_id: String,
    pub summary: String,
    pub expected_format: String,
    pub next_step: String,
}

/// Diagnosis results and explicit lookup/validation errors.
/// `FailureReport` is boxed to keep the enum from ballooning past 700 bytes.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum AnalyzeJobFailureReport {
    InvalidJobId(InvalidJobIdReport),
    Unavailable { ok: bool, error: String },
    Completed(CompletionReport),
    Failure(Box<FailureReport>),
}

impl AnalyzeJobFailureReport {
    pub fn unavailable(message: &str) -> Self {
        Self::Unavailable {
            ok: false,
            error: message.to_owned(),
        }
    }
}

// --- The tool ------------------------------------------------------------

pub async fn run<S: JobDataSource>(
    source: &S,
    args: &AnalyzeJobFailureArgs,
) -> AppResult<AnalyzeJobFailureReport> {
    // --- 0. Reject malformed ids up front --------------------------------
    // Reject incomplete identifiers before querying AWS.
    if !job_id::is_likely_emr_job_run_id(&args.job_id) {
        return Ok(AnalyzeJobFailureReport::InvalidJobId(InvalidJobIdReport {
            ok: false,
            error: "invalidJobId".to_string(),
            provided_job_id: args.job_id.clone(),
            summary: job_id::describe_invalid_job_id(&args.job_id),
            expected_format: "A lowercase alphanumeric EMR on EKS job run id of 16-64 characters (e.g. \"0000000381t77o3g8f5\"), optionally prefixed with \"spark-\". Classic \"job-…\" ids are also accepted.".to_string(),
            next_step: "Ask the user for the complete job id and call analyze_job_failure again. Do not guess, truncate, or search for alternatives.".to_string(),
        }));
    }
    let job_id_value = job_id::normalize(&args.job_id);
    let log_type = args
        .log_type
        .as_deref()
        .unwrap_or("driver")
        .to_ascii_lowercase();
    let stream = args
        .stream
        .as_deref()
        .unwrap_or("auto")
        .to_ascii_lowercase();
    if !matches!(log_type.as_str(), "driver" | "executor" | "controller")
        || !matches!(stream.as_str(), "auto" | "stderr" | "stdout")
    {
        return Err(crate::error::AppError::validation(
            "Invalid logType or stream.",
        ));
    }

    // --- 1. Locate the job ------------------------------------------------
    let found = source.find_job(&job_id_value, JobLookup::Diagnosis).await?;
    let job = found.job;
    let report = JobReport::from(&job);
    let cluster = &job.virtual_cluster_id;

    // --- 2. Normal completion short-circuit -------------------------------
    let state = job.state.to_uppercase();
    if state == "COMPLETED" || state == "SUCCEEDED" {
        return Ok(AnalyzeJobFailureReport::Completed(CompletionReport {
            ok: true,
            summary: "Job completed successfully — no failure to analyze.".to_string(),
            job: report,
        }));
    }

    // --- 3. Gather log evidence (S3 first, then CloudWatch) ---------------
    let evidence = gather_log_evidence(
        source,
        &found.scope,
        &job_id_value,
        &job,
        &log_type,
        &stream,
    )
    .await;

    // --- 4. Extract the error-relevant lines ------------------------------
    // Controller (pod-level) evidence is analyzed first and reported
    // separately: a pod that never started leaves nothing in the driver log, so
    // its errors must not be buried behind the Spark application logs.
    let controller_filtered = noise::filter(&evidence.controller_log_text);
    let controller_analysis = analysis::extract_error_sections(&controller_filtered.text);

    let filtered = noise::filter(&evidence.log_text);
    let application_analysis = analysis::extract_error_sections(&filtered.text);

    let candidate_causes = sanitize_causes(application_analysis.candidate_causes, cluster);
    let controller_candidate_causes =
        sanitize_causes(controller_analysis.candidate_causes, cluster);

    // The caller must always be able to analyze the failure even when the
    // heuristic extractor finds nothing: hand back the (noise-filtered,
    // sanitized) raw logs themselves.
    let relevant_lines: Vec<&str> = filtered
        .text
        .split('\n')
        .filter(|line| !line.trim().is_empty() && !noise::is_generic_noise_info(line))
        .collect();
    let mut truncated = relevant_lines.len() > RAW_LOG_TAIL_LINES
        || filtered.text.contains("[earlier log lines omitted]");
    let raw_logs = etl::clean_tail(
        &tail_lines(&relevant_lines, RAW_LOG_TAIL_LINES),
        cluster,
        RAW_LOG_MAX_CHARS,
        &mut truncated,
    );
    let raw_log_tail_lines = raw_logs.lines().count();

    let controller_relevant_lines: Vec<&str> = controller_filtered
        .text
        .split('\n')
        .filter(|line| !line.trim().is_empty() && !noise::is_generic_noise_info(line))
        .collect();
    let mut controller_truncated = controller_relevant_lines.len() > CONTROLLER_TAIL_LINES
        || controller_filtered
            .text
            .contains("[earlier log lines omitted]");
    let controller_raw_logs = etl::clean_tail(
        &tail_lines(&controller_relevant_lines, CONTROLLER_TAIL_LINES),
        cluster,
        4_000,
        &mut controller_truncated,
    );

    let diagnosis = etl::diagnose(
        &job,
        if log_type == "driver" {
            &filtered.text
        } else {
            ""
        },
        &evidence.status,
    );
    let failures = diagnosis.failed_names();
    let has_controller_evidence = !controller_analysis.error_tail.is_empty()
        || !controller_analysis.tracebacks.is_empty()
        || !controller_candidate_causes.is_empty();
    let has_evidence = !application_analysis.error_tail.is_empty()
        || !application_analysis.tracebacks.is_empty()
        || has_controller_evidence
        || !failures.is_empty();

    let mut summary = summarize_failure(
        &state,
        report.failure_reason.as_deref().unwrap_or_default(),
        report.state_details.as_deref().unwrap_or_default(),
        &candidate_causes,
        &controller_candidate_causes,
        &evidence.source,
        has_evidence,
    );

    if !failures.is_empty() {
        let names = failures.join(", ");
        summary.push_str("\nETLLogger FAILURE: ");
        summary.extend(names.chars().take(1024));
        if names.chars().count() > 1024 {
            summary.push('…');
        }
    }

    Ok(AnalyzeJobFailureReport::Failure(Box::new(FailureReport {
        diagnosis,
        job: report,
        summary,
        controller_evidence: ControllerEvidence {
            log_source: evidence.controller_source.clone(),
            error_tail: sanitize_lines(
                controller_analysis.error_tail,
                cluster,
                2_000,
                &mut controller_truncated,
            ),
            tracebacks: sanitize_lines(
                controller_analysis.tracebacks,
                cluster,
                2_000,
                &mut controller_truncated,
            ),
            deepest_caused_by: controller_analysis
                .deepest_caused_by
                .as_deref()
                .map(|text| etl::clean_tail(text, cluster, 1_000, &mut controller_truncated)),
            candidate_causes: controller_candidate_causes,
            raw_logs: controller_raw_logs,
            truncated: controller_truncated,
        },
        evidence: Evidence {
            log_source: evidence.source.clone(),
            error_tail: sanitize_lines(
                application_analysis.error_tail,
                cluster,
                3_000,
                &mut truncated,
            ),
            tracebacks: sanitize_lines(
                application_analysis.tracebacks,
                cluster,
                5_000,
                &mut truncated,
            ),
            deepest_caused_by: application_analysis
                .deepest_caused_by
                .as_deref()
                .map(|text| etl::clean_tail(text, cluster, 1_000, &mut truncated)),
            step_ids: if log_type == "driver" {
                let ids = application_analysis.step_ids;
                truncated |= ids.len() > 64;
                ids[ids.len().saturating_sub(64)..].to_vec()
            } else {
                vec![]
            },
            candidate_causes,
            truncated,
            raw_logs,
        },
        meta: ReportMeta {
            total_log_lines: evidence.log_text.lines().count(),
            noise_filtered_lines: filtered.hidden_count,
            raw_log_tail_lines,
            controller_log_lines: controller_relevant_lines.len(),
            analysis_generated: chrono::Utc::now().to_rfc3339(),
        },
    })))
}

fn tail_lines(lines: &[&str], count: usize) -> String {
    let start = lines.len().saturating_sub(count);
    lines[start..].join("\n")
}

fn sanitize_lines(
    lines: Vec<String>,
    cluster: &str,
    mut remaining: usize,
    truncated: &mut bool,
) -> Vec<String> {
    let mut output = Vec::new();
    for line in lines.into_iter().rev() {
        if remaining == 0 {
            *truncated = true;
            break;
        }
        let text = etl::clean_tail(&line, cluster, remaining, truncated);
        remaining = remaining.saturating_sub(text.chars().count() + 1);
        output.push(text);
    }
    output.reverse();
    output
}

fn sanitize_causes(
    causes: Vec<analysis::CandidateCause>,
    cluster: &str,
) -> Vec<analysis::CandidateCause> {
    causes
        .into_iter()
        .map(|cause| analysis::CandidateCause {
            evidence: etl::clean(&cause.evidence, cluster)
                .chars()
                .take(200)
                .collect(),
            ..cause
        })
        .collect()
}

fn summarize_failure(
    state: &str,
    failure_reason: &str,
    state_details: &str,
    candidate_causes: &[analysis::CandidateCause],
    controller_candidate_causes: &[analysis::CandidateCause],
    source: &str,
    has_evidence: bool,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if !failure_reason.is_empty() {
        parts.push(format!("EMR failure reason: {failure_reason}"));
    }
    if !state_details.is_empty() {
        parts.push(format!("State details: {state_details}"));
    }
    // Pod-level causes lead: they explain failures that never reach Spark.
    if !controller_candidate_causes.is_empty() {
        parts.push(format!(
            "Controller (pod-level) causes: {}",
            describe_causes(controller_candidate_causes)
        ));
    }
    if !candidate_causes.is_empty() {
        parts.push(format!(
            "Application (Spark) causes: {}",
            describe_causes(candidate_causes)
        ));
    }
    if source == "none" {
        parts.push("No application log text was retrieved. Check monitoringConfiguration for lookup results.".to_string());
    } else if !has_evidence {
        parts.push("No structured error evidence was extracted automatically; analyze controllerEvidence.rawLogs and evidence.rawLogs directly.".to_string());
    }

    if parts.is_empty() {
        format!("Job is in state {state} with no additional detail available.")
    } else {
        parts.join("\n")
    }
}

fn describe_causes(causes: &[analysis::CandidateCause]) -> String {
    causes
        .iter()
        .map(|cause| format!("{} ({})", cause.cause, cause.confidence))
        .collect::<Vec<_>>()
        .join("; ")
}

// --- Log gathering -------------------------------------------------------

struct LogEvidence {
    status: serde_json::Value,
    log_text: String,
    /// "s3" | "cloudwatch" | "none"
    source: String,
    /// Pod-level (control-logs / controller container) text, gathered separately.
    controller_log_text: String,
    controller_source: String,
}

/// One tier's text plus where it came from.
struct SourcedText {
    text: String,
    source: String,
}

#[derive(Default)]
struct SplitEvidence {
    status: Option<&'static str>,
    controller: Option<SourcedText>,
    application: Option<SourcedText>,
}

async fn within_log_budget(future: impl Future<Output = SplitEvidence>) -> SplitEvidence {
    tokio::time::timeout(std::time::Duration::from_secs(30), future)
        .await
        .unwrap_or_else(|_| SplitEvidence {
            status: Some("timeout"),
            ..Default::default()
        })
}

/// Fetch the job's logs, S3 preferred then CloudWatch. Destination resolution
/// mirrors the desktop Logs page (`log_destinations`):
///
///  - S3 → `configurationOverrides.monitoringConfiguration.s3MonitoringConfiguration.logUri`
///    → prefix `{logUri prefix}{virtualClusterId}/jobs/{jobId}/`
///  - CloudWatch → `cloudWatchMonitoringConfiguration` (logGroupName +
///    streamNamePrefix), falling back to the conventional
///    `/aws/emr-containers/jobs/{jobId}` group with the job id as the stream
///    prefix. As a last resort, S3-only jobs also probe the conventional group
///    in case the S3 archive is empty.
async fn gather_log_evidence<S: JobDataSource>(
    source: &S,
    scope: &JobScope,
    job_id_value: &str,
    job: &JobRef,
    log_type: &str,
    stream: &str,
) -> LogEvidence {
    let mut destinations = job.log_destinations.clone();
    // Mirror the Logs page: configured destinations win, otherwise fall back to
    // the conventional CloudWatch group naming.
    if destinations.is_empty() {
        destinations.cloud_watch = Some(log_destinations::default_cloud_watch_destination(
            job_id_value,
        ));
    }

    // S3 is listed once and CloudWatch fetched once; the results are split into
    // controller (pod-level) and application (driver/executor) text rather than
    // querying AWS twice for the same data.
    let mut split = SplitEvidence::default();

    if let Some(s3) = &destinations.s3 {
        split = within_log_budget(fetch_s3_evidence(source, scope, s3, stream, log_type)).await;
    }

    let mut status = serde_json::json!({
        "s3":{"configured":job.log_destinations.s3.is_some(),"status":split.status.unwrap_or("notConfigured")},
        "cloudWatch":{"configured":job.log_destinations.cloud_watch.is_some(),"status":"notQueried"}
    });
    // A configured CloudWatch stream may contain a missing ETL summary.
    let missing_summary = stream == "auto"
        && log_type == "driver"
        && job.log_destinations.cloud_watch.is_some()
        && split
            .application
            .as_ref()
            .is_some_and(|app| !etl::complete_summary(&app.text));
    if split.application.is_none() || missing_summary {
        let cloud_watch = destinations.cloud_watch.clone().or_else(|| {
            // S3-only jobs whose archive is empty/missing still often wrote to
            // the conventional group, so probe it as a last resort.
            destinations
                .s3
                .as_ref()
                .map(|_| log_destinations::default_cloud_watch_destination(job_id_value))
        });

        if let Some(cloud_watch) = cloud_watch {
            let from_cloud_watch = within_log_budget(fetch_cloud_watch_evidence(
                source,
                scope,
                job_id_value,
                &cloud_watch,
                log_type,
                stream,
            ))
            .await;
            status["cloudWatch"]["status"] = serde_json::json!(from_cloud_watch.status);
            if split.controller.is_none() {
                split.controller = from_cloud_watch.controller;
            }
            if split.application.is_none() {
                split.application = from_cloud_watch.application;
            } else if missing_summary {
                if let (Some(app), Some(cw)) =
                    (&mut split.application, from_cloud_watch.application)
                {
                    if etl::complete_summary(&cw.text) {
                        app.text.push_str("\n[CloudWatch driver]\n");
                        app.text.push_str(&cw.text);
                        app.source = "s3+cloudwatch".to_owned();
                    }
                }
            }
        }
    }

    let empty = || SourcedText {
        text: String::new(),
        source: "none".to_owned(),
    };
    let app = split.application.unwrap_or_else(empty);
    let controller = split.controller.unwrap_or_else(empty);
    LogEvidence {
        status,
        log_text: app.text,
        source: app.source,
        controller_log_text: controller.text,
        controller_source: controller.source,
    }
}

/// List the job's S3 log objects once, then read the controller and application
/// tiers separately.
async fn fetch_s3_evidence<S: JobDataSource>(
    source: &S,
    scope: &JobScope,
    s3: &log_destinations::S3Destination,
    desired_stream: &str,
    application_type: &str,
) -> SplitEvidence {
    let objects = match source.list_s3_objects(scope, &s3.bucket, &s3.prefix).await {
        Ok(objects) => objects,
        Err(error) => return log_failure(error),
    };
    let controller_objects: Vec<_> = objects.iter().filter(|o| o.is_controller()).collect();
    let application_objects: Vec<_> = objects
        .iter()
        .filter(|o| o.log_type.eq_ignore_ascii_case(application_type))
        .collect();
    let mut error = None;
    let controller_text = read_s3_objects(
        source,
        scope,
        &s3.bucket,
        &controller_objects,
        (application_type == "controller" && desired_stream != "auto").then_some(desired_stream),
        &mut error,
    )
    .await;
    let automatic = desired_stream == "auto";
    let mut application_text = if application_type == "controller" {
        controller_text.clone()
    } else {
        read_s3_objects(
            source,
            scope,
            &s3.bucket,
            &application_objects,
            Some(if automatic { "stderr" } else { desired_stream }),
            &mut error,
        )
        .await
    };
    if automatic && application_type == "driver" && !etl::complete_summary(&application_text) {
        let stdout = read_s3_objects(
            source,
            scope,
            &s3.bucket,
            &application_objects,
            Some("stdout"),
            &mut error,
        )
        .await;
        if !stdout.is_empty() {
            application_text = if application_text.is_empty() {
                stdout
            } else if etl::complete_summary(&stdout) {
                format!("{application_text}\n[driver stdout]\n{stdout}")
            } else {
                // Keep stderr last if stdout consists only of routine output.
                format!("[driver stdout]\n{stdout}\n[driver stderr]\n{application_text}")
            };
        }
    }
    let status = error.unwrap_or(if objects.is_empty() {
        "notFound"
    } else if application_text.is_empty() {
        "empty"
    } else {
        "available"
    });
    SplitEvidence {
        status: Some(status),
        controller: (!controller_text.is_empty()).then(|| SourcedText {
            text: controller_text,
            source: "s3".to_string(),
        }),
        application: (!application_text.is_empty()).then(|| SourcedText {
            text: application_text,
            source: "s3".to_string(),
        }),
    }
}

fn log_error(error: &crate::error::AppError) -> &'static str {
    let reason = format!("{} {}", error.code, error.message).to_ascii_lowercase();
    if reason.contains("accessdenied")
        || reason.contains("access denied")
        || reason.contains("not authorized")
    {
        "accessDenied"
    } else if reason.contains("notfound") || reason.contains("nosuchkey") {
        "notFound"
    } else if reason.contains("timeout") || reason.contains("timed out") {
        "timeout"
    } else {
        "readFailed"
    }
}

fn log_failure(error: crate::error::AppError) -> SplitEvidence {
    SplitEvidence {
        status: Some(log_error(&error)),
        ..Default::default()
    }
}

async fn read_s3_objects<S: JobDataSource>(
    source: &S,
    scope: &JobScope,
    bucket: &str,
    objects: &[&LogObject],
    desired_stream: Option<&str>,
    error: &mut Option<&'static str>,
) -> String {
    // Listings are newest first. Concatenate only the selected recent
    // fragments in chronological order so the final ETLLogger snapshot wins.
    let mut candidates: Vec<_> = objects
        .iter()
        .copied()
        .filter(|object| desired_stream.is_none_or(|stream| object.stream() == stream))
        .take(MAX_S3_OBJECTS_PER_TIER)
        .collect();
    candidates.reverse();
    let mut messages = Vec::new();
    for object in candidates {
        match source.get_s3_object(scope, bucket, &object.s3_key).await {
            Err(e) => *error = Some(log_error(&e)),
            Ok(content) if !content.trim().is_empty() => messages.push(normalize_log(content)),
            Ok(_) => {}
        }
    }
    messages.join("\n")
}

/// Fetch the job's CloudWatch entries once, then split them by stream name:
/// driver / executor streams are the application tier, everything else (the
/// control pod) is the controller tier.
async fn fetch_cloud_watch_evidence<S: JobDataSource>(
    source: &S,
    scope: &JobScope,
    job_id_value: &str,
    destination: &log_destinations::CloudWatchDestination,
    log_type: &str,
    stream: &str,
) -> SplitEvidence {
    let selection = LogSelection {
        job_id: job_id_value,
        log_type,
        stream,
    };
    let events = match source
        .get_logs(
            scope,
            &selection,
            &destination.log_group_name,
            destination.stream_name_prefix.as_deref().unwrap_or(""),
            CLOUDWATCH_EVENT_LIMIT,
        )
        .await
    {
        Ok(events) => events,
        Err(error) => return log_failure(error),
    };

    let mut controller_events = Vec::new();
    let mut application_events = Vec::new();
    for event in events {
        let Some(kind) = selection.selected_kind(&event.stream_name) else {
            continue;
        };
        let message = normalize_log(event.message);
        if message.trim().is_empty() {
            continue;
        }
        if kind == "controller" {
            controller_events.push(message.clone());
        }
        if kind == log_type {
            application_events.push(message);
        }
    }

    SplitEvidence {
        status: Some(if application_events.is_empty() {
            "empty"
        } else {
            "available"
        }),
        controller: (!controller_events.is_empty()).then(|| SourcedText {
            text: controller_events.join("\n"),
            source: "cloudwatch".to_string(),
        }),
        application: (!application_events.is_empty()).then(|| SourcedText {
            text: application_events.join("\n"),
            source: "cloudwatch".to_string(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use std::sync::Mutex;

    /// Records what the tool asked for so the tests can assert on AWS access
    /// patterns (the TS suite did the same with a hand-rolled BridgeClient).
    #[derive(Default)]
    struct Calls {
        found_ids: Vec<String>,
        lookups: Vec<JobLookup>,
        listed_s3: Vec<(String, String)>,
        read_keys: Vec<String>,
        cloud_watch: Vec<(String, String)>,
    }

    /// A fake data source. Each closure-ish field is a canned response; `calls`
    /// captures the requests.
    struct Fake {
        calls: Mutex<Calls>,
        job: JobRef,
        s3_objects: Vec<LogObject>,
        /// Key substring → content. First match wins.
        s3_contents: Vec<(String, String)>,
        cloud_watch_events: Vec<LogEvent>,
        /// When set, `get_logs` fails — used to assert S3 was preferred.
        cloud_watch_fails: bool,
        find_fails: bool,
    }

    impl Fake {
        fn new(job: JobRef) -> Self {
            Self {
                calls: Mutex::new(Calls::default()),
                job,
                s3_objects: Vec::new(),
                s3_contents: Vec::new(),
                cloud_watch_events: Vec::new(),
                cloud_watch_fails: false,
                find_fails: false,
            }
        }

        fn calls(&self) -> std::sync::MutexGuard<'_, Calls> {
            self.calls.lock().expect("calls lock")
        }
    }

    fn failed_job(id: &str) -> JobRef {
        JobRef {
            id: id.to_string(),
            name: Some("my-job".to_string()),
            state: "FAILED".to_string(),
            virtual_cluster_id: "vc-1".to_string(),
            created_at: Some("2026-08-01T10:00:00.000Z".to_string()),
            ..Default::default()
        }
    }

    fn s3_only_destinations(job: &JobRef) -> log_destinations::JobLogDestinations {
        log_destinations::resolve_monitoring(
            &job.id,
            &job.virtual_cluster_id,
            Some("s3://my-log-bucket/path/"),
            None,
            None,
        )
    }

    impl JobDataSource for Fake {
        async fn find_job(&self, job_id: &str, lookup: JobLookup) -> AppResult<FoundJob> {
            self.calls().lookups.push(lookup);
            self.calls().found_ids.push(job_id.to_string());
            if self.find_fails {
                return Err(AppError::validation("must not search"));
            }
            Ok(FoundJob {
                job: JobRef {
                    id: job_id.to_string(),
                    ..self.job.clone()
                },
                scope: JobScope {
                    account_id: "acct-1".into(),
                    region: "us-east-1".into(),
                },
            })
        }

        async fn list_s3_objects(
            &self,
            _scope: &JobScope,
            bucket: &str,
            prefix: &str,
        ) -> AppResult<Vec<LogObject>> {
            self.calls()
                .listed_s3
                .push((bucket.to_string(), prefix.to_string()));
            Ok(self.s3_objects.clone())
        }

        async fn get_s3_object(
            &self,
            _scope: &JobScope,
            _bucket: &str,
            key: &str,
        ) -> AppResult<String> {
            self.calls().read_keys.push(key.to_string());
            for (needle, content) in &self.s3_contents {
                if key.contains(needle.as_str()) {
                    return Ok(content.clone());
                }
            }
            Ok(String::new())
        }

        async fn get_logs(
            &self,
            _scope: &JobScope,
            _selection: &LogSelection<'_>,
            log_group_name: &str,
            stream_name_prefix: &str,
            _limit: i32,
        ) -> AppResult<Vec<LogEvent>> {
            self.calls()
                .cloud_watch
                .push((log_group_name.to_string(), stream_name_prefix.to_string()));
            if self.cloud_watch_fails {
                return Err(AppError::internal(
                    "should not reach CloudWatch when S3 has logs",
                ));
            }
            Ok(self.cloud_watch_events.clone())
        }
    }

    fn args(job_id: &str) -> AnalyzeJobFailureArgs {
        AnalyzeJobFailureArgs {
            job_id: job_id.to_string(),
            log_type: None,
            stream: None,
        }
    }

    /// Parse the report back out of its JSON so assertions read like the TS ones.
    fn parse(report: &AnalyzeJobFailureReport) -> serde_json::Value {
        serde_json::to_value(report).expect("report is valid JSON")
    }

    #[tokio::test]
    async fn keeps_account_metadata_out_of_the_report() {
        let fake = Fake::new(failed_job("job-00000abc"));
        let report = run(&fake, &args("job-00000abc")).await.expect("report");
        let json = parse(&report);

        assert!(fake.calls().found_ids.contains(&"job-00000abc".to_string()));
        assert_eq!(fake.calls().lookups, [JobLookup::Diagnosis]);
        assert!(json.get("foundInOtherAccount").is_none());
        assert_eq!(json["job"]["id"], "job-00000abc");
        assert!(json.get("account").is_none());
    }

    #[tokio::test]
    async fn normalizes_a_spark_prefixed_id_before_searching() {
        let mut job = failed_job("job-00000abc");
        job.state = "COMPLETED".to_string();
        let fake = Fake::new(job);

        run(&fake, &args("  spark-job-00000abc  "))
            .await
            .expect("report");

        assert_eq!(fake.calls().found_ids, vec!["job-00000abc".to_string()]);
    }

    #[tokio::test]
    async fn short_circuits_on_a_completed_job_without_fetching_logs() {
        let mut job = failed_job("job-ok");
        job.state = "COMPLETED".to_string();
        job.finished_at = Some("2026-08-01T10:30:00.000Z".to_string());
        let fake = Fake::new(job);

        let report = run(&fake, &args("job-ok")).await.expect("report");
        let json = parse(&report);

        assert_eq!(json["ok"], true);
        let calls = fake.calls();
        assert!(
            calls.listed_s3.is_empty(),
            "no S3 listing for a completed job"
        );
        assert!(calls.cloud_watch.is_empty(), "no CloudWatch fetch either");
    }

    #[tokio::test]
    async fn driver_summary_beats_tail_and_excludes_executor_and_private_context() {
        let mut job = failed_job("job-etl");
        job.log_destinations = s3_only_destinations(&job);
        job.driver = Some(
            serde_json::json!({"type":"sparkSubmit","entryPoint":"s3://my-log-bucket/jobs/etl.jar",
            "entryPointArguments":["--names=a,b__c","--password","private-value"],
            "sparkSubmitParameters":"--conf spark.executor.instances=2 --conf spark.hadoop.fs.s3a.secret.key=private-value"}),
        );
        job.application = Some(
            serde_json::json!([{"classification":"spark-defaults","properties":{"spark.sql.session.timeZone":"Asia/Shanghai","password":"private-value"}}]),
        );
        let mut fake = Fake::new(job);
        fake.s3_objects = ["executor-stderr", "driver-stderr", "driver-stdout"]
            .into_iter()
            .map(|name| LogObject {
                s3_key: format!("path/vc-1/jobs/job-etl/{name}"),
                log_type: name.split('-').next().unwrap().to_owned(),
            })
            .collect();
        fake.s3_contents = vec![
            ("driver-stderr".into(),"Caused by: java.lang.reflect.InvocationTargetException\nCaused by: com.example.etl.Exception$JobDependenciesError: vc-1".into()),
            ("driver-stdout".into(),format!("Total jobs: 2, success: 1, failed: 1, skipped: 0\nDetails:\njob name: a SUCCESS x 4\njob name: b__c FAILURE x 1, job id: 529779\n{}","more\n".repeat(350)))
        ];
        let result = parse(&run(&fake, &args("job-etl")).await.unwrap());
        let wire = result.to_string();
        for secret in ["my-log-bucket", "private-value", "vc-1", "acct-1"] {
            assert!(!wire.contains(secret), "{wire}");
        }
        assert!(wire.contains("java.lang.reflect.InvocationTargetException"));
        assert!(wire.contains("com.example.etl.Exception$JobDependenciesError"));
        assert_eq!(result["etlSummary"]["jobs"][1]["businessJobId"], "529779");
        assert_eq!(result["sparkSubmitJobDriver"]["executionOrder"][1], "b__c");
        assert_eq!(
            result["applicationConfiguration"][0]["properties"]["spark.sql.session.timeZone"],
            "Asia/Shanghai"
        );
        assert_eq!(fake.calls().read_keys.len(), 2);
    }

    #[tokio::test]
    async fn log_pages_prioritize_driver_and_do_not_expose_other_prefixes() {
        use super::super::read_only::*;
        let mut job = failed_job("job-large");
        job.log_destinations = s3_only_destinations(&job);
        let mut source = Fake::new(job);
        for n in 0..500 {
            source.s3_objects.push(LogObject {
                s3_key: format!("path/vc-1/jobs/job-large/executor-{n}/stderr"),
                log_type: "executor".into(),
            });
        }
        for name in ["job-other", "job-large"] {
            source.s3_objects.push(LogObject {
                s3_key: format!("path/vc-1/jobs/{name}/driver/stderr"),
                log_type: "driver".into(),
            });
        }
        let mut req = ListJobLogObjectsArgs {
            job_id: "job-large".into(),
            offset: None,
        };
        let first = list_job_log_objects(&source, &req).await.unwrap();
        assert_eq!(first.objects[0].log_type, "driver");
        assert_eq!(first.next_offset, Some(256));
        req.offset = first.next_offset;
        let second = list_job_log_objects(&source, &req).await.unwrap();
        assert_eq!(second.next_offset, None);
        let all = first
            .objects
            .iter()
            .chain(&second.objects)
            .map(|o| &o.log_id)
            .collect::<std::collections::HashSet<_>>();
        assert_eq!(all.len(), 501);
    }

    #[tokio::test]
    async fn focused_stderr_summary_skips_stdout_and_log_ids_are_job_scoped() {
        use super::super::read_only::*;
        let mut job = failed_job("job-etl");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        for stream in ["stderr", "stdout"] {
            fake.s3_objects.push(LogObject {
                s3_key: format!("path/vc-1/jobs/job-etl/driver-{stream}"),
                log_type: "driver".into(),
            });
        }
        fake.s3_contents.push((
            "stderr".into(),
            concat!(
                "26/12/18 23:15:29 INFO TaskSetManager: Starting task\n",
                "26/12/18 23:15:30 INFO ETLLogger: -- stepId=201\n",
                "Total jobs: 1, success: 0, failed: 1, skipped: 0\n",
                "job name: my__job FAILURE x 2, job id: 529779\n",
                "error: vc-1, owner=etl-team@example.org\n"
            )
            .into(),
        ));
        let report = parse(&run(&fake, &args("job-etl")).await.unwrap());
        assert_eq!(report["etlSummary"]["jobs"][0]["runs"], 2);
        assert_eq!(fake.calls().read_keys.len(), 1);
        let list = list_job_log_objects(
            &fake,
            &ListJobLogObjectsArgs {
                job_id: "job-etl".into(),
                offset: None,
            },
        )
        .await
        .unwrap();
        assert!(!serde_json::to_string(&list).unwrap().contains("vc-1"));
        let mut request = GetJobLogTextArgs {
            job_id: "job-etl".into(),
            log_id: list.objects[0].log_id.clone(),
            keyword: Some("my__job".into()),
            include_noise: None,
            tail_lines: None,
        };
        let log = get_job_log_text(&fake, &request).await.unwrap();
        assert!(log.text.contains("stepId=201"));
        assert!(log.text.contains("owner=[EMAIL]"));
        assert!(!log.text.contains("vc-1"));
        assert!(!log.text.contains("Starting task"));
        request.log_id = "invalid".into();
        assert!(get_job_log_text(&fake, &request).await.is_err());
        assert_eq!(fake.calls().read_keys.len(), 2);
    }

    #[tokio::test]
    async fn missing_failure_detail_triggers_wrapped_stdout_but_not_unneeded_cloudwatch() {
        let mut job = failed_job("job-etl");
        job.log_destinations = s3_only_destinations(&job);
        job.release_label = Some("emr-7.13.0-java8-20260410".into());
        let mut source = Fake::new(job);
        for stream in ["stderr", "stdout"] {
            source.s3_objects.push(LogObject {
                log_type: "driver".into(),
                s3_key: format!(
                    "stderr-archive/vc-1/jobs/job-etl/containers/spark-driver/{stream}.gz"
                ),
            });
        }
        let header = "Total jobs: 1, success: 0, failed: 1, skipped: 0";
        let summary =
            format!("{header}\nDetails:\njob name: task__daily FAILURE x 1, job id: 529779");
        source.s3_contents = vec![
            ("/stderr.gz".into(), header.into()),
            (
                "/stdout.gz".into(),
                serde_json::json!({"log":summary}).to_string(),
            ),
        ];
        let report = parse(&run(&source, &args("job-etl")).await.unwrap());
        assert_eq!(report["job"]["releaseLabel"], "emr-7.13.0-java8-20260410");
        assert_eq!(report["etlSummary"]["jobs"][0]["name"], "task__daily");
        let summary = report["summary"].as_str().unwrap();
        assert!(summary.contains("ETLLogger FAILURE: task__daily"));
        assert!(!summary.contains("No structured error evidence"));
        assert_eq!(
            report["monitoringConfiguration"]["cloudWatch"]["status"],
            "notQueried"
        );
        assert_eq!(source.calls().read_keys.len(), 2);
        assert!(source.calls().cloud_watch.is_empty());
    }

    #[tokio::test]
    async fn cloudwatch_uses_the_pod_path_and_respects_explicit_stream() {
        let mut source = Fake::new(failed_job("job-test"));
        for (pod, stream, text) in [
            ("spark-test-exec-1", "stderr", "ERROR unrelated executor"),
            ("spark-test-driver", "stderr", "ERROR skip this stream"),
            (
                "spark-test-driver",
                "stdout",
                "Total jobs: 1, success: 0, failed: 1, skipped: 0\njob name: my__job FAILURE x 1",
            ),
        ] {
            source.cloud_watch_events.push(LogEvent {
                message: serde_json::json!({"log":text}).to_string(),
                stream_name: format!(
                    "exec-driver/vc-1/jobs/job-test/containers/spark/{pod}/{stream}"
                ),
            });
        }
        let mut input = args("job-test");
        input.stream = Some("stdout".to_owned());
        let report = parse(&run(&source, &input).await.unwrap());
        assert_eq!(report["etlSummary"]["jobs"][0]["name"], "my__job");
        assert!(!report.to_string().contains("unrelated executor"));
        assert!(!report.to_string().contains("skip this stream"));
    }

    #[tokio::test]
    async fn state_details_are_evidence_even_when_no_driver_log_is_available() {
        let mut job = failed_job("job-etl");
        job.state_details =
            Some("Caused by: com.example.etl.Exception$JobDependenciesError: vc-1".into());
        let source = Fake::new(job);
        let report = parse(&run(&source, &args("job-etl")).await.unwrap());
        assert_eq!(
            report["job"]["candidateCauses"][0]["cause"],
            "ETL job dependency check failed"
        );
        assert_eq!(report["evidence"]["logSource"], "none");
        assert_eq!(report["meta"]["totalLogLines"], 0);
        assert!(report.get("etlSummary").is_none());
        assert!(!report.to_string().contains("vc-1"));
    }

    #[tokio::test]
    async fn prefers_s3_logs_with_the_exact_ui_prefix() {
        let mut job = failed_job("job-s3");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.s3_objects = vec![
            LogObject {
                s3_key: "path/vc-1/jobs/job-s3/driver-stderr".to_string(),
                log_type: "driver".to_string(),
            },
            LogObject {
                s3_key: "path/vc-1/jobs/job-s3/driver-stdout".to_string(),
                log_type: "driver".to_string(),
            },
        ];
        fake.s3_contents = vec![(
            "stderr".to_string(),
            concat!(
                "23/08/01 10:00:01 INFO TaskSetManager: Starting task\n",
                "23/08/01 10:00:02 ERROR SparkContext: Job aborted\n",
                "Caused by: java.lang.OutOfMemoryError: Java heap space",
            )
            .to_string(),
        )];
        fake.cloud_watch_fails = true;

        let report = run(&fake, &args("job-s3")).await.expect("report");
        let json = parse(&report);

        // Same prefix the desktop Logs page builds — no leading "/" that would
        // match no real S3 key.
        assert_eq!(
            fake.calls().listed_s3,
            vec![(
                "my-log-bucket".to_string(),
                "path/vc-1/jobs/job-s3/".to_string()
            )]
        );
        assert_eq!(json["evidence"]["logSource"], "s3");
        assert!(fake.calls().read_keys.iter().any(|k| k.contains("stderr")));
        assert!(json["evidence"]["deepestCausedBy"]
            .as_str()
            .unwrap_or_default()
            .contains("OutOfMemoryError"));
        assert!(json["evidence"]["candidateCauses"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["cause"].as_str().unwrap_or_default().contains("OOM")));
        // The noise-filtered log text is returned too, so the caller can always
        // judge beyond the heuristic fields.
        let raw = json["evidence"]["rawLogs"].as_str().unwrap_or_default();
        assert!(raw.contains("ERROR SparkContext: Job aborted"));
        assert!(raw.contains("Caused by: java.lang.OutOfMemoryError: Java heap space"));
    }

    #[tokio::test]
    async fn falls_back_to_cloud_watch_when_s3_yields_nothing() {
        let mut job = failed_job("job-cw");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.s3_objects = Vec::new();
        fake.cloud_watch_events = vec![LogEvent {
            message: "23/08/01 10:00:02 ERROR SparkContext: Job failed".to_string(),
            stream_name: "driver-stderr".to_string(),
        }];

        let report = run(&fake, &args("job-cw")).await.expect("report");
        let json = parse(&report);
        assert_eq!(json["evidence"]["logSource"], "cloudwatch");
    }

    #[tokio::test]
    async fn uses_the_conventional_group_without_a_monitoring_config() {
        let fake = {
            let mut fake = Fake::new(failed_job("job-plain"));
            fake.cloud_watch_events = vec![LogEvent {
                message: "23/08/01 ERROR SparkContext: failed".to_string(),
                stream_name: "driver-stderr".to_string(),
            }];
            fake
        };

        let report = run(&fake, &args("job-plain")).await.expect("report");
        let json = parse(&report);

        assert_eq!(
            fake.calls().cloud_watch,
            vec![(
                "/aws/emr-containers/jobs/job-plain".to_string(),
                "job-plain".to_string()
            )]
        );
        assert_eq!(json["evidence"]["logSource"], "cloudwatch");
    }

    #[tokio::test]
    async fn probes_the_conventional_group_for_an_empty_s3_archive() {
        let mut job = failed_job("job-s3only");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.cloud_watch_events = vec![LogEvent {
            message: "23/08/01 ERROR SparkContext: failed".to_string(),
            stream_name: "driver-stderr".to_string(),
        }];

        let report = run(&fake, &args("job-s3only")).await.expect("report");
        let json = parse(&report);

        assert_eq!(
            fake.calls().cloud_watch,
            vec![(
                "/aws/emr-containers/jobs/job-s3only".to_string(),
                "job-s3only".to_string()
            )]
        );
        assert_eq!(json["evidence"]["logSource"], "cloudwatch");
    }

    #[tokio::test]
    async fn returns_raw_logs_and_guidance_when_heuristics_find_nothing() {
        let mut job = failed_job("job-noev");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.s3_objects = vec![LogObject {
            s3_key: "path/vc-1/jobs/job-noev/driver-stderr".to_string(),
            log_type: "driver".to_string(),
        }];
        fake.s3_contents = vec![(
            "stderr".to_string(),
            concat!(
                "application output line one\n",
                "23/08/01 10:00:05 INFO ApplicationMaster: preparing to shut down\n",
                "some unstructured shutdown notice without any exception markers",
            )
            .to_string(),
        )];
        fake.cloud_watch_fails = true;

        let report = run(&fake, &args("job-noev")).await.expect("report");
        let json = parse(&report);

        // Heuristics found nothing...
        assert_eq!(json["evidence"]["errorTail"].as_array().unwrap().len(), 0);
        assert_eq!(json["evidence"]["tracebacks"].as_array().unwrap().len(), 0);
        assert!(json["evidence"]["deepestCausedBy"].is_null());
        assert_eq!(
            json["evidence"]["candidateCauses"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
        // ...but the caller still gets the noise-filtered, sanitized logs.
        assert_eq!(json["evidence"]["logSource"], "s3");
        let raw = json["evidence"]["rawLogs"].as_str().unwrap_or_default();
        assert!(raw.contains("application output line one"));
        assert!(raw.contains("unstructured shutdown notice"));
        // Routine INFO noise is filtered out of the raw evidence.
        assert!(!raw.contains("INFO ApplicationMaster"));
        assert_eq!(json["evidence"]["truncated"], false);
        assert!(json["summary"]
            .as_str()
            .unwrap_or_default()
            .contains("rawLogs"));
    }

    #[tokio::test]
    async fn collects_control_logs_as_controller_evidence() {
        let mut job = failed_job("job-ctl");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.s3_objects = vec![
            LogObject {
                s3_key: "path/vc-1/jobs/job-ctl/control-logs/job-ctl-qs8tm/stderr.gz".to_string(),
                log_type: "controller".to_string(),
            },
            LogObject {
                s3_key:
                    "path/vc-1/jobs/job-ctl/containers/spark-job-ctl/spark-job-ctl-driver/stderr.gz"
                        .to_string(),
                log_type: "driver".to_string(),
            },
        ];
        fake.s3_contents = vec![
            (
                "control-logs".to_string(),
                concat!(
                    "2026-08-01T10:00:00Z Failed to pull image \"my-registry/spark:1.0\": ErrImagePull\n",
                    "2026-08-01T10:00:05Z ERROR pod spark-job-ctl-driver failed to start",
                )
                .to_string(),
            ),
            (
                "containers".to_string(),
                concat!(
                    "23/08/01 10:00:01 INFO TaskSetManager: Starting task\n",
                    "23/08/01 10:00:02 ERROR SparkContext: Job aborted",
                )
                .to_string(),
            ),
        ];
        fake.cloud_watch_fails = true;

        let report = run(&fake, &args("job-ctl")).await.expect("report");
        let json = parse(&report);

        // Both tiers are read from the single listing.
        let calls = fake.calls();
        assert!(calls.read_keys.iter().any(|k| k.contains("/control-logs/")));
        assert!(calls.read_keys.iter().any(|k| k.contains("/containers/")));
        drop(calls);

        // Controller evidence is reported separately, not mixed into the
        // application logs.
        assert_eq!(json["controllerEvidence"]["logSource"], "s3");
        let controller_raw = json["controllerEvidence"]["rawLogs"]
            .as_str()
            .unwrap_or_default();
        assert!(controller_raw.contains("ErrImagePull"));
        assert!(json["controllerEvidence"]["errorTail"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l.as_str().unwrap_or_default().contains("failed to start")));
        let app_raw = json["evidence"]["rawLogs"].as_str().unwrap_or_default();
        assert!(app_raw.contains("ERROR SparkContext: Job aborted"));
        assert!(!app_raw.contains("ErrImagePull"));
    }

    #[tokio::test]
    async fn reports_controller_causes_ahead_of_application_causes() {
        let mut job = failed_job("job-oomkill");
        job.log_destinations = s3_only_destinations(&job);
        let mut fake = Fake::new(job);
        fake.s3_objects = vec![LogObject {
            s3_key: "path/vc-1/jobs/job-oomkill/control-logs/job-oomkill-ab12c/stderr.gz"
                .to_string(),
            log_type: "controller".to_string(),
        }];
        fake.s3_contents = vec![(
            "control-logs".to_string(),
            "2026-08-01T10:00:00Z ERROR container OOMKilled: exceeded memory limit".to_string(),
        )];

        let report = run(&fake, &args("job-oomkill")).await.expect("report");
        let json = parse(&report);

        assert!(json["controllerEvidence"]["candidateCauses"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["cause"].as_str().unwrap_or_default().contains("OOM")));
        assert!(json["summary"]
            .as_str()
            .unwrap_or_default()
            .contains("Controller (pod-level) causes"));
        // No application logs existed, but the pod-level cause still surfaced.
        assert_eq!(json["evidence"]["logSource"], "none");
    }

    #[tokio::test]
    async fn splits_cloud_watch_streams_into_both_tiers_in_one_fetch() {
        let mut fake = Fake::new(failed_job("job-cwsplit"));
        fake.cloud_watch_events = vec![
            LogEvent {
                message: "ERROR pod job-cwsplit-ab12c: ErrImagePull".to_string(),
                stream_name: "job-cwsplit-ab12c/stderr".to_string(),
            },
            LogEvent {
                message: "23/08/01 ERROR SparkContext: Job aborted".to_string(),
                stream_name: "spark-job-cwsplit-driver/stderr".to_string(),
            },
        ];

        let report = run(&fake, &args("job-cwsplit")).await.expect("report");
        let json = parse(&report);

        // One CloudWatch fetch serves both tiers — no duplicate AWS calls.
        assert_eq!(fake.calls().cloud_watch.len(), 1);

        assert_eq!(json["controllerEvidence"]["logSource"], "cloudwatch");
        assert!(json["controllerEvidence"]["rawLogs"]
            .as_str()
            .unwrap_or_default()
            .contains("ErrImagePull"));
        assert_eq!(json["evidence"]["logSource"], "cloudwatch");
        let app_raw = json["evidence"]["rawLogs"].as_str().unwrap_or_default();
        assert!(app_raw.contains("ERROR SparkContext: Job aborted"));
        assert!(!app_raw.contains("ErrImagePull"));
    }

    // --- Job id validation ------------------------------------------------

    #[tokio::test]
    async fn rejects_a_malformed_job_id_without_searching() {
        let mut fake = Fake::new(failed_job("unused"));
        // Any lookup would error, proving none was attempted.
        fake.find_fails = true;

        // A truncated id — the common failure mode when a model copies it along.
        let report = run(&fake, &args("0000000381pbkl")).await.expect("report");
        let json = parse(&report);

        let calls = fake.calls();
        assert!(calls.found_ids.is_empty(), "no search for a malformed id");
        assert!(calls.lookups.is_empty());
        assert!(calls.listed_s3.is_empty());
        assert!(calls.cloud_watch.is_empty());
        drop(calls);

        assert_eq!(json["ok"], false);
        assert_eq!(json["error"], "invalidJobId");
        assert_eq!(json["providedJobId"], "0000000381pbkl");
        assert!(json["summary"]
            .as_str()
            .unwrap_or_default()
            .contains("truncated"));
        assert!(json["nextStep"]
            .as_str()
            .unwrap_or_default()
            .contains("Ask the user"));
    }

    #[tokio::test]
    async fn rejects_ids_that_are_clearly_not_emr_job_ids() {
        let mut fake = Fake::new(failed_job("unused"));
        fake.find_fails = true;

        for bad in [
            "my failed job",
            "the job from yesterday",
            "0000000381T77O3G8F5x",
        ] {
            let report = run(&fake, &args(bad)).await.expect("report");
            assert_eq!(parse(&report)["error"], "invalidJobId", "input: {bad}");
        }
    }

    #[tokio::test]
    async fn accepts_well_formed_ids_with_or_without_the_spark_prefix() {
        let mut job = failed_job("unused");
        job.state = "COMPLETED".to_string();
        let fake = Fake::new(job);

        for input in [
            "0000000381t77o3g8f5",
            "spark-0000000381t77o3g8f5",
            "job-abc-123",
        ] {
            run(&fake, &args(input)).await.expect("report");
        }

        assert_eq!(
            *fake.calls().found_ids,
            vec![
                "0000000381t77o3g8f5".to_string(),
                "0000000381t77o3g8f5".to_string(),
                "job-abc-123".to_string(),
            ]
        );
    }
}
