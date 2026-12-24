use crate::db::app_data_dir;
use crate::error::{AppError, AppResult};
use crate::models::{
    AccountTemplateVariable, AccountTemplateVariables, AccountVariableImport, ApplicationTemplate,
    AwsAccount, DashboardJobRun, JobConfigTemplate, JobConfigTemplateScope, JobHistoryFilter,
    JobLogConfiguration, JobRunSummary, ResourceTemplate,
};
use chrono::{Duration, Utc};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Executor, Row, Sqlite, SqlitePool};
use std::collections::{BTreeMap, HashSet};
use std::fs;

pub const JOB_HISTORY_RETENTION_DAYS: i64 = 30;
pub const SUBMISSION_HISTORY_LIMIT: i64 = 20;
/// Audit rows older than this many days are pruned on every insert.
pub const MCP_AUDIT_RETENTION_DAYS: i64 = 30;
/// The audit table is additionally capped at this many most-recent rows.
pub const MCP_AUDIT_RETENTION_LIMIT: i64 = 10_000;

fn job_history_cutoff() -> String {
    (Utc::now() - Duration::days(JOB_HISTORY_RETENTION_DAYS)).to_rfc3339()
}

pub async fn pool() -> AppResult<SqlitePool> {
    let dir = app_data_dir()?;
    fs::create_dir_all(&dir).map_err(|error| {
        if crate::distribution::is_portable() {
            AppError::storage(format!(
                "Unable to create portable data directory at {}. Move the app to a writable folder. ({error})",
                dir.display()
            ))
        } else {
            AppError::storage(error.to_string())
        }
    })?;
    let options = SqliteConnectOptions::new()
        .filename(dir.join("emr-management-tool.sqlite"))
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    migrate(&pool).await?;

    Ok(pool)
}

pub async fn list_application_templates(pool: &SqlitePool) -> AppResult<Vec<ApplicationTemplate>> {
    let rows = sqlx::query("select payload from application_templates order by name")
        .fetch_all(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn upsert_application_template(
    pool: &SqlitePool,
    template: &ApplicationTemplate,
) -> AppResult<()> {
    let payload =
        serde_json::to_string(template).map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "insert into application_templates (id, name, payload) values (?1, ?2, ?3)
         on conflict(id) do update set name = excluded.name, payload = excluded.payload",
    )
    .bind(&template.id)
    .bind(&template.name)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn list_resource_templates(pool: &SqlitePool) -> AppResult<Vec<ResourceTemplate>> {
    let rows = sqlx::query("select payload from resource_templates order by name")
        .fetch_all(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn upsert_resource_template(
    pool: &SqlitePool,
    template: &ResourceTemplate,
) -> AppResult<()> {
    let payload =
        serde_json::to_string(template).map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "insert into resource_templates (id, name, payload) values (?1, ?2, ?3)
         on conflict(id) do update set name = excluded.name, payload = excluded.payload",
    )
    .bind(&template.id)
    .bind(&template.name)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn list_job_config_templates(
    pool: &SqlitePool,
    account_id: &str,
) -> AppResult<Vec<JobConfigTemplate>> {
    let rows = sqlx::query(
        "select account_id, scope, id, payload from job_config_templates
         where scope = 'shared' or (scope = 'private' and account_id = ?1)
         order by name, id",
    )
    .bind(account_id)
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| {
            let mut template: JobConfigTemplate = from_payload(row.get::<String, _>("payload"))?;
            let shared = row.get::<String, _>("scope") == "shared";
            template.id = row.get("id");
            template.scope = if shared {
                JobConfigTemplateScope::Shared
            } else {
                JobConfigTemplateScope::Private
            };
            template.account_id = (!shared).then(|| row.get("account_id"));
            Ok(template)
        })
        .collect()
}

pub async fn migrate_job_config_templates_to_account(
    pool: &SqlitePool,
    account_id: &str,
) -> AppResult<()> {
    // Older versions left unassigned templates for the first active account.
    sqlx::query(
        "update job_config_templates as legacy
         set account_id = ?1, scope = 'private',
             id = case when exists (
                 select 1 from job_config_templates as existing
                 where existing.id = legacy.id
                   and (existing.scope = 'shared' or (existing.scope = 'private' and existing.account_id = ?1))
             ) then lower(hex(randomblob(16))) else legacy.id end
         where legacy.scope = 'unassigned'
           and exists (select 1 from aws_accounts where id = ?1 and is_active = 1)",
    )
    .bind(account_id)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn seed_job_config_template(
    pool: &SqlitePool,
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<()> {
    let payload = job_config_template_payload(account_id, template)?;
    // Upgrade only the exact original example. Keep user changes and metadata intact.
    let legacy_example = template
        .payload_template
        .replace("${AWS_ACCOUNT_ID}", "123456789012");
    sqlx::query(
        "insert into job_config_templates (scope, account_id, id, name, payload)
         values ('private', ?1, ?2, ?3, ?4)
         on conflict(scope, account_id, id) do update
         set payload = json_set(job_config_templates.payload, '$.payloadTemplate', ?6)
         where excluded.id = 'daily-etl' and job_config_templates.name = 'example'
           and json_extract(job_config_templates.payload, '$.builtIn') = 1
           and json_extract(job_config_templates.payload, '$.payloadTemplate') = ?5
           and ?5 <> ?6",
    )
    .bind(account_id)
    .bind(&template.id)
    .bind(&template.name)
    .bind(payload)
    .bind(legacy_example)
    .bind(&template.payload_template)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn create_job_config_template(
    pool: &SqlitePool,
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<()> {
    insert_job_config_template(pool, account_id, template).await
}

pub enum TemplateWrite {
    Create,
    Import,
    Update,
}

pub async fn save_imported_template(
    pool: &SqlitePool,
    account_id: &str,
    mut template: JobConfigTemplate,
    operation: TemplateWrite,
    variable_import: Option<AccountVariableImport>,
) -> AppResult<()> {
    let mut tx = pool
        .begin_with("begin immediate")
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    if matches!(operation, TemplateWrite::Import) {
        template.scope = JobConfigTemplateScope::Private;
        resolve_import_name(&mut tx, account_id, &mut template).await?;
    }
    match operation {
        TemplateWrite::Update => write_job_config_template(&mut *tx, account_id, &template).await?,
        _ => insert_job_config_template(&mut *tx, account_id, &template).await?,
    }
    if let Some(import) = variable_import {
        let mut current = list_account_template_variables(&mut *tx, account_id).await?;
        for (name, value) in import.variables {
            // Another edit may have landed while the confirmation dialog was open.
            if current.get(&name) == Some(&value) {
                continue;
            }
            if current.get(&name) != import.expected.get(&name) {
                return Err(AppError::validation(format!(
                    "Account variable {name} changed. Please import again."
                )));
            }
            current.insert(name, value);
        }
        save_account_template_variables(&mut *tx, account_id, &current).await?;
    }
    tx.commit()
        .await
        .map_err(|error| AppError::storage(error.to_string()))
}

async fn resolve_import_name(
    connection: &mut sqlx::SqliteConnection,
    account_id: &str,
    template: &mut JobConfigTemplate,
) -> AppResult<()> {
    let names: HashSet<String> = sqlx::query_scalar(
        "select name from job_config_templates
         where scope = 'shared' or (scope = 'private' and account_id = ?1)",
    )
    .bind(account_id)
    .fetch_all(connection)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?
    .into_iter()
    .collect();
    if names.contains(&template.name) {
        let base = format!("{}_Imported", template.name);
        template.name = base.clone();
        let mut index = 2;
        while names.contains(&template.name) {
            template.name = format!("{base}_{index}");
            index += 1;
        }
    }
    Ok(())
}

async fn insert_job_config_template<'e>(
    executor: impl Executor<'e, Database = Sqlite>,
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<()> {
    let (scope, owner) = template_storage_scope(account_id, template.scope);
    let payload = job_config_template_payload(account_id, template)?;
    let result = sqlx::query(
        "insert into job_config_templates (scope, account_id, id, name, payload)
         select ?1, ?2, ?3, ?4, ?5
         where not exists (
             select 1 from job_config_templates where id = ?3
               and (?1 = 'shared' or scope = 'shared' or (scope = 'private' and account_id = ?2))
         )",
    )
    .bind(scope)
    .bind(owner)
    .bind(&template.id)
    .bind(&template.name)
    .bind(payload)
    .execute(executor)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(AppError::validation(
            "A template with this ID already exists.",
        ));
    }
    Ok(())
}

pub async fn update_job_config_template(
    pool: &SqlitePool,
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<()> {
    write_job_config_template(pool, account_id, template).await
}

pub async fn set_job_config_template_scope(
    pool: &SqlitePool,
    account_id: &str,
    id: &str,
    scope: JobConfigTemplateScope,
) -> AppResult<()> {
    let mut tx = pool
        .begin_with("begin immediate")
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    let payload = sqlx::query_scalar(
        "select payload from job_config_templates where id = ?1
         and (scope = 'shared' or (scope = 'private' and account_id = ?2))",
    )
    .bind(id)
    .bind(account_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?
    .ok_or_else(|| AppError::validation("Template was not found."))?;
    let mut template: JobConfigTemplate = from_payload(payload)?;
    template.id = id.to_string();
    template.scope = scope;
    template.updated_at = Utc::now();
    write_job_config_template(&mut *tx, account_id, &template).await?;
    tx.commit()
        .await
        .map_err(|error| AppError::storage(error.to_string()))
}

async fn write_job_config_template<'e>(
    executor: impl Executor<'e, Database = Sqlite>,
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<()> {
    let (scope, owner) = template_storage_scope(account_id, template.scope);
    let payload = job_config_template_payload(account_id, template)?;
    let result = sqlx::query(
        "update job_config_templates as current
         set scope = ?1, account_id = ?2, name = ?3,
             payload = json_set(
                 ?4, '$.builtIn', json(case when json_extract(current.payload, '$.builtIn') then 'true' else 'false' end),
                     '$.createdAt', json_extract(current.payload, '$.createdAt')
             )
         where current.id = ?5
           and (current.scope = 'shared' or (current.scope = 'private' and current.account_id = ?6))
           and (?1 = 'private' or (
               coalesce(json_extract(current.payload, '$.builtIn'), 0) = 0
               and not exists (
                   select 1 from job_config_templates as other
                   where other.id = current.id
                     and (other.scope <> current.scope or other.account_id <> current.account_id)
               )
           ))",
    )
    .bind(scope)
    .bind(owner)
    .bind(&template.name)
    .bind(payload)
    .bind(&template.id)
    .bind(account_id)
    .execute(executor)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(AppError::validation(
            "The template is unavailable, or its ID cannot be shared. Refresh or duplicate the template and try again.",
        ));
    }
    Ok(())
}

pub async fn delete_job_config_template(
    pool: &SqlitePool,
    account_id: &str,
    id: &str,
) -> AppResult<()> {
    let result = sqlx::query(
        "delete from job_config_templates where id = ?1
         and (scope = 'shared' or (scope = 'private' and account_id = ?2))
         and coalesce(json_extract(payload, '$.builtIn'), 0) = 0",
    )
    .bind(id)
    .bind(account_id)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(AppError::validation(
            "The template is unavailable or is a built-in template.",
        ));
    }
    Ok(())
}

fn template_storage_scope(account_id: &str, scope: JobConfigTemplateScope) -> (&'static str, &str) {
    match scope {
        JobConfigTemplateScope::Private => ("private", account_id),
        JobConfigTemplateScope::Shared => ("shared", ""),
    }
}

fn job_config_template_payload(
    account_id: &str,
    template: &JobConfigTemplate,
) -> AppResult<String> {
    let mut stored = template.clone();
    stored.account_id =
        (template.scope == JobConfigTemplateScope::Private).then(|| account_id.to_string());
    serde_json::to_string(&stored).map_err(|error| AppError::storage(error.to_string()))
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum StoredAccountTemplateVariable {
    Current(AccountTemplateVariable),
    Legacy(String),
}

pub async fn list_account_template_variables<'e>(
    pool: impl Executor<'e, Database = Sqlite>,
    account_id: &str,
) -> AppResult<AccountTemplateVariables> {
    let payload: Option<String> =
        sqlx::query_scalar("select payload from account_template_variables where account_id = ?1")
            .bind(account_id)
            .fetch_optional(pool)
            .await
            .map_err(|error| AppError::storage(error.to_string()))?;
    let Some(payload) = payload else {
        return Ok(AccountTemplateVariables::new());
    };
    let variables = from_payload::<BTreeMap<String, StoredAccountTemplateVariable>>(payload)?;
    Ok(variables
        .into_iter()
        .map(|(name, stored)| {
            let variable = match stored {
                StoredAccountTemplateVariable::Current(variable) => variable,
                StoredAccountTemplateVariable::Legacy(value) => AccountTemplateVariable {
                    value,
                    description: None,
                },
            };
            (name, variable)
        })
        .collect())
}

pub async fn save_account_template_variables<'e>(
    pool: impl Executor<'e, Database = Sqlite>,
    account_id: &str,
    variables: &AccountTemplateVariables,
) -> AppResult<()> {
    let payload =
        serde_json::to_string(variables).map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "insert into account_template_variables (account_id, payload) values (?1, ?2)
         on conflict(account_id) do update set payload = excluded.payload",
    )
    .bind(account_id)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn delete_template(pool: &SqlitePool, table: &str, id: &str) -> AppResult<()> {
    if table == "resource" {
        let templates = list_resource_templates(pool).await?;
        if templates
            .iter()
            .any(|template| template.id == id && template.built_in)
        {
            return Err(AppError::validation(
                "Built-in resource templates cannot be deleted.",
            ));
        }
    }

    let query = match table {
        "application" => "delete from application_templates where id = ?1",
        "resource" => "delete from resource_templates where id = ?1",
        _ => return Err(AppError::validation("Unsupported template type.")),
    };
    let result = sqlx::query(query)
        .bind(id)
        .execute(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(AppError::validation("Template was not found."));
    }
    Ok(())
}

pub async fn list_job_history(
    pool: &SqlitePool,
    account_id: Option<&str>,
    region: Option<&str>,
    virtual_cluster_id: Option<&str>,
    keyword: Option<&str>,
    filter: Option<&JobHistoryFilter>,
) -> AppResult<Vec<JobRunSummary>> {
    let cutoff = job_history_cutoff();
    let keyword = keyword.map(str::trim).filter(|value| !value.is_empty());
    let keyword_pattern = keyword.map(|value| format!("%{}%", value.to_lowercase()));
    let relative_cutoff = filter
        .and_then(|filter| filter.created_within_hours)
        .map(|hours| (Utc::now() - Duration::hours(hours.clamp(1, 720))).to_rfc3339());
    let created_after = filter
        .and_then(|filter| filter.created_after.as_deref())
        .or(relative_cutoff.as_deref());
    let created_before = filter.and_then(|filter| filter.created_before.as_deref());
    let states = filter
        .and_then(|filter| filter.states.as_deref())
        .filter(|states| !states.is_empty())
        .map(|states| serde_json::json!(states).to_string());
    let exact_id = filter.and_then(|filter| filter.exact_id.as_deref());
    let rows = sqlx::query(
        "with exact_job as (
             select 1 from job_history
             where id = ?9
               and (?1 is null or account_id = ?1)
               and (?2 is null or virtual_cluster_id = ?2)
               and (?5 is null or region = ?5)
         )
         select payload from job_history
         where (?1 is null or account_id = ?1)
           and (?2 is null or virtual_cluster_id = ?2)
           and (?5 is null or region = ?5)
           and (
             (exists(select 1 from exact_job) and id = ?9)
             or (not exists(select 1 from exact_job)
               and (unixepoch(created_at) >= unixepoch(?3)
                 or unixepoch(json_extract(payload, '$.finishedAt')) >= unixepoch(?3)
                 or json_extract(payload, '$.state') in ('PENDING', 'SUBMITTED', 'RUNNING', 'CANCEL_PENDING'))
               and (?6 is null or json_extract(payload, '$.state') in (select value from json_each(?6)))
               and (?7 is null or julianday(created_at) >= julianday(?7))
               and (?8 is null or julianday(created_at) <= julianday(?8))
               and (?4 is null
                 or lower(id) like ?4
                 or lower(json_extract(payload, '$.name')) like ?4
                 or (?10 and lower(json_extract(payload, '$.state')) like ?4)))
           )
         order by julianday(created_at) desc",
    )
    .bind(account_id)
    .bind(virtual_cluster_id)
    .bind(cutoff)
    .bind(keyword_pattern)
    .bind(region)
    .bind(states)
    .bind(created_after)
    .bind(created_before)
    .bind(exact_id)
    .bind(filter.is_none())
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn list_active_job_runs(
    pool: &SqlitePool,
    account_id: &str,
    region: &str,
    virtual_cluster_id: &str,
) -> AppResult<Vec<JobRunSummary>> {
    let rows = sqlx::query(
        "select payload from job_history
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3
           and json_extract(payload, '$.state') in ('PENDING', 'SUBMITTED', 'RUNNING', 'CANCEL_PENDING')
         order by julianday(created_at) desc",
    )
    .bind(account_id)
    .bind(region)
    .bind(virtual_cluster_id)
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn list_dashboard_job_runs(
    pool: &SqlitePool,
    account_id: &str,
    region: &str,
    virtual_cluster_id: &str,
    created_after: &str,
) -> AppResult<Vec<DashboardJobRun>> {
    sqlx::query_as(
        "select id, coalesce(json_extract(payload, '$.name'), '') as name,
                json_extract(payload, '$.state') as state, created_at
         from job_history
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3
           and json_extract(payload, '$.state') in
               ('COMPLETED', 'FAILED', 'PENDING', 'SUBMITTED', 'CANCEL_PENDING', 'CANCELLED')
           and julianday(created_at) >= julianday(?4)
         union all
         select id, coalesce(json_extract(payload, '$.name'), '') as name, 'RUNNING' as state, created_at
         from job_history
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3
           and json_extract(payload, '$.state') = 'RUNNING'
         order by created_at desc, id",
    )
    .bind(account_id)
    .bind(region)
    .bind(virtual_cluster_id)
    .bind(created_after)
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))
}

pub async fn job_run_coverage(
    pool: &SqlitePool,
    account_id: &str,
    region: &str,
    virtual_cluster_id: &str,
) -> AppResult<Vec<(i64, i64)>> {
    sqlx::query_as(
        "select start_at, end_at from job_run_coverage
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3
         order by end_at desc",
    )
    .bind(account_id)
    .bind(region)
    .bind(virtual_cluster_id)
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))
}

pub async fn record_job_run_coverage(
    pool: &SqlitePool,
    account_id: &str,
    region: &str,
    virtual_cluster_id: &str,
    start: i64,
    end: i64,
) -> AppResult<()> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    let merged = sqlx::query_as::<_, (i64, i64)>(
        "delete from job_run_coverage
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3
           and start_at <= ?5 and end_at >= ?4
         returning start_at, end_at",
    )
    .bind(account_id)
    .bind(region)
    .bind(virtual_cluster_id)
    .bind(start)
    .bind(end)
    .fetch_all(&mut *tx)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    let (start, end) = merged
        .into_iter()
        .fold((start, end), |(start, end), (left, right)| {
            (start.min(left), end.max(right))
        });
    sqlx::query(
        "insert into job_run_coverage (account_id, region, virtual_cluster_id, start_at, end_at)
         values (?1, ?2, ?3, ?4, ?5)",
    )
    .bind(account_id)
    .bind(region)
    .bind(virtual_cluster_id)
    .bind(start)
    .bind(end)
    .execute(&mut *tx)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    tx.commit()
        .await
        .map_err(|error| AppError::storage(error.to_string()))
}

pub async fn list_submission_history(
    pool: &SqlitePool,
    account_id: &str,
    region: &str,
    virtual_cluster_id: Option<&str>,
    limit: i64,
) -> AppResult<Vec<JobRunSummary>> {
    let cutoff = job_history_cutoff();
    let rows = sqlx::query(
        "select payload from job_history
         where account_id = ?1 and region = ?5
           and (?2 is null or virtual_cluster_id = ?2)
           and unixepoch(created_at) >= unixepoch(?3)
           and json_extract(payload, '$.sourceRequest') is not null
         order by julianday(created_at) desc
         limit ?4",
    )
    .bind(account_id)
    .bind(virtual_cluster_id)
    .bind(cutoff)
    .bind(limit)
    .bind(region)
    .fetch_all(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn scoped_job_history(
    pool: &SqlitePool,
    id: &str,
    account: &str,
    region: &str,
    cluster: Option<&str>,
) -> AppResult<Option<JobRunSummary>> {
    let row = sqlx::query(
        "select payload from job_history where id=?1 and account_id=?2 and region=?3
        and (?4 is null or virtual_cluster_id=?4) order by created_at desc limit 1",
    )
    .bind(id)
    .bind(account)
    .bind(region)
    .bind(cluster)
    .fetch_optional(pool)
    .await
    .map_err(|e| AppError::storage(e.to_string()))?;
    row.map(|row| from_payload(row.get::<String, _>("payload")))
        .transpose()
}

pub async fn get_job_history(pool: &SqlitePool, id: &str) -> AppResult<Option<JobRunSummary>> {
    let row = sqlx::query("select payload from job_history where id = ?1
        order by exists(select 1 from aws_accounts a where a.is_active=1 and a.id=job_history.account_id and a.region=job_history.region) desc, created_at desc limit 1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    row.map(|row| from_payload(row.get::<String, _>("payload")))
        .transpose()
}

pub async fn get_job_log_configuration(
    pool: &SqlitePool,
    account: &AwsAccount,
    virtual_cluster_id: &str,
    job_id: &str,
) -> AppResult<Option<JobLogConfiguration>> {
    let payload = sqlx::query_scalar::<_, String>(
        "select payload from job_log_configurations
         where account_id = ?1 and region = ?2 and virtual_cluster_id = ?3 and job_id = ?4",
    )
    .bind(&account.id)
    .bind(&account.region)
    .bind(virtual_cluster_id)
    .bind(job_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    payload.map(from_payload).transpose()
}

pub async fn upsert_job_log_configuration(
    pool: &SqlitePool,
    account: &AwsAccount,
    virtual_cluster_id: &str,
    job_id: &str,
    configuration: &JobLogConfiguration,
) -> AppResult<()> {
    let payload = serde_json::to_string(configuration)
        .map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "insert into job_log_configurations (account_id, region, virtual_cluster_id, job_id, payload)
         values (?1, ?2, ?3, ?4, ?5)
         on conflict(account_id, region, virtual_cluster_id, job_id)
         do update set payload = excluded.payload",
    )
    .bind(&account.id)
    .bind(&account.region)
    .bind(virtual_cluster_id)
    .bind(job_id)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

/// Write one MCP tool invocation to the audit table, then prune entries older
/// than the retention window. Both transports record through the shared
/// [`crate::mcp::audit`] helper — the Streamable HTTP server after each external
/// call, the Chat loop after each in-process call (which also supplies the
/// driving provider/model). The Audit Log tab reads from the same table.
pub async fn insert_mcp_audit_entry(
    pool: &SqlitePool,
    entry: &crate::models::McpAuditEntry,
) -> AppResult<()> {
    let args_json =
        serde_json::to_string(&entry.args).map_err(|e| AppError::storage(e.to_string()))?;
    let result_json =
        serde_json::to_string(&entry.result).map_err(|e| AppError::storage(e.to_string()))?;
    sqlx::query(
        "insert into mcp_audit (id, timestamp, status, tool, client, duration_ms, args_json, result_json, error, provider_id, model_id, account_id)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         on conflict(id) do nothing",
    )
    .bind(&entry.id)
    .bind(&entry.timestamp)
    .bind(&entry.status)
    .bind(&entry.tool)
    .bind(&entry.client)
    .bind(entry.duration_ms)
    .bind(args_json)
    .bind(result_json)
    .bind(&entry.error)
    .bind(&entry.provider_id)
    .bind(&entry.model_id)
    .bind(&entry.account_id)
    .execute(pool)
    .await
    .map_err(|e| AppError::storage(e.to_string()))?;

    prune_mcp_audit(pool).await
}

/// Cap the audit table at both bounds: drop rows older than the retention
/// window, and drop anything beyond the most recent [`MCP_AUDIT_RETENTION_LIMIT`]
/// rows. Time keeps old-but-recent chatter from piling up forever; the count cap
/// keeps a burst (say, a busy Chat session) from ballooning the table between
/// day boundaries.
async fn prune_mcp_audit(pool: &SqlitePool) -> AppResult<()> {
    let cutoff = (Utc::now() - Duration::days(MCP_AUDIT_RETENTION_DAYS)).to_rfc3339();
    sqlx::query("delete from mcp_audit where timestamp < ?1")
        .bind(cutoff)
        .execute(pool)
        .await
        .map_err(|e| AppError::storage(e.to_string()))?;

    // timestamp desc is not unique (tools can finish in the same millisecond),
    // so id breaks ties for a deterministic keep-set.
    sqlx::query(
        "delete from mcp_audit
         where id not in (
             select id from mcp_audit order by timestamp desc, id desc limit ?1
         )",
    )
    .bind(MCP_AUDIT_RETENTION_LIMIT)
    .execute(pool)
    .await
    .map_err(|e| AppError::storage(e.to_string()))?;

    Ok(())
}

pub async fn prune_job_history(pool: &SqlitePool, account_id: Option<&str>) -> AppResult<()> {
    sqlx::query(
        "delete from job_history
         where (?1 is null or account_id = ?1)
           and unixepoch(created_at) < unixepoch(?2)
           and coalesce(unixepoch(json_extract(payload, '$.finishedAt')), 0) < unixepoch(?2)
           and json_extract(payload, '$.state') in ('COMPLETED', 'FAILED', 'CANCELLED')",
    )
    .bind(account_id)
    .bind(job_history_cutoff())
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "delete from job_run_coverage
         where (?1 is null or account_id = ?1) and end_at <= unixepoch(?2)",
    )
    .bind(account_id)
    .bind(job_history_cutoff())
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn upsert_job_history(pool: &SqlitePool, job: &JobRunSummary) -> AppResult<bool> {
    let payload =
        serde_json::to_string(job).map_err(|error| AppError::storage(error.to_string()))?;
    let result = sqlx::query(
        "insert into job_history (id, account_id, region, virtual_cluster_id, created_at, payload)
         values (?1, ?2, ?3, ?4, ?5, ?6)
         on conflict(account_id, region, virtual_cluster_id, id) do update set
           account_id = excluded.account_id,
           region = excluded.region,
           virtual_cluster_id = excluded.virtual_cluster_id,
           created_at = excluded.created_at,
           payload = case
             when json_extract(excluded.payload, '$.sourceRequest') is null
               and json_extract(job_history.payload, '$.sourceRequest') is not null
             then json_set(excluded.payload, '$.sourceRequest', json_extract(job_history.payload, '$.sourceRequest'))
             else excluded.payload
           end
         where coalesce(json_extract(job_history.payload, '$.state'), '') not in ('COMPLETED', 'FAILED', 'CANCELLED')
           and (job_history.payload <> excluded.payload
             or job_history.account_id is not excluded.account_id
             or job_history.region is not excluded.region
             or job_history.virtual_cluster_id is not excluded.virtual_cluster_id
             or job_history.created_at <> excluded.created_at)
           and (json_extract(job_history.payload, '$.state') is not 'CANCEL_PENDING'
             or json_extract(excluded.payload, '$.state') in ('CANCEL_PENDING', 'COMPLETED', 'FAILED', 'CANCELLED'))
           and not (json_extract(excluded.payload, '$.state') is 'SUBMITTED'
             and json_extract(excluded.payload, '$.sourceRequest') is not null
             and json_extract(excluded.payload, '$.describeDetails') is null)",
    )
    .bind(&job.id)
    .bind(&job.account_id)
    .bind(&job.region)
    .bind(&job.virtual_cluster_id)
    .bind(&job.created_at)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if result.rows_affected() > 0 {
        return Ok(true);
    }
    // StartJobRun may return after a concurrent list has already saved the AWS state.
    // Attach the local submission settings without replacing the saved AWS data.
    let Some(source_request) = &job.source_request else {
        return Ok(false);
    };
    let source = serde_json::to_string(source_request)
        .map_err(|error| AppError::storage(error.to_string()))?;
    let result = sqlx::query(
        "update job_history set payload = json_set(payload, '$.sourceRequest', json(?5))
         where id = ?1 and account_id is ?2 and region is ?3 and virtual_cluster_id is ?4
           and json_extract(payload, '$.sourceRequest') is null",
    )
    .bind(&job.id)
    .bind(&job.account_id)
    .bind(&job.region)
    .bind(&job.virtual_cluster_id)
    .bind(source)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(result.rows_affected() > 0)
}

pub async fn list_aws_accounts(pool: &SqlitePool) -> AppResult<Vec<AwsAccount>> {
    let rows = sqlx::query("select payload from aws_accounts order by name")
        .fetch_all(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    rows.into_iter()
        .map(|row| from_payload(row.get::<String, _>("payload")))
        .collect()
}

pub async fn get_aws_account(pool: &SqlitePool, id: &str) -> AppResult<Option<AwsAccount>> {
    let row = sqlx::query("select payload from aws_accounts where id = ?1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;

    row.map(|row| from_payload(row.get::<String, _>("payload")))
        .transpose()
}

pub async fn upsert_aws_account(pool: &SqlitePool, account: &AwsAccount) -> AppResult<()> {
    let payload =
        serde_json::to_string(account).map_err(|error| AppError::storage(error.to_string()))?;
    sqlx::query(
        "insert into aws_accounts (id, name, region, is_active, payload) values (?1, ?2, ?3, ?4, ?5)
         on conflict(id) do update set name = excluded.name, region = excluded.region, is_active = excluded.is_active, payload = excluded.payload",
    )
    .bind(&account.id)
    .bind(&account.name)
    .bind(&account.region)
    .bind(account.is_active)
    .bind(payload)
    .execute(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

// Authentication may finish after a switch. Write only the session fields and
// never reinsert a deleted profile or restore its old active flag.
pub async fn save_account_session(pool: &SqlitePool, account: &mut AwsAccount) -> AppResult<()> {
    let storage = |e: sqlx::Error| AppError::storage(e.to_string());
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
    let current = sqlx::query_scalar::<_, String>("select payload from aws_accounts where id=?")
        .bind(&account.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(storage)?
        .ok_or_else(|| AppError::validation("Account removed during authentication."))?;
    let mut saved: AwsAccount = from_payload(current)?;
    if saved.region != account.region
        || saved.auth_method != account.auth_method
        || saved.updated_at > account.updated_at
    {
        return Err(AppError::validation(
            "Account changed during authentication.",
        ));
    }
    saved.session_expires_at = account.session_expires_at;
    saved.identity = account.identity.clone();
    saved.updated_at = account.updated_at;
    let payload = serde_json::to_string(&saved).map_err(|e| AppError::storage(e.to_string()))?;
    sqlx::query("update aws_accounts set payload=? where id=?")
        .bind(payload)
        .bind(&saved.id)
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
    if saved.session_expires_at.is_none() {
        sqlx::query("insert or ignore into history_auth_paused(account_id) values (?)")
            .bind(&saved.id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
    } else if saved.is_active {
        sqlx::query("delete from history_auth_paused where account_id=?")
            .bind(&saved.id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
    }
    tx.commit().await.map_err(storage)?;
    *account = saved;
    Ok(())
}

pub async fn delete_aws_account(pool: &SqlitePool, id: &str) -> AppResult<()> {
    sqlx::query("delete from aws_accounts where id = ?1")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

pub async fn set_active_aws_account(pool: &SqlitePool, id: &str) -> AppResult<()> {
    // Keep the indexed flag and JSON in one atomic statement. Concurrent switches
    // must never expose two active accounts or overwrite a newer session payload.
    let storage = |e: sqlx::Error| AppError::storage(e.to_string());
    let mut tx = pool.begin().await.map_err(storage)?;
    let result = sqlx::query(
        "update aws_accounts set is_active = (id = ?1),
         payload = json_set(payload, '$.isActive', json(case when id = ?1 then 'true' else 'false' end))
         where (is_active = 1 or id = ?1) and exists(select 1 from aws_accounts where id = ?1)",
    )
    .bind(id)
    .execute(&mut *tx)
    .await
    .map_err(|e| AppError::storage(e.to_string()))?;

    if result.rows_affected() > 0 {
        // Crash-safe resume intent. Startup still checks local credentials before admission.
        sqlx::query("delete from history_auth_paused where account_id=?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        tx.commit().await.map_err(storage)
    } else {
        Err(AppError::validation(format!(
            "AWS account {id} was not found."
        )))
    }
}

pub async fn active_aws_account(pool: &SqlitePool) -> AppResult<Option<AwsAccount>> {
    Ok(list_aws_accounts(pool)
        .await?
        .into_iter()
        .find(|account| account.is_active))
}

// Serialize the one-time legacy table rebuild across concurrent pool initializations.
async fn migrate_history(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    const CREATE: &str = "create table if not exists job_history (id text not null, account_id text, region text, virtual_cluster_id text, created_at text not null, payload text not null, primary key(account_id,region,virtual_cluster_id,id))";
    sqlx::query(CREATE).execute(pool).await?;
    let legacy = "select count(*) from pragma_table_info('job_history') where name='id' and pk=1";
    if sqlx::query_scalar::<_, i64>(legacy).fetch_one(pool).await? != 0 {
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
        if sqlx::query_scalar::<_, i64>(legacy)
            .fetch_one(&mut *tx)
            .await?
            != 0
        {
            sqlx::query("alter table job_history rename to legacy_job_history")
                .execute(&mut *tx)
                .await?;
            sqlx::query(CREATE).execute(&mut *tx).await?;
            sqlx::query("insert into job_history (id,account_id,region,virtual_cluster_id,created_at,payload) select id,account_id,region,virtual_cluster_id,created_at,payload from legacy_job_history").execute(&mut *tx).await?;
            sqlx::query("drop table legacy_job_history")
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
    }
    Ok(())
}

pub(crate) async fn migrate(pool: &SqlitePool) -> AppResult<()> {
    migrate_history(pool)
        .await
        .map_err(|e| AppError::storage(e.to_string()))?;
    for statement in [
        "create table if not exists application_templates (id text primary key, name text not null, payload text not null)",
        "create table if not exists resource_templates (id text primary key, name text not null, payload text not null)",
        "create table if not exists history_auth_paused (account_id text primary key references aws_accounts(id) on delete cascade)",
        "create index if not exists job_history_by_id on job_history(id)",
        "create index if not exists job_history_scope_state_created_at
         on job_history (account_id, region, virtual_cluster_id, json_extract(payload, '$.state'), julianday(created_at))",
        "create table if not exists job_run_coverage (
            account_id text not null, region text not null, virtual_cluster_id text not null,
            start_at integer not null, end_at integer not null,
            primary key (account_id, region, virtual_cluster_id, start_at)
        )",
        "create table if not exists aws_accounts (id text primary key, name text not null, region text not null, is_active integer not null default 0, payload text not null)",
        "create table if not exists job_log_configurations (
            account_id text not null references aws_accounts(id) on delete cascade,
            region text not null, virtual_cluster_id text not null, job_id text not null,
            payload text not null,
            primary key (account_id, region, virtual_cluster_id, job_id)
        )",
        "create table if not exists mcp_audit (id text primary key, timestamp text not null, status text not null, tool text not null, client text, duration_ms integer not null, args_json text not null default '{}', result_json text not null default '{}', error text, provider_id text, model_id text)",
        JOB_CONFIG_TEMPLATES_SCHEMA,
        "create table if not exists account_template_variables (
            account_id text primary key references aws_accounts(id) on delete cascade,
            payload text not null
        )",
    ] {
        sqlx::query(statement)
            .execute(pool)
            .await
            .map_err(|error| AppError::storage(error.to_string()))?;
    }

    migrate_mcp_audit_scope(pool).await?;
    migrate_legacy_job_config_templates(pool).await?;
    crate::db::llm::migrate(pool).await?;
    crate::db::chat::migrate(pool).await?;
    crate::db::redact::migrate(pool).await?;
    crate::db::dbhub::migrate(pool).await?;
    crate::db::runbooks::migrate(pool).await?;
    crate::db::s3_transfers::migrate(pool).await?;

    Ok(())
}

async fn migrate_mcp_audit_scope(pool: &SqlitePool) -> AppResult<()> {
    let migrated: bool = sqlx::query_scalar(
        "select exists(select 1 from sqlite_master where type='index' and name='mcp_audit_account_timestamp')",
    )
    .fetch_one(pool)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if migrated {
        return Ok(());
    }

    let mut tx = pool
        .begin_with("begin immediate")
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    let has_scope: bool = sqlx::query_scalar(
        "select exists(select 1 from pragma_table_info('mcp_audit') where name='account_id')",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| AppError::storage(error.to_string()))?;
    if !has_scope {
        sqlx::query("alter table mcp_audit add column account_id text")
            .execute(&mut *tx)
            .await
            .map_err(|error| AppError::storage(error.to_string()))?;
        // Backfill only accounts explicitly identified in an existing tool result.
        sqlx::query(
            "with resolved as (
                select id, case when json_valid(result_json) then case tool
                    when 'find_job' then json_extract(result_json, '$.accountId')
                    when 'analyze_job_failure' then json_extract(result_json, '$.account.id')
                end end as owner
                from mcp_audit
                where tool in ('find_job', 'analyze_job_failure')
            )
            update mcp_audit set account_id = resolved.owner
            from resolved join aws_accounts on aws_accounts.id = resolved.owner
            where mcp_audit.id = resolved.id",
        )
        .execute(&mut *tx)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    }
    sqlx::query("create index if not exists mcp_audit_account_timestamp on mcp_audit(account_id, timestamp desc, id desc)")
        .execute(&mut *tx)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    tx.commit()
        .await
        .map_err(|error| AppError::storage(error.to_string()))
}

const JOB_CONFIG_TEMPLATES_SCHEMA: &str = "create table if not exists job_config_templates (
    scope text not null check (scope in ('private', 'shared', 'unassigned')),
    account_id text not null,
    id text not null,
    name text not null,
    payload text not null,
    primary key (scope, account_id, id),
    check (scope = 'private' or account_id = '')
)";

async fn migrate_legacy_job_config_templates(pool: &SqlitePool) -> AppResult<()> {
    const LAYOUT: &str = "select case
        when exists (select 1 from pragma_table_info('job_config_templates') where name = 'scope') then 'scoped'
        when exists (select 1 from pragma_table_info('job_config_templates') where name = 'account_id') then 'account'
        else 'unscoped'
    end";
    let layout: String = sqlx::query_scalar(LAYOUT)
        .fetch_one(pool)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    if layout == "scoped" {
        return Ok(());
    }

    let mut tx = pool
        .begin_with("begin immediate")
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    let layout: String = sqlx::query_scalar(LAYOUT)
        .fetch_one(&mut *tx)
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    let copy = match layout.as_str() {
        "account" => {
            "insert into job_config_templates (scope, account_id, id, name, payload)
            select case when owner is null then 'unassigned' else 'private' end,
                   coalesce(owner, ''), id, name, payload
            from (
                select case when account_id = 'legacy'
                             and not exists (select 1 from aws_accounts where id = 'legacy')
                           then null else account_id end as owner, id, name, payload
                from job_config_templates_legacy
            )"
        }
        "unscoped" => {
            "insert into job_config_templates (scope, account_id, id, name, payload)
            select case when owner is null then 'unassigned' else 'private' end,
                   coalesce(owner, ''), id, name, payload
            from (
                select nullif(json_extract(payload, '$.accountId'), '') as owner, id, name, payload
                from job_config_templates_legacy
            )"
        }
        _ => return Ok(()),
    };
    for statement in [
        "alter table job_config_templates rename to job_config_templates_legacy",
        JOB_CONFIG_TEMPLATES_SCHEMA,
        copy,
        "drop table job_config_templates_legacy",
    ] {
        sqlx::query(statement)
            .execute(&mut *tx)
            .await
            .map_err(|error| AppError::storage(error.to_string()))?;
    }
    tx.commit()
        .await
        .map_err(|error| AppError::storage(error.to_string()))?;
    Ok(())
}

fn from_payload<T: serde::de::DeserializeOwned>(payload: String) -> AppResult<T> {
    serde_json::from_str(&payload).map_err(|error| AppError::storage(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::{
        list_active_job_runs, list_job_history, list_submission_history, migrate,
        prune_job_history, upsert_job_history,
    };
    use crate::models::{
        JobDriverRequest, JobHistoryFilter, JobRunSummary,
        SparkSubmitJobDriverRequest, StartJobRunRequest,
    };
    use chrono::{Duration, Utc};
    use sqlx::sqlite::SqlitePoolOptions;

    #[tokio::test]
    async fn audit_migration_only_backfills_accounts_confirmed_by_the_result() -> Result<(), Box<dyn std::error::Error>> {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await?;
        sqlx::query("create table mcp_audit(id text primary key, timestamp text, tool text, result_json text)")
            .execute(&pool)
            .await?;
        sqlx::query("create table aws_accounts(id text primary key)")
            .execute(&pool)
            .await?;
        sqlx::query("insert into aws_accounts values ('active-account'), ('other-account')")
            .execute(&pool)
            .await?;
        for (id, tool, result) in [
            ("analysis", "analyze_job_failure", r#"{"account":{"id":"other-account"}}"#),
            ("find", "find_job", r#"{"accountId":"active-account"}"#),
            ("invalid", "find_job", "not json"),
            ("unknown", "list_job_log_objects", "{}"),
        ] {
            sqlx::query("insert into mcp_audit values (?1, '', ?2, ?3)")
                .bind(id)
                .bind(tool)
                .bind(result)
                .execute(&pool)
                .await?;
        }
        super::migrate_mcp_audit_scope(&pool).await?;
        super::migrate_mcp_audit_scope(&pool).await?;
        let rows: Vec<(String, Option<String>)> = sqlx::query_as("select id, account_id from mcp_audit order by id")
            .fetch_all(&pool)
            .await?;
        assert_eq!(rows, [
            ("analysis".into(), Some("other-account".into())),
            ("find".into(), Some("active-account".into())),
            ("invalid".into(), None),
            ("unknown".into(), None),
        ]);
        Ok(())
    }

    #[tokio::test]
    async fn dashboard_history_reads_only_recent_results_and_all_running_jobs_in_scope() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();

        for (id, state, account, cluster, created) in [
            ("old-running", "RUNNING", "acct-1", "vc-1", "2026-07-01T00:00:00Z"),
            ("old-failure", "FAILED", "acct-1", "vc-1", "2026-07-01T00:00:00Z"),
            ("failure", "FAILED", "acct-1", "vc-1", "2026-07-09T08:00:00+08:00"),
            ("completed", "COMPLETED", "acct-1", "vc-1", "2026-07-10T00:00:00Z"),
            ("pending", "PENDING", "acct-1", "vc-1", "2026-07-10T00:00:00Z"),
            ("other-account", "RUNNING", "acct-2", "vc-1", "2026-07-10T00:00:00Z"),
            ("other-cluster", "RUNNING", "acct-1", "vc-2", "2026-07-10T00:00:00Z"),
        ] {
            assert!(upsert_job_history(&pool, &job(id, "etl", state, account, cluster, created))
                .await
                .unwrap());
        }

        let running = job("old-running", "etl", "RUNNING", "acct-1", "vc-1", "2026-07-01T00:00:00Z");
        assert!(!upsert_job_history(&pool, &running).await.unwrap());
        let mut other_region = running;
        other_region.id = "other-region".into();
        other_region.region = Some("us-west-2".into());
        upsert_job_history(&pool, &other_region).await.unwrap();

        let rows = super::list_dashboard_job_runs(&pool, "acct-1", "us-east-1", "vc-1", "2026-07-09T00:00:00Z")
            .await
            .unwrap();
        let summary: Vec<_> = rows.iter()
            .map(|row| (row.id.as_str(), row.name.as_str(), row.state.as_str()))
            .collect();
        assert_eq!(summary, [
            ("completed", "etl", "COMPLETED"),
            ("pending", "etl", "PENDING"),
            ("failure", "etl", "FAILED"),
            ("old-running", "etl", "RUNNING"),
        ]);
    }

    #[tokio::test]
    async fn only_upgrades_unedited_legacy_examples() {
        use super::{list_job_config_templates, seed_job_config_template};
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        let current = crate::state::default_job_config_templates().remove(0);
        assert!(current
            .payload_template
            .contains("arn:aws:iam::${AWS_ACCOUNT_ID}:role/EMRContainers-JobExecutionRole"));
        for (account, edited) in [("original", false), ("edited", true)] {
            let mut old = current.clone();
            old.payload_template = current
                .payload_template
                .replace("${AWS_ACCOUNT_ID}", "123456789012");
            if edited {
                old.payload_template.push(' ');
            }
            seed_job_config_template(&pool, account, &old)
                .await
                .unwrap();
            seed_job_config_template(&pool, account, &current)
                .await
                .unwrap();
            let saved = list_job_config_templates(&pool, account)
                .await
                .unwrap()
                .remove(0);
            assert_eq!(
                saved.payload_template,
                if edited {
                    old.payload_template
                } else {
                    current.payload_template.clone()
                }
            );
        }
    }

    #[tokio::test]
    async fn imports_keep_the_original_name_until_it_conflicts_with_a_visible_template() {
        use super::{
            create_job_config_template, list_job_config_templates, save_imported_template,
            seed_job_config_template, JobConfigTemplateScope,
        };

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();

        let mut template = crate::state::default_job_config_templates().remove(0);
        seed_job_config_template(&pool, "acct-a", &template)
            .await
            .unwrap();
        template.built_in = false;
        template.name = "Daily ETL".into();
        template.id = "private-in-b".into();
        create_job_config_template(&pool, "acct-b", &template)
            .await
            .unwrap();
        template.id = "shared-in-b".into();
        template.name = "Shared job".into();
        template.scope = JobConfigTemplateScope::Shared;
        create_job_config_template(&pool, "acct-b", &template)
            .await
            .unwrap();

        for (id, name) in [
            ("new", "Daily ETL"),
            ("duplicate", "Daily ETL"),
            ("repeated", "Daily ETL"),
            ("built-in", "example"),
            ("shared-name", "Shared job"),
        ] {
            template.id = id.into();
            template.name = name.into();
            save_imported_template(
                &pool,
                "acct-a",
                template.clone(),
                super::TemplateWrite::Import,
                None,
            )
            .await
            .unwrap();
        }

        let templates = list_job_config_templates(&pool, "acct-a").await.unwrap();
        for (id, expected) in [
            ("new", "Daily ETL"),
            ("duplicate", "Daily ETL_Imported"),
            ("repeated", "Daily ETL_Imported_2"),
            ("built-in", "example_Imported"),
            ("shared-name", "Shared job_Imported"),
        ] {
            let imported = templates.iter().find(|template| template.id == id).unwrap();
            assert_eq!(imported.name, expected);
            assert_eq!(imported.scope, JobConfigTemplateScope::Private);
        }
    }

    #[tokio::test]
    async fn shared_job_config_moves_between_scopes_without_copying() {
        use super::{
            create_job_config_template, delete_job_config_template, list_job_config_templates,
            set_job_config_template_scope, update_job_config_template, JobConfigTemplateScope,
        };

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();

        let mut template = crate::state::default_job_config_templates().remove(0);
        template.id = "custom".into();
        template.built_in = false;
        create_job_config_template(&pool, "acct-a", &template)
            .await
            .unwrap();
        assert_eq!(
            list_job_config_templates(&pool, "acct-a")
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(list_job_config_templates(&pool, "acct-b")
            .await
            .unwrap()
            .is_empty());

        set_job_config_template_scope(
            &pool,
            "acct-a",
            &template.id,
            JobConfigTemplateScope::Shared,
        )
        .await
        .unwrap();
        let mut shared = list_job_config_templates(&pool, "acct-b")
            .await
            .unwrap()
            .remove(0);
        assert_eq!(shared.id, template.id);
        assert_eq!(shared.scope, JobConfigTemplateScope::Shared);
        assert_eq!(shared.account_id, None);
        assert_eq!(shared.created_at, template.created_at);

        shared.name = "Edited from B".into();
        update_job_config_template(&pool, "acct-b", &shared)
            .await
            .unwrap();
        assert_eq!(
            list_job_config_templates(&pool, "acct-a").await.unwrap()[0].name,
            shared.name
        );
        assert_eq!(
            list_job_config_templates(&pool, "new-account")
                .await
                .unwrap()[0]
                .name,
            shared.name
        );

        set_job_config_template_scope(&pool, "acct-b", &shared.id, JobConfigTemplateScope::Private)
            .await
            .unwrap();
        assert!(list_job_config_templates(&pool, "acct-a")
            .await
            .unwrap()
            .is_empty());
        let private = list_job_config_templates(&pool, "acct-b")
            .await
            .unwrap()
            .remove(0);
        assert_eq!(private.id, template.id);
        assert_eq!(private.name, "Edited from B");
        assert_eq!(private.account_id.as_deref(), Some("acct-b"));
        assert!(delete_job_config_template(&pool, "acct-a", &private.id)
            .await
            .is_err());

        shared.scope = JobConfigTemplateScope::Shared;
        update_job_config_template(&pool, "acct-b", &shared)
            .await
            .unwrap();
        delete_job_config_template(&pool, "acct-a", &shared.id)
            .await
            .unwrap();
        assert!(list_job_config_templates(&pool, "acct-b")
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn legacy_job_config_keeps_its_original_account() {
        use super::{list_job_config_templates, JobConfigTemplateScope};

        let mut template = crate::state::default_job_config_templates().remove(0);
        template.id = "legacy-custom".into();
        template.built_in = false;
        template.account_id = Some("acct-a".into());
        let mut payload = serde_json::to_value(&template).unwrap();
        payload.as_object_mut().unwrap().remove("scope");

        for (schema, insert) in [
            (
                "create table job_config_templates (id text primary key, name text not null, payload text not null)",
                "insert into job_config_templates values (?1, ?2, ?3)",
            ),
            (
                "create table job_config_templates (
                    account_id text not null, id text not null, name text not null, payload text not null,
                    primary key (account_id, id)
                )",
                "insert into job_config_templates values ('acct-a', ?1, ?2, ?3)",
            ),
        ] {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            sqlx::query(schema).execute(&pool).await.unwrap();
            sqlx::query(insert)
                .bind(&template.id)
                .bind(&template.name)
                .bind(payload.to_string())
                .execute(&pool)
                .await
                .unwrap();

            migrate(&pool).await.unwrap();
            migrate(&pool).await.unwrap();

            let migrated = list_job_config_templates(&pool, "acct-a").await.unwrap().remove(0);
            assert_eq!(migrated.id, template.id);
            assert_eq!(migrated.scope, JobConfigTemplateScope::Private);
            assert_eq!(migrated.account_id, template.account_id);
            assert_eq!(migrated.payload_template, template.payload_template);
            assert!(list_job_config_templates(&pool, "acct-b").await.unwrap().is_empty());
        }
    }

    #[tokio::test]
    async fn cached_log_configuration_distinguishes_empty_results_and_job_scope() {
        use super::{get_job_log_configuration, upsert_aws_account, upsert_job_log_configuration};
        use crate::models::{AwsAccount, JobLogConfiguration};

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        let mut account: AwsAccount = serde_json::from_value(serde_json::json!({
            "id": "account-1",
            "name": "test",
            "region": "us-east-1",
            "accessKeyIdMasked": "",
            "isActive": true,
            "createdAt": "2026-06-10T00:00:00Z",
            "updatedAt": "2026-06-10T00:00:00Z"
        }))
        .unwrap();
        upsert_aws_account(&pool, &account).await.unwrap();
        assert!(
            get_job_log_configuration(&pool, &account, "vc-1", "job-completed")
                .await
                .unwrap()
                .is_none()
        );

        let empty_configuration = JobLogConfiguration {
            name: "completed-job".into(),
            s3_log_uri: None,
            cloud_watch_log_group_name: None,
            cloud_watch_log_stream_name_prefix: None,
        };
        upsert_job_log_configuration(
            &pool,
            &account,
            "vc-1",
            "job-completed",
            &empty_configuration,
        )
        .await
        .unwrap();
        let cached = get_job_log_configuration(&pool, &account, "vc-1", "job-completed")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(cached.name, "completed-job");
        assert!(cached.s3_log_uri.is_none());
        assert!(cached.cloud_watch_log_group_name.is_none());
        assert!(
            get_job_log_configuration(&pool, &account, "vc-2", "job-completed")
                .await
                .unwrap()
                .is_none()
        );
        account.region = "us-west-2".into();
        assert!(
            get_job_log_configuration(&pool, &account, "vc-1", "job-completed")
                .await
                .unwrap()
                .is_none()
        );
        account.region = "us-east-1".into();
        account.id = "account-2".into();
        assert!(
            get_job_log_configuration(&pool, &account, "vc-1", "job-completed")
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn template_import_merges_approved_variables_and_rolls_back_on_new_conflicts() {
        use super::*;
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        sqlx::query("insert into aws_accounts (id, name, region, payload) values ('a','a','eu-central-1','{}')")
            .execute(&pool).await.unwrap();
        let existing =
            serde_json::from_str(r#"{"KEEP":{"value":"x"},"ENV":{"value":"dev"}}"#).unwrap();
        save_account_template_variables(&pool, "a", &existing)
            .await
            .unwrap();
        let mut template = crate::state::default_job_config_templates().remove(0);
        template.id = "imported".into();
        template.built_in = false;
        let batch = |expected: &str| {
            Some(AccountVariableImport {
                variables: serde_json::from_str(
                    r#"{"NEW":{"value":"y"},"ENV":{"value":"prod","description":"stage"}}"#,
                )
                .unwrap(),
                expected: serde_json::from_str(expected).unwrap(),
            })
        };
        for expected in ["{}", r#"{"ENV":{"value":"stale"}}"#] {
            assert!(save_imported_template(
                &pool,
                "a",
                template.clone(),
                TemplateWrite::Import,
                batch(expected)
            )
            .await
            .is_err());
            assert!(list_job_config_templates(&pool, "a")
                .await
                .unwrap()
                .is_empty());
            assert_eq!(
                list_account_template_variables(&pool, "a").await.unwrap(),
                existing
            );
        }
        save_imported_template(
            &pool,
            "a",
            template.clone(),
            TemplateWrite::Import,
            batch(r#"{"ENV":{"value":"dev"}}"#),
        )
        .await
        .unwrap();
        let merged = list_account_template_variables(&pool, "a").await.unwrap();
        assert_eq!(merged["KEEP"].value, "x");
        assert_eq!(merged["NEW"].value, "y");
        assert_eq!(merged["ENV"].description.as_deref(), Some("stage"));
        assert_eq!(merged["ENV"].value, "prod");
        template.scope = JobConfigTemplateScope::Private;
        save_imported_template(&pool, "a", template, TemplateWrite::Update, batch("{}"))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn account_template_variable_values_are_isolated() {
        use super::{
            delete_aws_account, list_account_template_variables, save_account_template_variables,
        };

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        for account in ["acct-a", "acct-b"] {
            sqlx::query("insert into aws_accounts (id, name, region, payload) values (?1, ?1, 'us-east-1', '{}')")
                .bind(account)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("insert into account_template_variables (account_id, payload) values ('acct-a', ?1)")
            .bind(r#"{"ENV":"dev"}"#)
            .execute(&pool)
            .await
            .unwrap();
        save_account_template_variables(
            &pool,
            "acct-b",
            &[(
                "ENV".into(),
                crate::models::AccountTemplateVariable {
                    value: "prod".into(),
                    description: Some("Production environment".into()),
                },
            )]
            .into(),
        )
        .await
        .unwrap();

        let legacy = list_account_template_variables(&pool, "acct-a").await.unwrap();
        assert_eq!(legacy["ENV"].value, "dev");
        assert_eq!(legacy["ENV"].description, None);
        assert_eq!(
            list_account_template_variables(&pool, "acct-b")
                .await
                .unwrap()["ENV"].description.as_deref(),
            Some("Production environment")
        );
        delete_aws_account(&pool, "acct-a").await.unwrap();
        assert!(list_account_template_variables(&pool, "acct-a")
            .await
            .unwrap()
            .is_empty());
        assert_eq!(
            list_account_template_variables(&pool, "acct-b")
                .await
                .unwrap()["ENV"].value,
            "prod"
        );
    }

    #[tokio::test]
    async fn list_job_history_filters_by_keyword_in_cached_payload() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("create sqlite memory pool");
        migrate(&pool).await.expect("migrate schema");

        upsert_job_history(
            &pool,
            &job(
                "job-running",
                "daily-etl",
                "RUNNING",
                "acct-1",
                "vc-1",
                &Utc::now().to_rfc3339(),
            ),
        )
        .await
        .expect("insert running job");
        upsert_job_history(
            &pool,
            &job(
                "job-failed",
                "batch-etl",
                "FAILED",
                "acct-1",
                "vc-1",
                &Utc::now().to_rfc3339(),
            ),
        )
        .await
        .expect("insert failed job");
        upsert_job_history(
            &pool,
            &job(
                "job-other",
                "failed-other-cluster",
                "FAILED",
                "acct-1",
                "vc-2",
                &Utc::now().to_rfc3339(),
            ),
        )
        .await
        .expect("insert other cluster job");

        let by_state = list_job_history(
            &pool,
            Some("acct-1"),
            None,
            Some("vc-1"),
            Some("failed"),
            None,
        )
        .await
        .expect("search failed jobs");
        let by_name = list_job_history(
            &pool,
            Some("acct-1"),
            None,
            Some("vc-1"),
            Some("daily"),
            None,
        )
        .await
        .expect("search by name");
        let by_id = list_job_history(
            &pool,
            Some("acct-1"),
            None,
            Some("vc-1"),
            Some("job-running"),
            None,
        )
        .await
        .expect("search by id");

        assert_eq!(
            by_state
                .iter()
                .map(|job| job.id.as_str())
                .collect::<Vec<_>>(),
            vec!["job-failed"]
        );
        assert_eq!(
            by_name
                .iter()
                .map(|job| job.id.as_str())
                .collect::<Vec<_>>(),
            vec!["job-running"]
        );
        assert_eq!(
            by_id.iter().map(|job| job.id.as_str()).collect::<Vec<_>>(),
            vec!["job-running"]
        );

        // "running" must not match COMPLETED jobs just because the word appears in payload JSON.
        upsert_job_history(
            &pool,
            &job(
                "job-completed",
                "nightly-etl",
                "COMPLETED",
                "acct-1",
                "vc-1",
                &Utc::now().to_rfc3339(),
            ),
        )
        .await
        .expect("insert completed job");
        let by_running = list_job_history(
            &pool,
            Some("acct-1"),
            None,
            Some("vc-1"),
            Some("running"),
            None,
        )
        .await
        .expect("search running");
        assert_eq!(
            by_running
                .iter()
                .map(|job| job.id.as_str())
                .collect::<Vec<_>>(),
            vec!["job-running"]
        );
    }

    #[tokio::test]
    async fn list_job_history_combines_state_and_creation_bounds_and_finds_exact_ids() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        let now = Utc::now();
        for (id, state, hours_ago) in [
            ("job-older", "FAILED", 25),
            ("job-matching", "FAILED", 3),
            ("job-matching-extra", "RUNNING", 2),
            ("job-too-new", "FAILED", 1),
        ] {
            upsert_job_history(
                &pool,
                &job(
                    id,
                    "etl",
                    state,
                    "acct-1",
                    "vc-1",
                    &(now - Duration::hours(hours_ago)).to_rfc3339(),
                ),
            )
            .await
            .unwrap();
        }

        let mut filter = JobHistoryFilter {
            states: Some(vec!["FAILED".to_string()]),
            created_within_hours: Some(24),
            created_after: None,
            created_before: Some((now - Duration::hours(2)).to_rfc3339()),
            exact_id: None,
        };
        let matches = list_job_history(
            &pool, Some("acct-1"), None, Some("vc-1"), Some("etl"), Some(&filter),
        )
        .await
        .unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].id, "job-matching");

        filter.exact_id = Some("job-matching-extra".to_string());
        let exact = list_job_history(
            &pool, Some("acct-1"), None, Some("vc-1"), None, Some(&filter),
        )
        .await
        .unwrap();
        assert_eq!(exact.len(), 1);
        assert_eq!(exact[0].id, "job-matching-extra");

        filter.exact_id = Some("job-shape-but-no-exact-id".to_string());
        let fallback = list_job_history(
            &pool, Some("acct-1"), None, Some("vc-1"), Some("etl"), Some(&filter),
        )
        .await
        .unwrap();
        assert_eq!(fallback.len(), 1);
        assert_eq!(fallback[0].id, "job-matching");
    }

    #[tokio::test]
    async fn job_run_coverage_preserves_gaps_and_merges_completed_neighbors() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("create sqlite memory pool");
        migrate(&pool).await.expect("migrate schema");
        for (start, end) in [(150, 200), (0, 100)] {
            super::record_job_run_coverage(&pool, "acct-1", "us-east-1", "vc-1", start, end)
                .await
                .unwrap();
        }
        super::record_job_run_coverage(&pool, "acct-1", "us-west-2", "vc-1", 100, 150)
            .await
            .unwrap();
        assert_eq!(
            super::job_run_coverage(&pool, "acct-1", "us-east-1", "vc-1")
                .await
                .unwrap(),
            [(150, 200), (0, 100)]
        );

        super::record_job_run_coverage(&pool, "acct-1", "us-east-1", "vc-1", 100, 150)
            .await
            .unwrap();
        assert_eq!(
            super::job_run_coverage(&pool, "acct-1", "us-east-1", "vc-1")
                .await
                .unwrap(),
            [(0, 200)]
        );
    }

    #[tokio::test]
    async fn history_migration_preserves_data_and_isolates_reused_job_ids() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("create table job_history (id text primary key, account_id text, region text, virtual_cluster_id text, created_at text not null, payload text not null)")
            .execute(&pool).await.unwrap();
        let now = Utc::now().to_rfc3339();
        let original = job("same", "original", "COMPLETED", "a", "vc", &now);
        sqlx::query("insert into job_history values ('same','a','us-east-1','vc',?,?)")
            .bind(&now)
            .bind(serde_json::to_string(&original).unwrap())
            .execute(&pool)
            .await
            .unwrap();
        migrate(&pool).await.unwrap();
        migrate(&pool).await.unwrap();
        for (account, region, cluster) in [
            ("b", "us-east-1", "vc"),
            ("a", "us-west-2", "vc"),
            ("a", "us-east-1", "other"),
        ] {
            let mut run = job("same", "new", "RUNNING", account, cluster, &now);
            run.region = Some(region.into());
            assert!(upsert_job_history(&pool, &run).await.unwrap());
            let saved = super::scoped_job_history(&pool, "same", account, region, Some(cluster))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(saved.state, "RUNNING");
        }
        let saved = super::scoped_job_history(&pool, "same", "a", "us-east-1", Some("vc"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(saved.name, "original");
    }

    #[tokio::test]
    async fn tracks_old_active_jobs_and_protects_terminal_state() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("create sqlite memory pool");
        migrate(&pool).await.expect("migrate schema");

        let old = (Utc::now() - Duration::days(45)).to_rfc3339();
        let fresh = Utc::now().to_rfc3339();
        let mut active = submitted_job("active", &old, "acct-1", "vc-1");
        active.state = "CANCEL_PENDING".into();
        upsert_job_history(&pool, &active).await.unwrap();
        upsert_job_history(
            &pool,
            &job("done", "done", "FAILED", "acct-1", "vc-1", &fresh),
        )
        .await
        .unwrap();
        prune_job_history(&pool, Some("acct-1")).await.unwrap();

        let jobs = list_active_job_runs(&pool, "acct-1", "us-east-1", "vc-1")
            .await
            .unwrap();
        assert_eq!(
            jobs.iter().map(|job| job.id.as_str()).collect::<Vec<_>>(),
            ["active"]
        );
        assert!(!upsert_job_history(
            &pool,
            &job("done", "done", "RUNNING", "acct-1", "vc-1", &fresh)
        )
        .await
        .unwrap());
        assert!(!upsert_job_history(
            &pool,
            &job("active", "active", "RUNNING", "acct-1", "vc-1", &old)
        )
        .await
        .unwrap());
        assert!(upsert_job_history(
            &pool,
            &job("active", "active", "CANCELLED", "acct-1", "vc-1", &old)
        )
        .await
        .unwrap());
        assert!(super::get_job_history(&pool, "active")
            .await
            .unwrap()
            .unwrap()
            .source_request
            .is_some());
        let late_submission = submitted_job("done", &fresh, "acct-1", "vc-1");
        assert!(upsert_job_history(&pool, &late_submission).await.unwrap());
        let done = super::get_job_history(&pool, "done")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(done.state, "FAILED");
        assert!(done.source_request.is_some());
    }

    #[tokio::test]
    async fn list_submission_history_returns_only_app_submitted_jobs() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("create sqlite memory pool");
        migrate(&pool).await.expect("migrate schema");

        upsert_job_history(
            &pool,
            &submitted_job("job-submitted", &Utc::now().to_rfc3339(), "acct-1", "vc-1"),
        )
        .await
        .expect("insert submitted job");
        upsert_job_history(
            &pool,
            &job(
                "job-synced",
                "synced-etl",
                "RUNNING",
                "acct-1",
                "vc-1",
                &Utc::now().to_rfc3339(),
            ),
        )
        .await
        .expect("insert synced job");

        let other_region = list_submission_history(&pool, "acct-1", "us-west-2", Some("vc-1"), 20)
            .await
            .expect("list other region");
        assert!(other_region.is_empty());

        let submissions = list_submission_history(&pool, "acct-1", "us-east-1", Some("vc-1"), 20)
            .await
            .expect("list submissions");

        assert_eq!(submissions.len(), 1);
        assert_eq!(submissions[0].id, "job-submitted");
    }

    fn submitted_job(
        id: &str,
        created_at: &str,
        account_id: &str,
        virtual_cluster_id: &str,
    ) -> JobRunSummary {
        JobRunSummary {
            id: id.to_string(),
            name: id.to_string(),
            state: "SUBMITTED".to_string(),
            account_id: Some(account_id.to_string()),
            region: Some("us-east-1".to_string()),
            virtual_cluster_id: virtual_cluster_id.to_string(),
            virtual_cluster_name: None,
            created_at: created_at.to_string(),
            started_at: None,
            finished_at: None,
            duration_seconds: None,
            source_request: Some(StartJobRunRequest {
                account_id: Some(account_id.to_string()),
                name: id.to_string(),
                virtual_cluster_id: virtual_cluster_id.to_string(),
                execution_role_arn: "arn:aws:iam::123456789012:role/EMR".to_string(),
                release_label: "emr-7.2.0-latest".to_string(),
                tags: None,
                job_driver: JobDriverRequest {
                    spark_submit_job_driver: SparkSubmitJobDriverRequest {
                        entry_point: "s3://bucket/app.jar".to_string(),
                        entry_point_arguments: Some(vec![]),
                        spark_submit_parameters: Some(String::new()),
                    },
                },
                configuration_overrides: None,
                template_name: None,
            }),
            describe_details: None,
        }
    }

    fn job(
        id: &str,
        name: &str,
        state: &str,
        account_id: &str,
        virtual_cluster_id: &str,
        created_at: &str,
    ) -> JobRunSummary {
        JobRunSummary {
            id: id.to_string(),
            name: name.to_string(),
            state: state.to_string(),
            account_id: Some(account_id.to_string()),
            region: Some("us-east-1".to_string()),
            virtual_cluster_id: virtual_cluster_id.to_string(),
            virtual_cluster_name: None,
            created_at: created_at.to_string(),
            started_at: None,
            finished_at: None,
            duration_seconds: None,
            source_request: None,
            describe_details: None,
        }
    }
}
