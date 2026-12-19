//! The read-only tools beyond `analyze_job_failure`.
//!
//! In-process calls are nearly free, so the Chat model (and any external agent)
//! can drill down itself — list the log objects, then read the one that looks
//! relevant — instead of forcing every question through the one-shot analysis
//! tool. Everything here is read-only: no `StartJobRun`, no `CancelJobRun`, no
//! S3 writes.

use serde::Serialize;

use super::analyze_job_failure::{
    FoundJob, JobDataSource, JobLookup, JobReport, JobScope, LogObject,
};
use crate::error::AppResult;

/// Account shape exposed to the LLM.
///
/// Deliberately omits access keys, the AWS account number, and the full identity
/// ARN — only a human-readable username is exposed so the model can tell
/// accounts apart. This is the same projection the old bridge's `BridgeAccount`
/// enforced, and it is the one place where account data crosses to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SafeAccount {
    pub id: String,
    pub name: String,
    pub region: String,
    pub is_active: bool,
    /// Trailing segment of the identity ARN (an IAM user or role name), falling
    /// back to the account's display name. Never the ARN itself.
    pub username: String,
}

impl From<crate::models::AwsAccount> for SafeAccount {
    fn from(account: crate::models::AwsAccount) -> Self {
        let username = account
            .identity
            .as_ref()
            .and_then(|identity| identity.arn.rsplit('/').next())
            .filter(|segment| !segment.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| account.name.clone());

        Self {
            id: account.id,
            name: account.name,
            region: account.region,
            is_active: account.is_active,
            username,
        }
    }
}

pub async fn list_accounts() -> AppResult<Vec<SafeAccount>> {
    let pool = crate::db::repository::pool().await?;
    Ok(crate::db::repository::list_aws_accounts(&pool)
        .await?
        .into_iter()
        .map(SafeAccount::from)
        .collect())
}

// --- find_job -------------------------------------------------------------

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct FindJobArgs {
    /// Complete EMR job run ID. Never truncate or invent it.
    pub job_id: String,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum FindJobResult {
    Found(Box<JobReport>),
    Missing { error: String },
}

async fn resolve<S: JobDataSource>(source: &S, id: &str, lookup: JobLookup) -> AppResult<FoundJob> {
    use crate::mcp::job_id;
    if !job_id::is_likely_emr_job_run_id(id) {
        return Err(crate::error::AppError::validation(
            job_id::describe_invalid_job_id(id),
        ));
    }
    source.find_job(&job_id::normalize(id), lookup).await
}

pub async fn find_job<S: JobDataSource>(
    source: &S,
    args: &FindJobArgs,
) -> AppResult<FindJobResult> {
    let found = resolve(source, &args.job_id, JobLookup::Summary).await?;
    Ok(FindJobResult::Found(Box::new(JobReport::from(&found.job))))
}

// --- list_job_log_objects -------------------------------------------------

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ListJobLogObjectsArgs {
    /// Complete EMR job run ID.
    pub job_id: String,
    /// Pass nextOffset from the previous response for additional objects.
    #[serde(default)]
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct JobLogObject {
    pub log_id: String,
    pub stream: &'static str,
    /// "controller" | "driver" | "executor", or "sparkLog" when unclassified.
    pub log_type: String,
}

#[derive(Debug, Clone, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ListJobLogObjectsResult {
    pub job_id: String,
    pub objects: Vec<JobLogObject>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_offset: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

// Resolve opaque references against a fresh scoped listing on each read.
fn log_id(scope: &JobScope, bucket: &str, key: &str) -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hasher = DefaultHasher::new();
    (&scope.account_id, &scope.region, bucket, key).hash(&mut hasher);
    format!("log_{:016x}", hasher.finish())
}

pub async fn list_job_log_objects<S: JobDataSource>(
    source: &S,
    args: &ListJobLogObjectsArgs,
) -> AppResult<ListJobLogObjectsResult> {
    let found = resolve(source, &args.job_id, JobLookup::Logs).await?;
    let Some(s3) = found.job.log_destinations.s3 else {
        return Ok(ListJobLogObjectsResult {
            job_id: found.job.id,
            objects: Vec::new(),
            next_offset: None,
            note: Some(
                "This job has no S3 log archive. Use analyze_job_failure, which also reads CloudWatch."
                    .to_string(),
            ),
        });
    };

    // Keep the model response valid JSON even for thousands of executors.
    // Within each tier the data source already lists recent objects first.
    const PAGE_SIZE: usize = 256;
    let mut objects = source
        .list_s3_objects(&found.scope, &s3.bucket, &s3.prefix)
        .await?;
    objects.retain(|object| object.s3_key.starts_with(&s3.prefix));
    objects.sort_by_key(|object| match object.log_type.as_str() {
        "driver" => 0,
        "controller" => 1,
        "executor" => 2,
        _ => 3,
    });
    let start = args.offset.unwrap_or_default().min(objects.len());
    let end = (start + PAGE_SIZE).min(objects.len());
    Ok(ListJobLogObjectsResult {
        job_id: found.job.id,
        next_offset: (end < objects.len()).then_some(end),
        objects: objects
            .drain(start..end)
            .map(|object: LogObject| JobLogObject {
                log_id: log_id(&found.scope, &s3.bucket, &object.s3_key),
                stream: object.stream(),
                log_type: object.log_type,
            })
            .collect(),
        note: None,
    })
}

// --- get_job_log_text -----------------------------------------------------

/// Cap on lines returned in one read, so a multi-hundred-megabyte driver log
/// cannot blow up the model's context.
const DEFAULT_LOG_TAIL_LINES: usize = 500;
const MAX_LOG_TAIL_LINES: usize = 2000;

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GetJobLogTextArgs {
    /// Complete EMR job run ID (used to locate the account).
    pub job_id: String,
    /// Opaque ID from list_job_log_objects.
    pub log_id: String,
    /// Return the last literal match with surrounding focused lines.
    #[serde(default)]
    pub keyword: Option<String>,
    /// How many trailing lines to return (default 500, max 2000).
    #[serde(default)]
    pub tail_lines: Option<usize>,
    /// When true, keep routine INFO chatter instead of filtering it out.
    #[serde(default)]
    pub include_noise: Option<bool>,
}

#[derive(Debug, Clone, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GetJobLogTextResult {
    pub log_id: String,
    /// Sanitized log text — the trailing `tailLines` lines.
    pub text: String,
    pub returned_lines: usize,
    pub total_lines: usize,
    pub noise_filtered_lines: usize,
    pub truncated: bool,
    /// Populated when the object could not be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub async fn get_job_log_text<S: JobDataSource>(
    source: &S,
    args: &GetJobLogTextArgs,
) -> AppResult<GetJobLogTextResult> {
    let found = resolve(source, &args.job_id, JobLookup::Logs).await?;
    let s3 = found
        .job
        .log_destinations
        .s3
        .filter(|s| !s.prefix.is_empty())
        .ok_or_else(|| crate::error::AppError::validation("This job has no S3 log archive."))?;
    let object = source
        .list_s3_objects(&found.scope, &s3.bucket, &s3.prefix)
        .await?
        .into_iter()
        .find(|o| {
            o.s3_key.starts_with(&s3.prefix)
                && log_id(&found.scope, &s3.bucket, &o.s3_key) == args.log_id
        })
        .ok_or_else(|| {
            crate::error::AppError::validation("Unknown logId for this job. List its logs again.")
        })?;
    let raw = source
        .get_s3_object(&found.scope, &s3.bucket, &object.s3_key)
        .await?;

    let raw = super::analyze_job_failure::normalize_log(raw);
    let total_lines = raw.lines().count();
    let (text, noise_filtered_lines) = if args.include_noise.unwrap_or(false) {
        (raw, 0)
    } else {
        let filtered = crate::mcp::noise::filter(&raw);
        (filtered.text, filtered.hidden_count)
    };

    let lines: Vec<&str> = text
        .split('\n')
        .filter(|line| !line.trim().is_empty())
        .collect();
    let tail = args
        .tail_lines
        .unwrap_or(DEFAULT_LOG_TAIL_LINES)
        .min(MAX_LOG_TAIL_LINES);
    let (start, end) = if let Some(keyword) = args
        .keyword
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
    {
        match lines.iter().rposition(|line| line.contains(keyword)) {
            Some(i) => (i.saturating_sub(30), lines.len().min(i + 16)),
            None => (0, 0),
        }
    } else {
        (lines.len().saturating_sub(tail), lines.len())
    };
    let mut truncated =
        start > 0 || end < lines.len() || text.contains("[earlier log lines omitted]");
    let text = super::etl::clean_tail(
        &lines[start..end].join("\n"),
        &found.job.virtual_cluster_id,
        24_000,
        &mut truncated,
    );
    Ok(GetJobLogTextResult {
        log_id: args.log_id.clone(),
        returned_lines: text.lines().count(),
        text,
        total_lines,
        noise_filtered_lines,
        truncated,
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AwsAccount, AwsIdentity};
    use chrono::Utc;

    #[test]
    fn log_ids_cannot_be_reused_across_accounts_or_regions() {
        let mut scope = JobScope {
            account_id: "account-a".into(),
            region: "eu-central-1".into(),
        };
        let id = log_id(&scope, "bucket", "log");
        scope.account_id = "account-b".into();
        assert_ne!(id, log_id(&scope, "bucket", "log"));
        scope.account_id = "account-a".into();
        scope.region = "us-east-1".into();
        assert_ne!(id, log_id(&scope, "bucket", "log"));
    }

    fn account(name: &str, arn: Option<&str>) -> AwsAccount {
        AwsAccount {
            id: "acct-1".to_string(),
            name: name.to_string(),
            region: "us-east-1".to_string(),
            auth_method: crate::models::AwsAuthMethod::AccessKey,
            access_key_id_masked: "AKIA****WXYZ".to_string(),
            sso_start_url: None,
            sso_region: None,
            sso_account_id: None,
            sso_role_name: None,
            mfa_serial: None,
            role_arn: None,
            external_id: None,
            role_session_name: None,
            session_expires_at: None,
            identity: arn.map(|arn| AwsIdentity {
                account: "123456789012".to_string(),
                arn: arn.to_string(),
                user_id: "AIDAEXAMPLE".to_string(),
            }),
            is_active: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    /// The LLM-facing projection must never carry credential material, the AWS
    /// account number, or the full ARN — only a human-readable username.
    #[test]
    fn safe_account_exposes_only_a_username() {
        let safe = SafeAccount::from(account(
            "Prod",
            Some("arn:aws:iam::123456789012:user/data-eng"),
        ));

        assert_eq!(safe.username, "data-eng");
        let json = serde_json::to_string(&safe).expect("serializes");
        assert!(!json.contains("123456789012"), "no account number: {json}");
        assert!(!json.contains("arn:aws"), "no ARN: {json}");
        assert!(!json.contains("AKIA"), "no access key: {json}");
        assert!(!json.contains("accessKeyIdMasked"), "no key field: {json}");
    }

    #[test]
    fn safe_account_falls_back_to_the_display_name() {
        // No identity at all (credentials never validated).
        assert_eq!(
            SafeAccount::from(account("Staging", None)).username,
            "Staging"
        );
        // An ARN with no trailing segment.
        assert_eq!(
            SafeAccount::from(account("Staging", Some("arn:aws:iam::123456789012:root"))).username,
            "arn:aws:iam::123456789012:root",
        );
    }

    /// Assumed-role ARNs end in the session name, which is the most useful
    /// human-readable label available.
    #[test]
    fn safe_account_uses_the_session_name_for_assumed_roles() {
        let safe = SafeAccount::from(account(
            "Prod",
            Some("arn:aws:sts::123456789012:assumed-role/EMRAdmin/user"),
        ));
        assert_eq!(safe.username, "user");
    }
}
