pub mod app_updater;
pub mod aws;
pub mod chat;
pub mod commands;
pub mod db;
pub mod diagnostics;
pub mod distribution;
pub mod emr_log_path;
pub mod error;
pub mod mcp;
pub mod menu;
pub mod models;
pub mod portable_updater;
pub mod secrets;
pub mod state;
pub mod update_channel;
mod update_progress;

use state::AppState;

#[cfg(desktop)]
use tauri::Emitter;
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const SHORTCUTS_HELP_ACCELERATOR: &str = "CmdOrCtrl+Shift+/";

#[cfg(desktop)]
fn emit_to_frontend(app: &tauri::AppHandle, event: &str) {
    let _ = app.emit(event, ());
}

pub fn run() {
    diagnostics::install_panic_hook();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::credentials::test_aws_credentials,
            commands::credentials::save_aws_credentials,
            commands::credentials::get_aws_settings,
            commands::credentials::clear_aws_credentials,
            commands::credentials::list_aws_accounts,
            commands::credentials::create_aws_account,
            commands::credentials::rename_aws_account,
            commands::credentials::update_aws_account,
            commands::credentials::test_aws_account,
            commands::credentials::set_active_aws_account,
            commands::credentials::delete_aws_account,
            commands::credentials::clear_aws_account_credentials,
            commands::credentials::list_aws_cli_profiles,
            commands::credentials::import_aws_cli_profile,
            commands::credentials::load_aws_cli_profile,
            commands::credentials::get_aws_account_auth_status,
            commands::credentials::start_aws_sso_login,
            commands::credentials::cancel_aws_sso_login,
            commands::credentials::sign_out_aws_sso,
            commands::credentials::refresh_aws_account_session,
            commands::credentials::submit_aws_mfa_code,
            commands::emr::list_virtual_clusters,
            commands::emr::list_job_runs,
            commands::emr::list_dashboard_job_runs,
            commands::emr_job_sync::list_history_sync_progress,
            commands::emr::list_submission_history,
            commands::emr::describe_job_run,
            commands::emr::describe_job_run_json,
            commands::emr::get_job_log_configuration,
            commands::emr::list_eks_releases,
            commands::emr::execution_role_exists,
            commands::emr::start_job_run,
            commands::emr::cancel_job_run,
            commands::templates::list_templates,
            commands::templates::create_template,
            commands::templates::update_template,
            commands::templates::delete_template,
            commands::templates::duplicate_template,
            commands::job_config_templates::list_job_config_templates,
            commands::job_config_templates::create_job_config_template,
            commands::job_config_templates::update_job_config_template,
            commands::job_config_templates::set_job_config_template_scope,
            commands::job_config_templates::delete_job_config_template,
            commands::job_config_templates::duplicate_job_config_template,
            commands::job_config_templates::list_account_template_variables,
            commands::job_config_templates::save_account_template_variables,
            commands::system::get_submit_user,
            commands::logs::list_job_log_streams,
            commands::logs::get_job_logs,
            commands::s3::list_s3_buckets,
            commands::s3::list_s3_objects,
            commands::s3::list_s3_job_log_objects,
            commands::s3::get_s3_job_log_object,
            commands::s3::get_s3_text_object,
            commands::s3::put_s3_text_object,
            commands::s3::upload_s3_object,
            commands::s3::prepare_s3_upload_from_disk,
            commands::s3::upload_s3_object_from_path,
            commands::s3::s3_object_exists,
            commands::jar::inspect_s3_jar,
            commands::s3::upload_s3_object_from_disk,
            commands::s3::download_s3_object,
            commands::s3::download_s3_object_to_disk,
            commands::s3::rename_s3_object,
            commands::s3::delete_s3_object,
            commands::s3::get_s3_iam_username,
            commands::s3::create_s3_folder,
            commands::s3::describe_s3_prefix_deletion,
            commands::s3::delete_s3_prefix,
            commands::s3_transfer::probe_s3_transfer,
            commands::s3_transfer::prepare_s3_transfer,
            commands::s3_transfer::list_s3_transfers,
            commands::s3_transfer::list_s3_transfer_issues,
            commands::s3_transfer::control_s3_transfer,
            commands::secrets_manager::list_secrets,
            commands::secrets_manager::describe_secret,
            commands::secrets_manager::create_secret,
            commands::secrets_manager::migrate_secret,
            commands::secrets_manager::update_secret,
            commands::secrets_manager::delete_secret,
            commands::secrets_manager::get_secret_value,
            commands::glue::list_glue_databases,
            commands::glue::list_glue_tables,
            commands::glue::get_glue_database,
            commands::glue::update_glue_database,
            commands::glue::get_glue_table,
            commands::glue::update_glue_table,
            commands::athena::list_athena_workgroups,
            commands::athena::start_athena_query,
            commands::athena::get_athena_query_execution,
            commands::athena::get_athena_query_results,
            commands::athena::stop_athena_query,
            commands::athena::export_athena_query_csv,
            commands::files::save_text_file,
            commands::files::open_text_file,
            commands::diagnostics::get_app_log_path,
            commands::diagnostics::open_app_log,
            commands::updater::check_app_update,
            commands::updater::install_app_update,
            commands::updater::check_portable_update,
            commands::updater::install_portable_update,
            commands::mcp::mcp_start,
            commands::mcp::mcp_stop,
            commands::mcp::mcp_status,
            commands::mcp::audit_page,
            commands::mcp::audit_detail,
            commands::mcp::list_mcp_tools,
            commands::runbooks::test_remediation_rule,
            commands::runbooks::list_remediation_runbooks,
            commands::runbooks::create_remediation_runbook,
            commands::runbooks::update_remediation_runbook,
            commands::runbooks::delete_remediation_runbook,
            commands::llm::list_llm_providers,
            commands::llm::create_llm_provider,
            commands::llm::update_llm_provider,
            commands::llm::duplicate_llm_provider,
            commands::llm::delete_llm_provider,
            commands::llm::set_llm_provider_headers,
            commands::llm::add_llm_api_key,
            commands::llm::update_llm_api_key,
            commands::llm::delete_llm_api_key,
            commands::llm::probe_llm_api_keys,
            commands::llm::test_llm_provider,
            commands::llm::sync_llm_models,
            commands::llm::add_llm_models,
            commands::llm::update_llm_model,
            commands::llm::delete_llm_model,
            chat::agent::source::workspaces,
            chat::agent::source::change_workspace,
            chat::agent::source::select_workspaces,
            chat::agent::source::set_assistant_workspace,
            chat::agent::source::workspace_preview,
            chat::agent::configure_claude_path,
            chat::agent::local_agent_status,
            chat::agent::configure_local_agent,
            commands::chat::default_chat_instructions,
            commands::chat::list_chat_assistants,
            commands::chat::create_chat_assistant,
            commands::chat::ensure_dbhub_chat_assistant,
            commands::chat::update_chat_assistant,
            commands::chat::delete_chat_assistant,
            commands::chat::list_chat_sessions,
            commands::chat::create_chat_session,
            commands::chat::update_chat_session,
            commands::chat::delete_chat_session,
            commands::chat::delete_all_chat_sessions,
            commands::chat::list_chat_messages,
            commands::chat::clear_chat_context,
            commands::chat::chat_send,
            commands::chat::chat_cancel,
            commands::chat::delete_chat_message,
            commands::chat::delete_chat_messages_from,
            commands::chat::regenerate_chat_message,
            commands::chat::set_chat_message_version,
            commands::chat::update_chat_message,
            commands::redact::redact_get_config,
            commands::redact::redact_save_config,
            commands::redact::redact_reset_defaults,
            commands::redact::redact_test,
            commands::dbhub::list_db_connections,
            commands::dbhub::create_db_connection,
            commands::dbhub::update_db_connection,
            commands::dbhub::set_db_connection_flags,
            commands::dbhub::get_gate_ladder,
            commands::dbhub::get_db_gate_overrides,
            commands::dbhub::set_db_gate_overrides,
            commands::dbhub::list_db_gate_refusals,
            commands::dbhub::delete_db_connection,
            commands::dbhub::test_db_connection,
            commands::dbhub::test_db_connection_draft,
            commands::dbhub::list_network_profiles,
            commands::dbhub::save_network_profile,
            commands::dbhub::delete_network_profile,
            commands::dbhub::test_network_profile,
            commands::dbhub::test_network_profile_draft,
            commands::dbhub::run_db_query,
            commands::dbhub::count_db_query,
            commands::dbhub::cancel_db_query,
            commands::dbhub::parse_db_sql,
            commands::dbhub::list_db_databases,
            commands::dbhub::list_db_schemas,
            commands::dbhub::list_db_objects,
            commands::dbhub::list_db_columns,
            commands::dbhub::get_db_table_detail,
            commands::dbhub::update_db_table_metadata,
            commands::dbhub::confirm_ai_db_sql,
            commands::dbhub::dismiss_ai_db_sql,
            commands::dbhub::refresh_db_catalog,
            commands::appearance::set_app_language,
        ]);

    #[cfg(desktop)]
    {
        builder = builder
            .setup(|app| {
                diagnostics::init_file_logger()?;
                // Load persisted redaction rules into the engine as soon as the
                // DB is ready, so a previously disabled built-in stays disabled
                // after a restart.
                commands::redact::prime();
                if let Err(error) = secrets::migrate_legacy_credential_store(app.handle()) {
                    diagnostics::append_log_line(
                        "WARN",
                        &format!("Failed to migrate the legacy credential store: {error}"),
                    );
                }
                commands::emr_job_sync::start(app.handle().clone());
                if distribution::is_portable() {
                    if let Ok(exe) = std::env::current_exe() {
                        if let Some(parent) = exe.parent() {
                            portable_updater::cleanup_old_executables(parent);
                        }
                    }
                }
                // Built in English and rebuilt by `set_app_language` once the
                // frontend resolves the stored preference, which Rust cannot read.
                let menu =
                    crate::menu::build_menu(app.handle(), crate::menu::AppLanguage::En)?;
                app.set_menu(menu)?;

                app.global_shortcut().on_shortcut(
                    SHORTCUTS_HELP_ACCELERATOR,
                    |app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            emit_to_frontend(app, "help:show-shortcuts");
                        }
                    },
                )?;

                Ok(())
            })
            .on_menu_event(|app, event| {
                if event.id() == "view_logs" {
                    if let Err(error) = diagnostics::open_app_log() {
                        diagnostics::append_log_line(
                            "ERROR",
                            &format!("Failed to open app log from menu: {error}"),
                        );
                    }
                } else if event.id() == "show_shortcuts" {
                    emit_to_frontend(app, "help:show-shortcuts");
                } else if event.id() == "show_about" {
                    emit_to_frontend(app, "help:show-about");
                }
            });
    }

    #[cfg(not(desktop))]
    {
        builder = builder.setup(|_app| {
            diagnostics::init_file_logger()?;
            Ok(())
        });
    }

    builder
        .run(tauri::generate_context!())
        .expect("error while running EMR Management Tool");
}
