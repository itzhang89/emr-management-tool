//! Remediation runbook CRUD for the AI Assistant Runbooks tab.

use crate::db::repository;
use crate::db::runbooks::{self, RemediationRunbook, RemediationRunbookInput};
use crate::error::{AppError, AppResult};
use chrono::Utc;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRemediationRunbookRequest {
    pub id: String,
    pub request: RemediationRunbookInput,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteRemediationRunbookRequest {
    pub id: String,
}

#[tauri::command]
pub async fn list_remediation_runbooks() -> AppResult<Vec<RemediationRunbook>> {
    let pool = repository::pool().await?;
    runbooks::list_runbooks(&pool).await
}

#[tauri::command]
pub async fn create_remediation_runbook(
    request: RemediationRunbookInput,
) -> AppResult<RemediationRunbook> {
    let pool = repository::pool().await?;
    let mut request = request;
    if request.match_rules.account_ids.is_none() && !request.all_accounts {
        let active = repository::active_aws_account(&pool)
            .await?
            .ok_or_else(|| AppError::validation("Select an AWS account."))?;
        request.match_rules.account_ids = Some(vec![active.id]);
    }
    validate(&request)?;
    let now = Utc::now();
    let runbook = RemediationRunbook {
        id: uuid::Uuid::new_v4().to_string(),
        name: request.name.trim().to_string(),
        enabled: request.enabled,
        approved: false,
        priority: request.priority,
        match_rules: request.match_rules,
        actions: request.actions,
        created_at: now,
        updated_at: now,
    };
    runbooks::insert_runbook(&pool, &runbook).await?;
    Ok(runbook)
}

#[tauri::command]
pub async fn update_remediation_runbook(
    request: UpdateRemediationRunbookRequest,
) -> AppResult<RemediationRunbook> {
    let pool = repository::pool().await?;
    let existing = runbooks::get_runbook(&pool, &request.id)
        .await?
        .ok_or_else(|| AppError::validation("Runbook was not found."))?;
    let input = request.request;
    validate(&input)?;
    let keeps_scope = existing.match_rules == input.match_rules;
    let reruns = |actions: &[runbooks::RunbookAction]| {
        actions
            .iter()
            .any(|a| matches!(a, runbooks::RunbookAction::RerunEmrJob))
    };
    if existing.match_rules.account_ids.is_some()
        && input.match_rules.account_ids.is_none()
        && !input.all_accounts
    {
        return Err(AppError::validation(
            "Confirm the scope before enabling all accounts.",
        ));
    }
    // Approve only an already saved set of conditions and actions.
    let approved =
        input.approved && keeps_scope && reruns(&existing.actions) && reruns(&input.actions);
    let runbook = RemediationRunbook {
        id: request.id,
        name: input.name.trim().to_string(),
        enabled: input.enabled,
        approved,
        priority: input.priority,
        match_rules: input.match_rules,
        actions: input.actions,
        created_at: existing.created_at,
        updated_at: Utc::now(),
    };
    runbooks::update_runbook(&pool, &runbook).await?;
    Ok(runbook)
}

#[tauri::command]
pub async fn delete_remediation_runbook(request: DeleteRemediationRunbookRequest) -> AppResult<()> {
    let pool = repository::pool().await?;
    runbooks::delete_runbook(&pool, &request.id).await
}

fn validate(input: &RemediationRunbookInput) -> AppResult<()> {
    if input.name.trim().is_empty() || input.actions.is_empty() {
        return Err(AppError::validation("A rule needs a name and an action."));
    }
    runbooks::validate_match(&input.match_rules)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestRule {
    match_rules: runbooks::RunbookMatch,
    context: runbooks::MatchRunbooksContext,
    account_id: Option<String>,
}

#[tauri::command]
pub fn test_remediation_rule(request: TestRule) -> AppResult<[Option<bool>; 5]> {
    runbooks::validate_match(&request.match_rules)?;
    Ok(runbooks::checks(
        &request.match_rules,
        request.account_id.as_deref(),
        &request.context,
    ))
}
