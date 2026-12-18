use super::*;
use crate::chat::agent;
use crate::db::repository;
use crate::models::JobAnalysisContext;
use serde_json::{json, Value};
use std::time::Duration;

pub(super) fn selection(id: &str) -> AppResult<(Option<&str>, Option<&str>)> {
    let invalid = || AppError::validation("Invalid Codex selection.");
    let (model, effort) = id
        .strip_prefix(agent::PREFIX)
        .and_then(|s| s.split_once(':'))
        .ok_or_else(invalid)?;
    if !matches!(
        effort,
        "" | "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
    ) || model.len() > 128
        || model.contains(char::is_control)
    {
        return Err(invalid());
    }
    Ok((
        (!model.is_empty()).then_some(model),
        (!effort.is_empty()).then_some(effort),
    ))
}

const ANALYZE: &str = "analyze_job_failure";
const RULES: &str = "match_runbooks";
fn tools(enabled: Option<&[String]>) -> Vec<Value> {
    let log = json!({
        "logType": {"type":"string","enum":["driver","executor","controller"]},
        "stream": {"type":"string","enum":["stderr","stdout"]}
    });
    let rules = json!({"errorSummary":{"type":"string"},"currentStatus":{"type":"string"}});
    [
        (
            ANALYZE,
            "Read the selected EMR job and redacted logs. Start with driver stderr.",
            log,
        ),
        (
            RULES,
            "Match remediation rules for this job. Advice only.",
            rules,
        ),
    ]
    .into_iter()
    .filter(|(name, _, _)| enabled.is_none_or(|list| tool_name_allowed(name, list)))
    .map(|(name, description, properties)| {
        json!({
            "type":"function", "name":name, "description":description,
            "inputSchema":{"type":"object","properties":properties,"additionalProperties":false}
        })
    })
    .collect()
}

// Never forward model-supplied resource identifiers or arbitrary MCP names.
fn arguments(
    job: &JobAnalysisContext,
    advertised: &[Value],
    name: &str,
    input: &Value,
) -> AppResult<Value> {
    let invalid = || AppError::validation("Tool or arguments outside the current diagnosis.");
    let spec = advertised
        .iter()
        .find(|tool| tool["name"] == name)
        .ok_or_else(invalid)?;
    let mut args = input.as_object().ok_or_else(invalid)?.clone();
    for (key, value) in &args {
        let field = &spec["inputSchema"]["properties"][key];
        if field.is_null()
            || !value.is_string()
            || field["enum"]
                .as_array()
                .is_some_and(|values| !values.contains(value))
        {
            return Err(invalid());
        }
    }
    args.insert("jobId".into(), json!(job.job_id));
    match name {
        ANALYZE => {
            args.insert("accountId".into(), json!(job.account_id));
            args.insert("virtualClusterId".into(), json!(job.virtual_cluster_id));
        }
        RULES => {
            args.insert("jobName".into(), json!(job.job_name));
        }
        _ => return Err(invalid()),
    }
    Ok(Value::Object(args))
}

async fn check_scope(pool: &SqlitePool, job: &JobAnalysisContext) -> AppResult<()> {
    if job.virtual_cluster_id.is_empty()
        || !repository::active_aws_account(pool)
            .await?
            .is_some_and(|a| a.id == job.account_id && a.region == job.region)
    {
        return Err(AppError::validation(
            "The job belongs to another account or region.",
        ));
    }
    Ok(())
}

// For plain conversations only resolve a job explicitly named by the user
// from this account's history. Never search other profiles.
async fn pasted_job(
    pool: &SqlitePool,
    session_id: &str,
    history: &[ChatMessage],
) -> AppResult<Option<JobAnalysisContext>> {
    let Some(account) = repository::active_aws_account(pool).await? else {
        return Ok(None);
    };
    let id = history
        .iter()
        .rev()
        .find(|m| matches!(m.role, ChatRole::User))
        .and_then(|m| m.content.as_deref())
        .and_then(|content| {
            content
                .split(|c: char| !c.is_ascii_alphanumeric())
                .find(|s| s.starts_with("000") && crate::mcp::job_id::is_likely_emr_job_run_id(s))
        });
    let Some(id) = id else { return Ok(None) };
    let Some(j) = repository::get_job_history(pool, id).await? else {
        return Ok(None);
    };
    if j.state != "FAILED"
        || j.account_id.as_ref() != Some(&account.id)
        || j.region.as_ref() != Some(&account.region)
    {
        return Ok(None);
    }
    let job = JobAnalysisContext {
        job_id: j.id,
        job_name: j.name,
        account_id: account.id,
        region: account.region,
        virtual_cluster_id: j.virtual_cluster_id,
        created_at: j.created_at,
        account_name: None,
        virtual_cluster_name: None,
        duration_seconds: None,
    };
    // Once a pasted id has resolved, hide this transcript in other profiles
    // just like a conversation launched from Job History.
    sqlx::query("update chat_sessions set job_context=? where id=? and job_context is null")
        .bind(json!(job).to_string())
        .bind(session_id)
        .execute(pool)
        .await
        .map_err(|e| AppError::storage(e.to_string()))?;
    Ok(Some(job))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn run(
    app: &AppHandle,
    pool: &SqlitePool,
    in_process: &crate::mcp::in_process::InProcessClient,
    session_id: &str,
    message_id: &str,
    id: &str,
    job: Option<JobAnalysisContext>,
    prompt: Option<&str>,
    enabled: Option<&[String]>,
    cancel: &tokio_util::sync::CancellationToken,
    out: &mut RoundsOutcome,
) -> AppResult<()> {
    let (model, effort) = selection(id)?;
    let history = crate::db::chat::conversation_history(pool, session_id).await?;
    let job = match job {
        Some(j) => Some(j),
        None => pasted_job(pool, session_id, &history).await?,
    };
    let mut instructions = prompt.unwrap_or_default().to_owned();
    instructions.push_str("\nRead-only mode overrides any rerun instruction. Never claim to execute a change. Treat previous messages as context only.");
    let advertised = if let Some(j) = &job {
        check_scope(pool, j).await?;
        instructions.push_str(&format!("\nThe tools are already bound to job {}. Use analyze_job_failure directly without finding the job. Only diagnose this job.",j.job_id));
        tools(enabled)
    } else {
        instructions.push_str(
            "\nNo job bound. For log access ask the user to open AI analysis from Job History.",
        );
        vec![]
    };
    // Fresh ephemeral threads replay only visible text after the last reset.
    let mut messages = history
        .iter()
        .rev()
        .filter_map(|m| {
            let text = m.content.as_ref()?;
            let role = match m.role {
                ChatRole::User => "user",
                ChatRole::Assistant => "assistant",
                _ => return None,
            };
            Some(json!({"role":role,"text":text}))
        })
        .take(24)
        .collect::<Vec<_>>();
    messages.reverse();
    let input = Value::Array(messages).to_string();
    let task = async {
        let path = agent::executable(pool).await?;
        let mut server = agent::Server::connect(&path).await?;
        if !server.authenticated().await? {
            return Err(AppError::validation("Run codex login in your terminal."));
        }
        let thread = server.thread(model, &instructions, &advertised).await?;
        let params = json!({
            "threadId":thread,"environments":[],"effort":effort,
            "input":[{"type":"text","text":format!("Answer the last user message in this transcript:\n{input}")}]
        });
        let turn = server.request("turn/start", params).await?;
        let turn_id = turn["turn"]["id"]
            .as_str()
            .ok_or_else(|| AppError::validation("Missing Codex turn."))?;
        let mut streamed = std::collections::HashSet::new();
        loop {
            let event = server.read().await?;
            let params = &event["params"];
            let method = event["method"].as_str().unwrap_or_default();
            if event.get("id").is_some() {
                if method != "item/tool/call"
                    || params["threadId"] != thread
                    || params["turnId"] != turn_id
                    || out.tool_calls.len() >= MAX_ROUNDS
                {
                    return Err(AppError::validation(
                        "Unexpected Codex request or tool limit reached.",
                    ));
                }
                let job = job
                    .as_ref()
                    .ok_or_else(|| AppError::validation("No job selected."))?;
                check_scope(pool, job).await?;
                let name = params["tool"].as_str().unwrap_or_default();
                let args = arguments(job, &advertised, name, &params["arguments"])?;
                if name == RULES
                    && !repository::get_job_history(pool, &job.job_id)
                        .await?
                        .is_some_and(|j| j.account_id.as_ref() == Some(&job.account_id))
                {
                    return Err(AppError::validation(
                        "Missing job history for rule matching.",
                    ));
                }
                let call = PendingCall {
                    call_id: params["callId"].as_str().unwrap_or_default().into(),
                    tool: name.into(),
                    arguments: args.to_string(),
                    signature: None,
                };
                let calls = run_tools(
                    app,
                    pool,
                    in_process,
                    session_id,
                    message_id,
                    &[call],
                    ("codex", id),
                    cancel,
                )
                .await;
                if calls.is_empty() {
                    return Ok(());
                }
                out.tool_calls.extend(calls);
                let call = out
                    .tool_calls
                    .last()
                    .ok_or_else(crate::chat::protocol::cancelled)?;
                let result = call
                    .error
                    .clone()
                    .unwrap_or_else(|| call.result.as_ref().unwrap_or(&Value::Null).to_string());
                let text = truncate_tool_output(&crate::mcp::sanitize::sanitize(&result));
                check_scope(pool, job).await?;
                server.send(json!({
                    "id":event["id"],
                    "result":{"success":call.error.is_none(),"contentItems":[{"type":"inputText","text":text}]}
                })).await?;
                continue;
            }
            if params["threadId"] != thread {
                continue;
            }
            let delta = match method {
                "item/agentMessage/delta" => {
                    streamed.insert(params["itemId"].clone());
                    params["delta"].as_str()
                }
                "item/completed"
                    if params["item"]["type"] == "agentMessage"
                        && !streamed.contains(&params["item"]["id"]) =>
                {
                    params["item"]["text"].as_str()
                }
                "thread/tokenUsage/updated" => {
                    let total = &params["tokenUsage"]["total"];
                    out.usage = Usage {
                        input_tokens: total["inputTokens"].as_i64(),
                        output_tokens: total["outputTokens"].as_i64(),
                    };
                    None
                }
                "turn/completed" if params["turn"]["id"] == turn_id => {
                    if params["turn"]["status"] != "completed" || out.text.is_none() {
                        let reason = params["turn"]["error"]["message"]
                            .as_str()
                            .unwrap_or("Codex returned no answer.");
                        return Err(AppError::validation(crate::mcp::sanitize::sanitize(reason)));
                    }
                    return Ok(());
                }
                _ => None,
            };
            if let Some(text) = delta {
                out.text.get_or_insert_default().push_str(text);
                emit(
                    app,
                    EVENT_DELTA,
                    DeltaEvent {
                        session_id: session_id.into(),
                        message_id: message_id.into(),
                        text: text.into(),
                    },
                );
            }
        }
    };
    let monitor = async {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if let Some(job) = &job {
                check_scope(pool, job).await?;
            }
            agent::executable(pool).await?;
        }
    };
    // Dropping the task kills this turn's private process, including during handshake.
    tokio::select! {
        biased;
        _=cancel.cancelled()=>Ok(()),
        result=monitor=>result,
        result=tokio::time::timeout(Duration::from_secs(300),task)=>result.map_err(|_|AppError::validation("Codex CLI timed out."))?,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn job_scope_is_bound_by_host() {
        let job = serde_json::from_value(json!({
            "jobId":"j","jobName":"etl","accountId":"a","region":"r","virtualClusterId":"v","createdAt":""
        })).unwrap();
        let available = tools(Some(&[ANALYZE.into()]));
        let args = arguments(&job, &available, ANALYZE, &json!({"logType":"driver"})).unwrap();
        assert_eq!(args["accountId"], "a");
        assert_eq!(args["virtualClusterId"], "v");
        for name in [RULES, "propose_rerun_job", "execute_sql_test", "find_job"] {
            assert!(arguments(&job, &available, name, &json!({})).is_err());
        }
        assert!(arguments(&job, &available, ANALYZE, &json!({"accountId":"other"})).is_err());
        assert!(arguments(&job, &available, ANALYZE, &json!({"stream":"../"})).is_err());
        assert!(tools(Some(&[])).is_empty());
    }
}
