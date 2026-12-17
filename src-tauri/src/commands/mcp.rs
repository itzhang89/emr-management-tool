use crate::error::{AppError, AppResult};
use crate::models::{McpStartRequest, McpStatus};
use crate::state::AppState;
use sqlx::Row;
use tauri::{AppHandle, State as TauriState};

const MCP_ENDPOINT_PATH: &str = "/mcp";
const DEFAULT_MCP_PORT: u16 = 5175;

fn endpoint_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}{MCP_ENDPOINT_PATH}")
}

#[tauri::command]
pub async fn mcp_start(
    app: AppHandle,
    request: McpStartRequest,
    app_state: TauriState<'_, AppState>,
) -> AppResult<McpStatus> {
    // Exactly one MCP server may run at a time. If this app already has one,
    // shut it down first rather than failing — the caller asked for a server on
    // a specific port and a stale instance must not shadow it.
    if mcp_state_running(&app_state)? {
        stop_running_mcp(&app_state).await?;
    }

    let port = request.port.unwrap_or(DEFAULT_MCP_PORT);
    // Binding happens inside http::start before it returns, so a busy port
    // fails here loudly rather than leaving the UI advertising a dead endpoint.
    let task = crate::mcp::http::start(app, port).await?;

    {
        let mut mcp = app_state
            .mcp_state
            .lock()
            .map_err(|e| AppError::internal(format!("Failed to acquire MCP lock: {e}")))?;
        mcp.task = Some(task);
        mcp.mcp_port = Some(port);
        mcp.transport = Some("streamableHttp".to_string());
    }

    Ok(McpStatus {
        running: true,
        mcp_port: Some(port),
        endpoint_url: Some(endpoint_url(port)),
    })
}

/// Tear down the axum server held in app state. Nothing outlives the app
/// process, so there is no orphaned-child reclamation to do.
async fn stop_running_mcp(app_state: &TauriState<'_, AppState>) -> AppResult<bool> {
    let task = {
        let mut mcp = app_state
            .mcp_state
            .lock()
            .map_err(|e| AppError::internal(format!("Failed to acquire MCP lock: {e}")))?;
        mcp.task.take()
    };

    let stopped = task.is_some();
    if let Some(task) = task {
        task.abort();
    }

    let mut mcp = app_state
        .mcp_state
        .lock()
        .map_err(|e| AppError::internal(format!("Failed to acquire MCP lock: {e}")))?;
    mcp.mcp_port = None;
    mcp.transport = None;

    Ok(stopped)
}

#[tauri::command]
pub async fn mcp_stop(app_state: TauriState<'_, AppState>) -> AppResult<bool> {
    stop_running_mcp(&app_state).await
}

#[tauri::command]
pub async fn mcp_status(app_state: TauriState<'_, AppState>) -> AppResult<McpStatus> {
    let mcp = app_state
        .mcp_state
        .lock()
        .map_err(|e| AppError::internal(format!("Failed to acquire MCP lock: {e}")))?;

    let running = mcp.task.is_some();
    let mcp_port = mcp.mcp_port;

    Ok(McpStatus {
        running,
        mcp_port,
        endpoint_url: mcp_port.map(endpoint_url),
    })
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuditQuery {
    pub account_id: String,
    pub status: Option<String>,
    pub hours: Option<i64>,
    pub tool: Option<String>,
    pub source: Option<String>,
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub anchor: Option<i64>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditPage {
    entries: Vec<serde_json::Value>,
    tools: Vec<String>,
    total: i64,
    anchor: i64,
    newer: i64,
}

#[tauri::command]
pub async fn audit_page(request: AuditQuery) -> AppResult<AuditPage> {
    let pool = crate::db::repository::pool().await?;
    read_page(&pool, request)
        .await
        .map_err(|e| AppError::storage(e.to_string()))
}

async fn read_page(pool: &sqlx::SqlitePool, q: AuditQuery) -> Result<AuditPage, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let latest: i64 = sqlx::query_scalar("select coalesce(max(rowid),0) from mcp_audit where account_id=?1")
        .bind(&q.account_id)
        .fetch_one(&mut *tx)
        .await?;
    let anchor = q.anchor.unwrap_or(latest);
    let after = q
        .hours
        .map(|h| (chrono::Utc::now() - chrono::Duration::hours(h.clamp(1, 720))).to_rfc3339());
    macro_rules! filter { () => {"from mcp_audit where account_id=?1 and (?2 is null or timestamp>=?2)
        and (?3 is null or status=?3) and (?4 is null or tool=?4)
        and (?5 is null or (?5='chat' and model_id is not null) or (?5='external' and model_id is null))
        and (?6 is null or instr(lower(tool||' '||coalesce(client,'')||' '||coalesce(model_id,'')||' '||coalesce(error,'')||' '||id),lower(?6))>0)" }; }
    let count_sql=concat!("select count(case when rowid<=?7 then 1 end) as total,count(case when rowid>?7 then 1 end) as newer ",filter!());
    let page_sql = concat!(
        "select id,timestamp,status,tool,client,duration_ms,provider_id,model_id ",
        filter!(),
        " and rowid<=?7 order by timestamp desc,id desc limit ?8 offset ?9"
    );
    let bind = |sql| {
        sqlx::query(sql)
            .bind(&q.account_id)
            .bind(&after)
            .bind(&q.status)
            .bind(&q.tool)
            .bind(&q.source)
            .bind(&q.search)
            .bind(anchor)
    };
    let counts = bind(count_sql).fetch_one(&mut *tx).await?;
    let rows = bind(page_sql)
        .bind(q.limit.unwrap_or(20).clamp(1, 100))
        .bind(q.offset.unwrap_or(0).max(0))
        .fetch_all(&mut *tx)
        .await?;
    let tools = sqlx::query_scalar("select distinct tool from mcp_audit where account_id=?1 order by tool")
        .bind(&q.account_id)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let entries=rows.into_iter().map(|r|serde_json::json!({
        "id":r.get::<String,_>("id"),"timestamp":r.get::<String,_>("timestamp"),
        "status":r.get::<String,_>("status"),"tool":r.get::<String,_>("tool"),
        "durationMs":r.get::<i64,_>("duration_ms"),"client":r.get::<Option<String>,_>("client"),
        "providerId":r.get::<Option<String>,_>("provider_id"),"modelId":r.get::<Option<String>,_>("model_id")
    })).collect();
    Ok(AuditPage {
        entries,
        tools,
        anchor,
        total: counts.get("total"),
        newer: counts.get("newer"),
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditDetailQuery {
    id: String,
    account_id: Option<String>,
}

#[tauri::command]
pub async fn audit_detail(request: AuditDetailQuery) -> AppResult<Option<crate::models::McpAuditEntry>> {
    let pool = crate::db::repository::pool().await?;
    let row = sqlx::query("select * from mcp_audit where id=?1 and (?2 is null or account_id=?2)")
        .bind(request.id)
        .bind(request.account_id)
        .fetch_optional(&pool)
        .await
        .map_err(|e| AppError::storage(e.to_string()))?;
    Ok(row.map(|row| crate::models::McpAuditEntry {
        id: row.get("id"),
        account_id: row.get("account_id"),
        timestamp: row.get("timestamp"),
        status: row.get("status"),
        tool: row.get("tool"),
        client: row.get("client"),
        duration_ms: row.get("duration_ms"),
        args: serde_json::from_str(row.get("args_json")).unwrap_or_default(),
        result: serde_json::from_str(row.get("result_json")).unwrap_or_default(),
        error: row.get("error"),
        provider_id: row.get("provider_id"),
        model_id: row.get("model_id"),
    }))
}

#[cfg(test)]
mod audit_tests {
    use super::*;
    #[tokio::test]
    async fn summary_is_filtered_and_frozen_while_reading_history() -> Result<(), sqlx::Error> {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await?;
        sqlx::query("create table mcp_audit(id text,timestamp text,status text,tool text,client text,duration_ms integer,provider_id text,model_id text,error text,account_id text)").execute(&pool).await?;
        sqlx::query("insert into mcp_audit values('a','1','error','find_job',null,2,null,'model','denied','account-a'),('b','2','success','list',null,1,null,null,null,'account-a'),('c','3','error','other_tool',null,1,null,null,null,'account-b'),('d','4','error','legacy_tool',null,1,null,null,null,null)").execute(&pool).await?;
        let first = read_page(
            &pool,
            AuditQuery {
                account_id: "account-a".into(),
                limit: Some(1),
                ..Default::default()
            },
        )
        .await?;
        assert_eq!(first.total, 2);
        assert_eq!(first.anchor, 2);
        assert_eq!(first.tools, ["find_job", "list"]);
        assert_eq!(first.entries.len(), 1);
        assert_eq!(first.entries[0]["id"], "b");
        assert!(first.entries[0].get("result").is_none());
        let filtered = read_page(
            &pool,
            AuditQuery {
                account_id: "account-a".into(),
                source: Some("chat".into()),
                search: Some("DENIED".into()),
                status: Some("error".into()),
                ..Default::default()
            },
        )
        .await?;
        assert_eq!(filtered.total, 1);
        let frozen = read_page(
            &pool,
            AuditQuery {
                account_id: "account-a".into(),
                anchor: Some(1),
                ..Default::default()
            },
        )
        .await?;
        assert_eq!((frozen.newer, frozen.total), (1, 1));
        Ok(())
    }
}

/// The tools currently advertised to Chat / external agents. DBHub entries are
/// rebuilt from the active account's AI-enabled connections on every call.
#[tauri::command]
pub async fn list_mcp_tools(
    app: AppHandle,
    app_state: TauriState<'_, AppState>,
) -> AppResult<Vec<crate::models::McpToolInfo>> {
    let tools = app_state
        .in_process_mcp
        .list_tools(app)
        .await
        .map_err(AppError::internal)?;
    Ok(tools
        .into_iter()
        .map(|tool| {
            let name = tool.name.to_string();
            let is_dbhub = crate::mcp::tools::dbhub_sql::is_dbhub_tool_name(&name);
            let category = if is_dbhub || name == "compare_table_freshness" {
                "dbhub"
            } else if name.starts_with("list_glue")
                || name.starts_with("get_glue")
                || name.contains("athena")
            {
                "glue"
            } else if name.contains("runbook") || name == "propose_rerun_job" {
                "runbook"
            } else {
                "emr"
            }
            .to_string();
            crate::models::McpToolInfo {
                name,
                description: tool.description.map(|text| text.to_string()),
                enabled: true,
                // Placeholder: confirmation flow is not implemented yet.
                auto_approve: "default_allow".to_string(),
                is_dbhub,
                category,
            }
        })
        .collect())
}

fn mcp_state_running(app_state: &TauriState<'_, AppState>) -> AppResult<bool> {
    let mcp = app_state
        .mcp_state
        .lock()
        .map_err(|e| AppError::internal(format!("Failed to acquire MCP lock: {e}")))?;
    Ok(mcp.task.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_url_points_at_the_requested_port() {
        assert_eq!(endpoint_url(5175), "http://127.0.0.1:5175/mcp");
        assert_eq!(endpoint_url(6000), "http://127.0.0.1:6000/mcp");
    }
}
