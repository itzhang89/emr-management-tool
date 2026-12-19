//! The MCP server: tools + lifecycle, shared by both transports.
//!
//! One `McpTools` handler is constructed identically for the in-process client
//! (the Chat page) and the Streamable HTTP endpoint (external agents), so both
//! see the same tools with the same behaviour. Audit differs only in *where* the
//! row is written: external calls are audited here (the server is the only layer
//! that sees them), while in-process Chat calls are audited by the chat loop in
//! `session.rs`, which is the one place that knows the driving provider/model.
//! Every tool invocation — current and future — is therefore audited exactly
//! once.
//!
//! Adding a tool takes three things:
//!
//! * A doc comment written for the *model*, not for a Rust reader: rmcp turns it
//!   into the tool's description, so editing it edits a prompt.
//! * The `#[tool]` method inside the `#[tool_router]` block below, nowhere else
//!   (see the note above that block).
//! * A body that is one `run_tool` call. Timing, auditing and serialization live
//!   there, so a new tool cannot get them subtly wrong.

use std::future::Future;

use rmcp::{
    handler::server::tool::ToolCallContext,
    handler::server::wrapper::Parameters,
    model::{
        CallToolRequestParams, CallToolResult, ContentBlock, ListToolsResult, PaginatedRequestParams,
        ServerCapabilities, ServerInfo, Tool,
    },
    service::RequestContext,
    tool, tool_handler, tool_router, ErrorData, RoleServer, ServerHandler,
};
use serde::Serialize;

use crate::error::AppResult;

use super::audit;
use super::source::AppJobDataSource;
use super::tools::analyze_job_failure::{self, AnalyzeJobFailureArgs, AnalyzeJobFailureReport};
use super::tools::compare_freshness;
use super::tools::dbhub_sql;
use super::tools::glue_athena;
use super::tools::read_only as read_only_tools;
use super::tools::runbooks as runbook_tools;

// The SDK and credential store can include ARNs, account IDs and absolute
// paths in errors, including ones classified locally as validation failures.
// Only copy fixed, actionable messages from the diagnosis tools.
fn diagnosis_error(error: &crate::error::AppError) -> String {
    match error.message.as_ref() {
        "Select an AWS account first."
        | "Job not found in the active AWS account and region."
        | "AWS account or region changed during diagnosis."
        | "This job has no S3 log archive."
        | "Unknown logId for this job. List its logs again."
        | "Invalid logType or stream." => error.message.to_string(),
        message if message.starts_with("The job id ") => {
            "Provide the complete EMR on EKS Job Run ID with at least 16 lowercase letters or digits.".to_owned()
        }
        _ => format!("Failed to read job data ({})", error.code),
    }
}

/// The tool handler. Holds the app handle so every `#[tool]` can reach AWS via
/// `AppJobDataSource` (the same paths the desktop UI uses — no bridge).
pub struct McpTools {
    pub data_source: AppJobDataSource,
    /// When true (the Streamable HTTP transport), every tool call is written to
    /// the audit table here. The in-process Chat transport constructs the server
    /// with this off and lets the chat loop audit instead, so in-process calls
    /// are not double-written.
    pub audit_enabled: bool,
}

impl McpTools {
    /// For the Streamable HTTP endpoint: audit every external invocation.
    pub fn new(app: tauri::AppHandle) -> Self {
        Self {
            data_source: AppJobDataSource::new(app),
            audit_enabled: true,
        }
    }

    /// For the in-process Chat transport: the chat loop audits these calls with
    /// the provider/model that drove them, so the server stays out of the way.
    pub fn for_in_process(app: tauri::AppHandle) -> Self {
        Self {
            data_source: AppJobDataSource::new(app),
            audit_enabled: false,
        }
    }

    /// Run one tool end-to-end: time it, audit it once, hand back JSON text.
    ///
    /// `call` is the tool's own implementation, passed as a future. Futures are
    /// lazy, so building one at the call site does no work and the timer here
    /// covers the real thing. `on_error` projects an `AppError` into the tool's
    /// *own* result type, which is why the tools return `String` rather than
    /// `Result`: the calling model always receives structured JSON it can reason
    /// about — a "not found", a degraded report — instead of a transport-level
    /// error, while the audit row keeps the message in its `error` column.
    async fn run_tool<A, T>(
        &self,
        tool: &str,
        args: &A,
        call: impl Future<Output = AppResult<T>>,
        on_error: impl FnOnce(&str) -> T,
    ) -> String
    where
        A: Serialize,
        T: Serialize,
    {
        let invocation_account = if self.audit_enabled {
            match crate::db::repository::pool().await {
                Ok(pool) => audit::active_account_id(&pool).await,
                Err(_) => None,
            }
        } else {
            None
        };
        let started = std::time::Instant::now();
        let outcome = call.await;
        let duration_ms = started.elapsed().as_millis() as i64;

        let diagnosis = matches!(
            tool,
            "analyze_job_failure" | "find_job" | "list_job_log_objects" | "get_job_log_text"
        );
        let error = outcome.as_ref().err().map(|e| {
            if diagnosis {
                diagnosis_error(e)
            } else if tool == "propose_rerun_job" {
                format!("Unable to rerun the job ({}). Check Job History.", e.code)
            } else {
                e.message.to_string()
            }
        });
        let value = outcome.unwrap_or_else(|_| on_error(error.as_deref().unwrap_or_default()));
        // Serialized once, so the audit row and the wire response can never
        // disagree about what the caller was given.
        let mut result = serde_json::to_value(&value).unwrap_or_default();
        if tool == "analyze_job_failure" {
            crate::mcp::tools::etl::fit_report(&mut result, 48_000);
        }

        if self.audit_enabled {
            audit::record(
                tool,
                None,
                serde_json::to_value(args).unwrap_or_default(),
                result.clone(),
                error,
                duration_ms,
                None,
                None,
                invocation_account,
            );
        }
        serde_json::to_string(&result).unwrap_or_else(|e| format!("{{\"error\":\"{e}\"}}"))
    }
}

// --- Tools ----------------------------------------------------------------
// `#[tool_router]` scans *this* impl block and collects the `#[tool]` methods it
// finds into a generated `tool_router()`, which the `#[tool_handler]` below
// dispatches through. A `#[tool]` method written in any other impl block still
// compiles — it is simply never registered, so no client ever sees it. Keep
// every tool here.

#[tool_router]
impl McpTools {
    /// Start here with the complete Job Run ID. Resolves the active account and region locally.
    /// Returns live Spark settings, serial ETL outcomes and focused controller and driver evidence.
    #[tool(name = "analyze_job_failure")]
    async fn analyze_job_failure(
        &self,
        Parameters(args): Parameters<AnalyzeJobFailureArgs>,
    ) -> String {
        self.run_tool(
            "analyze_job_failure",
            &args,
            analyze_job_failure::run(&self.data_source, &args),
            AnalyzeJobFailureReport::unavailable,
        )
        .await
    }

    /// List the configured AWS accounts. Each entry carries only the account's
    /// display name, region, active flag and a human-readable username — never
    /// access keys, AWS account numbers, or full ARNs. Read-only.
    #[tool(name = "list_accounts")]
    async fn list_accounts(&self) -> String {
        self.run_tool(
            "list_accounts",
            // No arguments of its own; the audit row records an empty object.
            &serde_json::json!({}),
            read_only_tools::list_accounts(),
            |_| Vec::new(),
        )
        .await
    }

    /// Look up a job summary in the active AWS account and region. Optional for diagnosis.
    #[tool(name = "find_job")]
    async fn find_job(&self, Parameters(args): Parameters<read_only_tools::FindJobArgs>) -> String {
        self.run_tool(
            "find_job",
            &args,
            read_only_tools::find_job(&self.data_source, &args),
            |message| read_only_tools::FindJobResult::Missing {
                error: message.into(),
            },
        )
        .await
    }

    /// List a job's S3 log objects, driver first. Continue with offset=nextOffset when needed.
    /// Pass one of the returned logId values to get_job_log_text. Read-only.
    #[tool(name = "list_job_log_objects")]
    async fn list_job_log_objects(
        &self,
        Parameters(args): Parameters<read_only_tools::ListJobLogObjectsArgs>,
    ) -> String {
        self.run_tool(
            "list_job_log_objects",
            &args,
            read_only_tools::list_job_log_objects(&self.data_source, &args),
            |message| read_only_tools::ListJobLogObjectsResult {
                job_id: args.job_id.clone(),
                objects: Vec::new(),
                next_offset: None,
                note: Some(message.to_string()),
            },
        )
        .await
    }

    /// Read the sanitized text of one of a job's S3 log objects (from
    /// list_job_log_objects). Returns focused lines around the last keyword
    /// match, or a bounded log tail when keyword is omitted. Read-only.
    #[tool(name = "get_job_log_text")]
    async fn get_job_log_text(
        &self,
        Parameters(args): Parameters<read_only_tools::GetJobLogTextArgs>,
    ) -> String {
        self.run_tool(
            "get_job_log_text",
            &args,
            read_only_tools::get_job_log_text(&self.data_source, &args),
            |message| read_only_tools::GetJobLogTextResult {
                log_id: String::new(),
                text: String::new(),
                returned_lines: 0,
                total_lines: 0,
                noise_filtered_lines: 0,
                truncated: false,
                error: Some(message.to_string()),
            },
        )
        .await
    }

    /// List Glue Data Catalog databases in the active AWS account. Read-only.
    #[tool(name = "list_glue_databases")]
    async fn list_glue_databases(
        &self,
        Parameters(args): Parameters<glue_athena::ListGlueDatabasesArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "list_glue_databases",
            &args,
            async move {
                let app = app?;
                glue_athena::list_glue_databases(&app, &future_args).await
            },
            |_| serde_json::json!({ "databases": [], "nextToken": null }),
        )
        .await
    }

    /// List tables in one Glue database. Requires databaseName. Read-only.
    #[tool(name = "list_glue_tables")]
    async fn list_glue_tables(
        &self,
        Parameters(args): Parameters<glue_athena::ListGlueTablesArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "list_glue_tables",
            &args,
            async move {
                let app = app?;
                glue_athena::list_glue_tables(&app, &future_args).await
            },
            |_| serde_json::json!({ "tables": [], "nextToken": null }),
        )
        .await
    }

    /// Get one Glue table's schema, partition keys and storage location. Read-only.
    #[tool(name = "get_glue_table")]
    async fn get_glue_table(
        &self,
        Parameters(args): Parameters<glue_athena::GetGlueTableArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "get_glue_table",
            &args,
            async move {
                let app = app?;
                let detail = glue_athena::get_glue_table(&app, &future_args).await?;
                Ok(serde_json::to_value(detail).unwrap_or_default())
            },
            |message| {
                serde_json::json!({
                    "error": message,
                    "databaseName": args.database_name,
                    "tableName": args.table_name
                })
            },
        )
        .await
    }

    /// List Athena workgroups in the active AWS account so execute_athena_sql
    /// can pick a SQL workgroup. Read-only.
    #[tool(name = "list_athena_workgroups")]
    async fn list_athena_workgroups(&self) -> String {
        let app = self.app_handle();
        self.run_tool(
            "list_athena_workgroups",
            &serde_json::json!({}),
            async move {
                let app = app?;
                let groups = glue_athena::list_athena_workgroups(&app).await?;
                Ok(serde_json::to_value(groups).unwrap_or_default())
            },
            |_| serde_json::json!([]),
        )
        .await
    }

    /// Run ONE read-only Athena SQL statement (SELECT/SHOW/DESCRIBE/EXPLAIN)
    /// against the active account. Requires workgroup. DDL/DML is refused.
    /// Returns the first result page (default 50 rows, max 100). Read-only.
    #[tool(name = "execute_athena_sql")]
    async fn execute_athena_sql(
        &self,
        Parameters(args): Parameters<glue_athena::ExecuteAthenaSqlArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "execute_athena_sql",
            &args,
            async move {
                let app = app?;
                glue_athena::execute_athena_sql(&app, &future_args).await
            },
            |message| glue_athena::ExecuteAthenaSqlResult::refused(&args.sql, message),
        )
        .await
    }

    /// Compare row counts and optional MAX(watermark) between two AI-enabled
    /// DBHub connections (typically a source system and Yellowbrick). Read-only;
    /// table/column names must be simple identifiers. On mismatch, follow up
    /// with Glue/EMR tools and match_runbooks — do not repair data.
    #[tool(name = "compare_table_freshness")]
    async fn compare_table_freshness(
        &self,
        Parameters(args): Parameters<compare_freshness::CompareTableFreshnessArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "compare_table_freshness",
            &args,
            async move {
                let app = app?;
                compare_freshness::compare_table_freshness(&app, &future_args).await
            },
            |message| compare_freshness::CompareTableFreshnessResult::refused(message),
        )
        .await
    }

    /// Match a diagnosis context against remediation runbooks. Returns advice
    /// messages and whether an *approved* runbook would auto-rerun the EMR job.
    #[tool(name = "match_runbooks")]
    async fn match_runbooks(
        &self,
        Parameters(args): Parameters<runbook_tools::MatchRunbooksArgs>,
    ) -> String {
        self.run_tool(
            "match_runbooks",
            &args,
            runbook_tools::match_runbooks(&args),
            |_| Vec::<crate::db::runbooks::MatchedRunbook>::new(),
        )
        .await
    }

    /// Rerun an EMR job from local history when an *approved* runbook allows
    /// auto-rerun. Refuses when no approved runbook matches or the job has no
    /// stored StartJobRunRequest. This is a write action and is audited.
    #[tool(name = "propose_rerun_job")]
    async fn propose_rerun_job(
        &self,
        Parameters(args): Parameters<runbook_tools::ProposeRerunJobArgs>,
    ) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        self.run_tool(
            "propose_rerun_job",
            &args,
            async move {
                let app = app?;
                runbook_tools::propose_rerun_job(&app, &future_args).await
            },
            |message| runbook_tools::ProposeRerunJobResult::refused(message),
        )
        .await
    }
}

impl McpTools {
    /// The app handle the tools reach AWS through. The data source owns it;
    /// exposing it here lets DBHub tools reuse the same handle without a new
    /// construction path.
    fn app_handle(&self) -> AppResult<tauri::AppHandle> {
        self.data_source.app().cloned()
    }

    /// Static EMR tools plus one `execute_sql_<slug>` per AI-enabled connection
    /// in the active account.
    async fn advertised_tools(&self) -> Vec<Tool> {
        let mut tools = Self::tool_router().list_all();
        tools.extend(dbhub_sql::advertise_execute_sql_tools().await);
        tools
    }

    async fn call_execute_sql(&self, tool_name: &str, slug: &str, args: dbhub_sql::ExecuteSqlArgs) -> String {
        let app = self.app_handle();
        let future_args = args.clone();
        let future_slug = slug.to_string();
        let result = async move {
            let app = app?;
            dbhub_sql::execute_sql_by_slug(&app, &future_slug, &future_args).await
        };
        self.run_tool(tool_name, &args, result, |message| {
            dbhub_sql::SqlQueryTextResult::refused("", &args.sql, message)
        })
        .await
    }
}

#[tool_handler]
impl ServerHandler for McpTools {
    fn get_info(&self) -> ServerInfo {
        ServerInfo::new(ServerCapabilities::builder().enable_tools().build())
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let supports_cache_hints = context
            .protocol_version()
            .is_some_and(|version| version >= rmcp::model::ProtocolVersion::V_2026_07_28);
        Ok(ListToolsResult {
            result_type: Some(rmcp::model::ResultType::COMPLETE),
            tools: self.advertised_tools().await,
            meta: None,
            next_cursor: None,
            ttl_ms: supports_cache_hints.then_some(0),
            cache_scope: supports_cache_hints.then_some(rmcp::model::CacheScope::Public),
        })
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        if dbhub_sql::is_dbhub_tool_name(name) {
            // Dynamic tools are resolved at list/call time from SQLite; a sync
            // get_tool cannot await, so return a synthetic descriptor with the
            // shared schema when the name looks like one of ours.
            let schema = schemars::schema_for!(dbhub_sql::ExecuteSqlArgs);
            let value = serde_json::to_value(schema).unwrap_or_default();
            return Some(Tool::new(
                name.to_string(),
                "Run ONE read-only SQL statement against an AI-enabled DBHub connection. Read-only.",
                std::sync::Arc::new(value.as_object().cloned().unwrap_or_default()),
            ));
        }
        Self::tool_router().get(name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<rmcp::model::CallToolResponse, ErrorData> {
        if let Some(slug) = request.name.strip_prefix(dbhub_sql::EXECUTE_SQL_PREFIX) {
            let tool_name = request.name.to_string();
            let args: dbhub_sql::ExecuteSqlArgs = match request.arguments.as_ref() {
                Some(object) => serde_json::from_value(serde_json::Value::Object(object.clone()))
                    .map_err(|error| {
                        ErrorData::invalid_params(
                            format!("Invalid arguments for `{tool_name}`: {error}"),
                            None,
                        )
                    })?,
                None => {
                    return Err(ErrorData::invalid_params(
                        format!("`{tool_name}` requires a `sql` argument."),
                        None,
                    ));
                }
            };
            let text = self.call_execute_sql(&tool_name, slug, args).await;
            return Ok(CallToolResult::success(vec![ContentBlock::text(text)]).into());
        }

        let tcc = ToolCallContext::new(self, request, context);
        Self::tool_router().call(tcc).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::service::ServiceExt;

    /// `run_tool`'s failure path. When a tool's implementation errors, the caller
    /// still gets that tool's own result shape as JSON text — a structured "not
    /// found" carrying the message — rather than a protocol-level error, which is
    /// what lets the driving model reason about the failure instead of stalling.
    /// A malformed job id is the one failure `find_job` raises before reaching
    /// either the local history or AWS, which keeps the test hermetic.
    #[tokio::test]
    async fn a_failing_tool_answers_with_its_own_structured_json() {
        let (server_side, client_side) = tokio::io::duplex(64 * 1024);
        let server = tokio::spawn(async move {
            let tools = McpTools {
                data_source: AppJobDataSource::new_unavailable_for_test(),
                audit_enabled: false,
            };
            let running = tools.serve(server_side).await.expect("serve server");
            let _ = running.waiting().await;
        });
        let client = ().serve(client_side).await.expect("serve client");

        let arguments = serde_json::json!({ "jobId": "short" })
            .as_object()
            .cloned()
            .expect("arguments are an object");
        let outcome = client
            .call_tool(
                rmcp::model::CallToolRequestParams::new("find_job".to_string())
                    .with_arguments(arguments),
            )
            .await
            .expect("the call itself succeeds");

        let text = outcome
            .content
            .iter()
            .filter_map(|block| block.as_text().map(|text| text.text.as_str()))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(
            !outcome.is_error.unwrap_or(false),
            "a tool failure is a normal result, not a protocol error"
        );
        let value: serde_json::Value =
            serde_json::from_str(&text).expect("the tool answers with JSON");
        assert!(
            value["error"]
                .as_str()
                .unwrap_or_default()
                .contains("at least 16"),
            "the degraded result carries the failure message: {value}"
        );

        client.cancel().await.expect("client shuts down");
        server.await.expect("server task joins");
    }
}

#[cfg(test)]
mod diagnosis_tests {
    use super::diagnosis_error;
    use crate::error::AppError;

    #[test]
    fn aws_errors_keep_actionable_codes_without_local_profile_details() {
        let error = AppError::validation("AWS account aws-private not found at /opt/local");
        let result = diagnosis_error(&error);
        assert!(!result.contains("aws-private"));
        assert!(!result.contains("/opt/local"));
        let message = "Job not found in the active AWS account and region.";
        assert_eq!(diagnosis_error(&AppError::validation(message)), message);
    }
}
