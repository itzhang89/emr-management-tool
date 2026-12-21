import type {
  S3TransferAction,
  S3TransferDestination,
  S3TransferIssue,
  S3TransferJob,
  S3TransferRequest,
  S3TransferResolution,
  S3TransferReview,
  S3TransferStatus
} from "@/types/s3Transfer";
import { replyPreferences } from "@/services/aiPreferences";
import { normalizeStartJobPayload } from "./startJobPayload";
import { Channel, invoke as tauriInvoke } from "@tauri-apps/api/core";
import type {
  AccountTemplateVariables,
  AccountVariableImport,
  ApplicationTemplate,
  AppError,
  AwsAccount,
  AwsAccountAuthStatus,
  AwsAccountCredentialsInput,
  AwsAccountSummary,
  AwsAccountUpdateInput,
  AwsCliProfileCredentials,
  AwsCliProfileSummary,
  AwsMfaCodeResult,
  AwsSsoLoginResult,
  TestAwsAccountRequest,
  AwsCommandContext,
  AwsCredentialsInput,
  AwsIdentity,
  AwsSettings,
  HistoryProgress,
  ImportAwsCliProfileRequest,
  JobLogConfiguration,
  JobLogStreamsRequest,
  JobLogStreamsResponse,
  JobLogsResponse,
  JobLogsRequest,
  JobConfigTemplate,
  JobRunSummary,
  DashboardJobRun,
  JobHistoryFilter,
  ListVirtualClustersRequest,
  ListVirtualClustersResponse,
  ResourceTemplate,
  S3Bucket,
  S3JobLogObjectsRequest,
  S3JobLogObjectsResponse,
  S3ObjectEntry,
  S3UploadFromPathRequest,
  S3UploadPrepareResult,
  S3PrefixDeletionSummary,
  S3TextObject,
  StartJobRunRequest,
  GlueListRequest,
  GlueListDatabasesResponse,
  GlueListTablesResponse,
  GlueGetDatabaseRequest,
  GlueDatabaseDetail,
  GlueUpdateDatabaseRequest,
  GlueGetTableRequest,
  GlueTableDetail,
  GlueUpdateTableRequest,
  AthenaWorkgroup,
  StartAthenaQueryRequest,
  AthenaQueryExecution,
  AthenaQueryExecutionRequest,
  AthenaQueryResults,
  AthenaQueryResultsRequest,
  ExportAthenaQueryCsvRequest,
  AppUpdateInfo,
  PortableUpdateInfo,
  UpdateChannel,
  McpStatus,
  McpAuditEntry,
  McpToolInfo,
  RemediationRunbook,
  RemediationRunbookInput,
  AddLlmApiKeyRequest,
  AddLlmModelsRequest,
  CreateLlmProviderRequest,
  DuplicateLlmProviderRequest,
  LlmApiKey,
  LlmModelCandidate,
  LlmProvider,
  LlmProviderTestResult,
  SetLlmProviderHeadersRequest,
  UpdateLlmApiKeyRequest,
  UpdateLlmModelRequest,
  UpdateLlmProviderRequest,
  ChatAssistant,
  ChatMessage,
  ChatSession,
  CreateChatAssistantRequest,
  CreateChatSessionRequest,
  EnsureDbhubChatAssistantRequest,
  UpdateChatAssistantRequest,
  UpdateChatSessionRequest,
  RedactConfig,
  RedactRule,
  RedactTestResult,
  DbConnection,
  DbConnectionInput,
  DbConnectionTestInput,
  DbConnectionUpdateInput,
  DbConnectionFlags,
  DbTestResult,
  NetworkProfile,
  NetworkProfileInput,
  NetworkProfileTestInput,
  DbQueryResult,
  DbQueryRequest,
  DbQueryCount,
  DbQueryCountRequest,
  ParseDbSqlRequest,
  ParseDbSqlResult,
  DbCatalogEntry,
  DbColumnEntry,
  DbTableDetail,
  DbTableMetadataUpdateRequest,
  SchemaObjectKind,
  SecretSummary,
  CreateSecretInput,
  MigrateSecretInput,
  UpdateSecretInput,
  DeleteSecretInput,
  DeleteSecretResult,
  SecretValueResponse,
  GateLadderEntry,
  GateOverrides,
  GateRefusal
} from "@/types/domain";

export type InvokeFunction = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
export type UpdateProgressHandler = (percent: number) => void;

export interface WorkspaceConfig {
  assistantIds?: string[];
  name: string;
  description: string;
  instructions: string;
  extensions: string;
  ignore: string;
  priority: number;
  enabled: boolean;
  recursive: boolean;
  search: boolean;
  read: boolean;
}
export interface Workspace { id: string; root: string; config: WorkspaceConfig }
export interface WorkspaceChange {
  action: "local" | "s3" | "edit" | "remove";
  uri?: string;
  config?: WorkspaceConfig;
  id?: string;
}
export type AgentKind = "codex" | "claude";

export interface LocalAgentStatus {
  claudePaths?: { directory: string | null; settings: string | null } | null;
  providerHost?: string | null;
  path: string | null;
  enabled: boolean;
  version: string | null;
  authenticated: boolean;
  models: { id: string; efforts: string[] }[];
  error: string | null;
}

export function createTauriClient(invoke: InvokeFunction = defaultInvoke) {
  const call = <T>(command: string, request?: unknown) =>
    invoke<T>(command, request === undefined ? undefined : { request: request as Record<string, unknown> });

  const installUpdate = async (
    command: "install_app_update" | "install_portable_update",
    request: { channel: UpdateChannel } | PortableUpdateInfo,
    onProgress?: UpdateProgressHandler
  ) => {
    const progress = new Channel<number>(onProgress);
    try {
      await invoke<void>(command, { request, onProgress: progress });
    } finally {
      progress.onmessage = () => {};
    }
  };

  return {
    testAwsCredentials: (request: AwsCredentialsInput) => call<AwsIdentity>("test_aws_credentials", request),
    saveAwsCredentials: (request: AwsCredentialsInput) => call<AwsSettings>("save_aws_credentials", request),
    getAwsSettings: () => call<AwsSettings>("get_aws_settings"),
    clearAwsCredentials: () => call<AwsSettings>("clear_aws_credentials"),
    listAwsAccounts: () => call<AwsAccountSummary[]>("list_aws_accounts"),
    createAwsAccount: (request: AwsAccountCredentialsInput) => call<AwsAccount>("create_aws_account", request),
    renameAwsAccount: (request: { accountId: string; name: string }) =>
      call<AwsAccountSummary>("rename_aws_account", request),
    updateAwsAccount: (request: AwsAccountUpdateInput) => call<AwsAccountSummary>("update_aws_account", request),
    testAwsAccount: (request: TestAwsAccountRequest) => call<AwsIdentity>("test_aws_account", request),
    setActiveAwsAccount: (request: { accountId: string }) => call<AwsAccountSummary>("set_active_aws_account", request),
    deleteAwsAccount: (request: { accountId: string }) => call("delete_aws_account", request),
    listAwsCliProfiles: () => call<AwsCliProfileSummary[]>("list_aws_cli_profiles"),
    importAwsCliProfile: (request: ImportAwsCliProfileRequest) => call<AwsAccount>("import_aws_cli_profile", request),
    loadAwsCliProfile: (request: { profileName: string }) =>
      call<AwsCliProfileCredentials>("load_aws_cli_profile", request),
    getAwsAccountAuthStatus: (request: { accountId: string }) =>
      call<AwsAccountAuthStatus>("get_aws_account_auth_status", request),
    startAwsSsoLogin: (request: { accountId: string }) =>
      call<AwsSsoLoginResult>("start_aws_sso_login", request),
    cancelAwsSsoLogin: (request: { accountId: string }) => call<void>("cancel_aws_sso_login", request),
    signOutAwsSso: (request: { accountId: string }) => call<AwsAccountSummary>("sign_out_aws_sso", request),
    refreshAwsAccountSession: (request: { accountId: string }) =>
      call<AwsMfaCodeResult>("refresh_aws_account_session", request),
    submitAwsMfaCode: (request: { accountId: string; tokenCode: string }) =>
      call<AwsMfaCodeResult>("submit_aws_mfa_code", request),
    listVirtualClusters: (request: ListVirtualClustersRequest) =>
      call<ListVirtualClustersResponse>("list_virtual_clusters", request),
    listJobRuns: (request: {
      accountId?: string;
      virtualClusterId?: string;
      keyword?: string;
      createdAfterDays?: number;
      historyFilter?: JobHistoryFilter;
    }) => call<JobRunSummary[]>("list_job_runs", request),
    listDashboardJobRuns: (request: { accountId: string; virtualClusterId: string; createdAfter: string }) =>
      call<DashboardJobRun[]>("list_dashboard_job_runs", request),
    listHistorySyncProgress: () => call<HistoryProgress[]>("list_history_sync_progress"),
    syncJobRuns: (request: {
      accountId?: string;
      virtualClusterId?: string;
      createdAfterDays?: number;
    }) => call<number>("sync_job_runs", request),
    listSubmissionHistory: (request: { accountId?: string; virtualClusterId?: string }) =>
      call<JobRunSummary[]>("list_submission_history", request),
    describeJobRun: (request: { accountId?: string; id: string; virtualClusterId: string }) =>
      call<JobRunSummary>("describe_job_run", request),
    describeJobRunJson: (request: { accountId: string; id: string; virtualClusterId: string }) =>
      call<string>("describe_job_run_json", request),
    getJobLogConfiguration: (request: { accountId: string; id: string; virtualClusterId: string }) =>
      call<JobLogConfiguration>("get_job_log_configuration", request),
    startJobRun: async (request: StartJobRunRequest) =>
      call<JobRunSummary>("start_job_run", {
        accountId: request.accountId,
        templateName: request.templateName,
        payload: normalizeStartJobPayload(request)
      }),
    cancelJobRun: (request: { accountId?: string; id: string; virtualClusterId: string }) =>
      call<JobRunSummary>("cancel_job_run", request),
    listTemplates: () =>
      call<{ applicationTemplates: ApplicationTemplate[]; resourceTemplates: ResourceTemplate[] }>("list_templates"),
    createTemplate: (request: ApplicationTemplate | ResourceTemplate) => call("create_template", request),
    updateTemplate: (request: ApplicationTemplate | ResourceTemplate) => call("update_template", request),
    deleteTemplate: (request: { id: string; type: "application" | "resource" }) => call("delete_template", request),
    duplicateTemplate: (request: { id: string; type: "application" | "resource" }) => call("duplicate_template", request),
    listJobConfigTemplates: (request: { accountId: string }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("list_job_config_templates", request),
    createJobConfigTemplate: (request: { accountId: string; template: JobConfigTemplate; variableImport?: AccountVariableImport; resolveImportName?: boolean }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("create_job_config_template", request),
    updateJobConfigTemplate: (request: { accountId: string; template: JobConfigTemplate; variableImport?: AccountVariableImport }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("update_job_config_template", request),
    setJobConfigTemplateScope: (request: { accountId: string; id: string; scope: NonNullable<JobConfigTemplate["scope"]> }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("set_job_config_template_scope", request),
    deleteJobConfigTemplate: (request: { accountId: string; id: string }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("delete_job_config_template", request),
    duplicateJobConfigTemplate: (request: { accountId: string; id: string }) =>
      call<{ jobConfigTemplates: JobConfigTemplate[] }>("duplicate_job_config_template", request),
    listAccountTemplateVariables: (request: { accountId: string }) =>
      call<AccountTemplateVariables>("list_account_template_variables", request),
    saveAccountTemplateVariables: (request: { accountId: string; variables: AccountTemplateVariables }) =>
      call<AccountTemplateVariables>("save_account_template_variables", request),
    getSubmitUser: () => call<string>("get_submit_user"),
    listJobLogStreams: (request: JobLogStreamsRequest) => call<JobLogStreamsResponse>("list_job_log_streams", request),
    getJobLogs: (request: JobLogsRequest) => call<JobLogsResponse>("get_job_logs", request),
    listS3Buckets: (request: { accountId?: string } = {}) => call<S3Bucket[]>("list_s3_buckets", request),
    listS3Objects: (request: { accountId?: string; bucket: string; prefix?: string }) =>
      call<S3ObjectEntry[]>("list_s3_objects", request),
    probeS3Transfer: (request: S3TransferRequest) => call<S3TransferDestination>("probe_s3_transfer", request),
    prepareS3Transfer: (request: S3TransferRequest) => call<S3TransferReview>("prepare_s3_transfer", request),
    controlS3Transfer: (request: S3TransferJob & { action: S3TransferAction; resolution?: S3TransferResolution }) =>
      call<void>("control_s3_transfer", request),
    listS3Transfers: (accountId: string) => call<S3TransferStatus[]>("list_s3_transfers", { accountId }),
    listS3TransferIssues: (request: S3TransferJob) => call<S3TransferIssue[]>("list_s3_transfer_issues", request),
    listS3JobLogObjects: (request: S3JobLogObjectsRequest) => call<S3JobLogObjectsResponse>("list_s3_job_log_objects", request),
    getS3JobLogObject: (request: { accountId?: string; bucket: string; key: string }) =>
      call<S3TextObject>("get_s3_job_log_object", request),
    getS3TextObject: (request: { accountId?: string; bucket: string; key: string }) =>
      call<S3TextObject>("get_s3_text_object", request),
    putS3TextObject: (request: S3TextObject) => call<S3TextObject>("put_s3_text_object", request),
    uploadS3Object: (request: { accountId?: string; bucket: string; key: string; content: string }) =>
      call<S3ObjectEntry>("upload_s3_object", request),
    downloadS3Object: (request: { accountId?: string; bucket: string; key: string }) =>
      call<S3TextObject>("download_s3_object", request),
    downloadS3ObjectToDisk: (request: { bucket: string; key: string }) =>
      call<string | undefined>("download_s3_object_to_disk", request),
    prepareS3UploadFromDisk: (request: { bucket: string; prefix?: string }) =>
      call<S3UploadPrepareResult | undefined>("prepare_s3_upload_from_disk", request),
    uploadS3ObjectFromPath: (request: S3UploadFromPathRequest) =>
      call<S3ObjectEntry>("upload_s3_object_from_path", request),
    listEksReleases: () => call<string>("list_eks_releases"),
    executionRoleExists: (request: { accountId: string; arn: string }) =>
      call<boolean>("execution_role_exists", request),
    inspectS3Jar: (request: {accountId:string;bucket:string;key:string;className:string}) =>
      call<{mainClass:string|null;classFound:boolean|null}>("inspect_s3_jar",request),
    s3ObjectExists: (request: { accountId?: string; bucket: string; key: string }) =>
      call<boolean>("s3_object_exists", request),
    uploadS3ObjectFromDisk: (request: { bucket: string; prefix?: string }) =>
      call<S3ObjectEntry | undefined>("upload_s3_object_from_disk", request),
    renameS3Object: (request: { accountId?: string; bucket: string; sourceKey: string; destinationKey: string }) =>
      call<S3ObjectEntry>("rename_s3_object", request),
    saveTextFile: (request: { suggestedName: string; content: string }) =>
      call<string | undefined>("save_text_file", request),
    openTextFile: () => call<string | undefined>("open_text_file"),
    deleteS3Object: (request: { accountId?: string; bucket: string; key: string }) =>
      call("delete_s3_object", request),
    getS3IamUsername: (request: AwsCommandContext) => call<string>("get_s3_iam_username", request),
    createS3Folder: (request: { accountId?: string; bucket: string; parentPrefix?: string; folderName: string; appendAwsUsername?: boolean }) =>
      call<S3ObjectEntry>("create_s3_folder", request),
    describeS3PrefixDeletion: (request: { accountId?: string; bucket: string; key: string }) =>
      call<S3PrefixDeletionSummary>("describe_s3_prefix_deletion", request),
    deleteS3Prefix: (request: { accountId?: string; bucket: string; key: string }) =>
      call("delete_s3_prefix", request),
    listGlueDatabases: (request: GlueListRequest = {}) => call<GlueListDatabasesResponse>("list_glue_databases", request),
    listGlueTables: (request: GlueListRequest) => call<GlueListTablesResponse>("list_glue_tables", request),
    getGlueDatabase: (request: GlueGetDatabaseRequest) => call<GlueDatabaseDetail>("get_glue_database", request),
    updateGlueDatabase: (request: GlueUpdateDatabaseRequest) =>
      call<GlueDatabaseDetail>("update_glue_database", request),
    getGlueTable: (request: GlueGetTableRequest) => call<GlueTableDetail>("get_glue_table", request),
    updateGlueTable: (request: GlueUpdateTableRequest) => call<GlueTableDetail>("update_glue_table", request),
    listAthenaWorkgroups: (request: AwsCommandContext = {}) => call<AthenaWorkgroup[]>("list_athena_workgroups", request),
    startAthenaQuery: (request: StartAthenaQueryRequest) => call<AthenaQueryExecution>("start_athena_query", request),
    getAthenaQueryExecution: (request: AthenaQueryExecutionRequest) =>
      call<AthenaQueryExecution>("get_athena_query_execution", request),
    getAthenaQueryResults: (request: AthenaQueryResultsRequest) =>
      call<AthenaQueryResults>("get_athena_query_results", request),
    stopAthenaQuery: (request: AthenaQueryExecutionRequest) => call<AthenaQueryExecution>("stop_athena_query", request),
    exportAthenaQueryCsv: (request: ExportAthenaQueryCsvRequest) =>
      call<string | undefined>("export_athena_query_csv", request),
    checkAppUpdate: (channel: UpdateChannel) => call<AppUpdateInfo | null>("check_app_update", { channel }),
    installAppUpdate: (channel: UpdateChannel, onProgress?: UpdateProgressHandler) =>
      installUpdate("install_app_update", { channel }, onProgress),
    checkPortableUpdate: (channel: UpdateChannel) =>
      call<PortableUpdateInfo | null>("check_portable_update", { channel }),
    installPortableUpdate: (request: PortableUpdateInfo, onProgress?: UpdateProgressHandler) =>
      installUpdate("install_portable_update", request, onProgress),
    mcpStart: (request?: { port?: number }) => call<McpStatus>("mcp_start", request),
    mcpStop: () => call<boolean>("mcp_stop"),
    mcpStatus: () => call<McpStatus>("mcp_status"),
    auditPage: (request: { accountId: string; status?: string; hours?: number; tool?: string; source?: string; search?: string; limit: number; offset: number; anchor?: number }) =>
      call<{ entries: Omit<McpAuditEntry, "args" | "result" | "error">[]; tools: string[]; total: number; anchor: number; newer: number }>("audit_page", request),
    auditDetail: (id: string, accountId?: string) => call<McpAuditEntry | null>("audit_detail", { id, accountId }),
    listMcpTools: () => call<McpToolInfo[]>("list_mcp_tools"),
    testRemediationRule: (request: { matchRules: RemediationRunbookInput["matchRules"]; context: Record<string,string>; accountId?: string }) =>
      call<(boolean | null)[]>("test_remediation_rule",request),
    listRemediationRunbooks: () => call<RemediationRunbook[]>("list_remediation_runbooks"),
    createRemediationRunbook: (request: RemediationRunbookInput) =>
      call<RemediationRunbook>("create_remediation_runbook", request),
    updateRemediationRunbook: (id: string, request: RemediationRunbookInput) =>
      call<RemediationRunbook>("update_remediation_runbook", { id, request }),
    deleteRemediationRunbook: (id: string) => call<void>("delete_remediation_runbook", { id }),
    localAgentStatus: (agent: AgentKind, probe = false) => invoke<LocalAgentStatus>("local_agent_status", { agent, probe }),
    configureClaudePath: (directory: boolean, clear: boolean) =>
      invoke<LocalAgentStatus>("configure_claude_path", { directory, clear }),
    configureLocalAgent: (agent: AgentKind, enabled: boolean, pick = false, reset = false) =>
      invoke<LocalAgentStatus>("configure_local_agent", { agent, enabled, pick, reset }),
    workspaces: (account: string, region: string) => invoke<Workspace[]>("workspaces", { account, region }),
    changeWorkspace: (account: string, region: string, change: WorkspaceChange) =>
      invoke<Workspace[]>("change_workspace", { account, region, ...change }),
    setAssistantWorkspace: (account: string, region: string, assistant: string, id: string, selected: boolean) =>
      invoke<Workspace[]>("set_assistant_workspace", { account, region, assistant, id, selected }),
    selectWorkspaces: (account: string, region: string, session: string, ids: string[] | null) =>
      invoke<void>("select_workspaces", { account, region, session, ids }),
    workspacePreview: (account: string, region: string, id: string, path: string, line: number) =>
      invoke<{ lines: string[]; startLine: number; partial: boolean }>("workspace_preview", { account, region, id, path, line }),
    listLlmProviders: () => call<LlmProvider[]>("list_llm_providers"),
    createLlmProvider: (request: CreateLlmProviderRequest) => call<string>("create_llm_provider", request),
    updateLlmProvider: (request: UpdateLlmProviderRequest) => call<void>("update_llm_provider", request),
    /** Copies settings and models under a new name; never the API keys. */
    duplicateLlmProvider: (request: DuplicateLlmProviderRequest) =>
      call<string>("duplicate_llm_provider", request),
    deleteLlmProvider: (id: string) => call<void>("delete_llm_provider", { id }),
    /** Returns the resulting header names. Values are write-only. */
    setLlmProviderHeaders: (request: SetLlmProviderHeadersRequest) =>
      call<string[]>("set_llm_provider_headers", request),
    addLlmApiKey: (request: AddLlmApiKeyRequest) => call<string>("add_llm_api_key", request),
    updateLlmApiKey: (request: UpdateLlmApiKeyRequest) => call<void>("update_llm_api_key", request),
    deleteLlmApiKey: (id: string) => call<void>("delete_llm_api_key", { id }),
    /** Probes every key on the provider and returns them with fresh statuses. */
    probeLlmApiKeys: (providerId: string) => call<LlmApiKey[]>("probe_llm_api_keys", { providerId }),
    testLlmProvider: (providerId: string) => call<LlmProviderTestResult>("test_llm_provider", { providerId }),
    syncLlmModels: (providerId: string) => call<LlmModelCandidate[]>("sync_llm_models", { providerId }),
    addLlmModels: (request: AddLlmModelsRequest) => call<number>("add_llm_models", request),
    updateLlmModel: (request: UpdateLlmModelRequest) => call<void>("update_llm_model", request),
    deleteLlmModel: (id: string) => call<void>("delete_llm_model", { id }),
    defaultChatInstructions: (id: string) => call<string | null>("default_chat_instructions", { id }),
    listChatAssistants: () => call<ChatAssistant[]>("list_chat_assistants"),
    createChatAssistant: (request: CreateChatAssistantRequest) =>
      call<string>("create_chat_assistant", request),
    ensureDbhubChatAssistant: (request: EnsureDbhubChatAssistantRequest) =>
      call<string>("ensure_dbhub_chat_assistant", request),
    updateChatAssistant: (request: UpdateChatAssistantRequest) =>
      call<void>("update_chat_assistant", request),
    deleteChatAssistant: (id: string) => call<void>("delete_chat_assistant", { id }),
    listChatSessions: () => call<ChatSession[]>("list_chat_sessions"),
    createChatSession: (request: CreateChatSessionRequest) => call<string>("create_chat_session", request),
    updateChatSession: (request: UpdateChatSessionRequest) => call<void>("update_chat_session", request),
    deleteChatSession: (id: string) => call<void>("delete_chat_session", { id }),
    deleteAllChatSessions: () => call<number>("delete_all_chat_sessions"),
    listChatMessages: (sessionId: string) => call<ChatMessage[]>("list_chat_messages", { sessionId }),
    clearChatContext: (sessionId: string) => call<boolean>("clear_chat_context", { sessionId }),
    /**
     * Resolves when the whole exchange finishes, returning the assistant message
     * id. Progress arrives meanwhile on the CHAT_EVENTS channels.
     */
    chatSend: (sessionId: string, text: string, assistantId?: string) => call<string>("chat_send", { sessionId, text, preferences: replyPreferences(assistantId) }),
    chatCancel: (sessionId: string) => call<boolean>("chat_cancel", { sessionId }),
    deleteChatMessage: (sessionId: string, messageId: string) =>
      call<void>("delete_chat_message", { sessionId, messageId }),
    deleteChatMessagesFrom: (sessionId: string, messageId: string) =>
      call<number>("delete_chat_messages_from", { sessionId, messageId }),
    /**
     * Re-answers the asked question, optionally on a different model. Resolves
     * when the exchange finishes, streaming on the CHAT_EVENTS channels.
     */
    regenerateChatMessage: (sessionId: string, messageId: string, modelId?: string, assistantId?: string) =>
      call<string>("regenerate_chat_message", { sessionId, messageId, modelId, preferences: replyPreferences(assistantId) }),
    /** Makes one recorded answer the message's displayed version. */
    setChatMessageVersion: (sessionId: string, messageId: string, versionId: string) =>
      call<void>("set_chat_message_version", { sessionId, messageId, versionId }),
    /**
     * Replaces a past question and re-answers it. Resolves when the exchange
     * finishes, streaming on the CHAT_EVENTS channels.
     */
    updateChatMessage: (sessionId: string, messageId: string, content: string, assistantId?: string) =>
      call<string>("update_chat_message", { sessionId, messageId, content, preferences: replyPreferences(assistantId) }),
    // Configurable log desensitization rules for MCP tool output.
    redactGetConfig: () => call<RedactConfig>("redact_get_config"),
    redactSaveConfig: (rules: RedactRule[]) => call<RedactConfig>("redact_save_config", { rules }),
    redactResetDefaults: () => call<RedactConfig>("redact_reset_defaults"),
    redactTest: (text: string, rules: RedactRule[]) =>
      call<RedactTestResult>("redact_test", { text, rules }),
    // DBHub: database connections + network profiles (active-account scoped).
    listDbConnections: () => call<DbConnection[]>("list_db_connections"),
    createDbConnection: (request: DbConnectionInput) =>
      call<DbConnection>("create_db_connection", request),
    updateDbConnection: (request: DbConnectionUpdateInput) =>
      call<DbConnection>("update_db_connection", request),
    setDbConnectionFlags: (connectionId: string, request: DbConnectionFlags) =>
      call<DbConnection>("set_db_connection_flags", { connectionId, ...request }),
    // The default ladder, served rather than copied here so the rules editor
    // groups by the classifier that actually exists.
    getGateLadder: () => call<GateLadderEntry[]>("get_gate_ladder"),
    getDbGateOverrides: () => call<GateOverrides>("get_db_gate_overrides"),
    setDbGateOverrides: (overrides: GateOverrides) =>
      call<GateOverrides>("set_db_gate_overrides", { overrides }),
    listDbGateRefusals: (connectionId: string, limit?: number) =>
      call<GateRefusal[]>("list_db_gate_refusals", { connectionId, limit }),
    deleteDbConnection: (connectionId: string) =>
      call<DbConnection[]>("delete_db_connection", { connectionId }),
    testDbConnection: (connectionId: string) =>
      call<DbTestResult>("test_db_connection", { connectionId }),
    testDbConnectionDraft: (request: DbConnectionTestInput) =>
      call<DbTestResult>("test_db_connection_draft", request),
    listNetworkProfiles: () => call<NetworkProfile[]>("list_network_profiles"),
    saveNetworkProfile: (request: NetworkProfileInput) =>
      call<NetworkProfile>("save_network_profile", request),
    deleteNetworkProfile: (profileId: string) =>
      call<void>("delete_network_profile", { profileId }),
    testNetworkProfile: (profileId: string) =>
      call<DbTestResult>("test_network_profile", { profileId }),
    testNetworkProfileDraft: (request: NetworkProfileTestInput) =>
      call<DbTestResult>("test_network_profile_draft", request),
    // Read-only query execution for connection tabs (gate + read-only tx).
    runDbQuery: (request: DbQueryRequest) => call<DbQueryResult>("run_db_query", request),
    // Separate from the run: a count re-runs the statement inside COUNT(*),
    // so it is asked for on its own rather than fetched with every page.
    countDbQuery: (request: DbQueryCountRequest) =>
      call<DbQueryCount>("count_db_query", request),
    cancelDbQuery: (requestId: string) =>
      call<boolean>("cancel_db_query", { requestId }),
    parseDbSql: (request: ParseDbSqlRequest) => call<ParseDbSqlResult>("parse_db_sql", request),
    refreshDbCatalog: (connectionId: string) =>
      call<void>("refresh_db_catalog", { connectionId }),
    listDbDatabases: (connectionId: string) =>
      call<DbCatalogEntry[]>("list_db_databases", { connectionId }),
    listDbSchemas: (connectionId: string, database: string) =>
      call<DbCatalogEntry[]>("list_db_schemas", { connectionId, database }),
    listDbObjects: (
      connectionId: string,
      database: string,
      schema: string,
      kinds: SchemaObjectKind[]
    ) => call<DbCatalogEntry[]>("list_db_objects", { connectionId, database, schema, kinds }),
    listDbColumns: (connectionId: string, database: string, schema: string, table: string) =>
      call<DbColumnEntry[]>("list_db_columns", { connectionId, database, schema, table }),
    getDbTableDetail: (connectionId: string, database: string, schema: string, table: string) =>
      call<DbTableDetail>("get_db_table_detail", { connectionId, database, schema, table }),
    updateDbTableMetadata: (request: DbTableMetadataUpdateRequest) =>
      call<DbTableDetail>("update_db_table_metadata", request),
    confirmAiDbSql: (confirmationId: string) =>
      call<Record<string, unknown>>("confirm_ai_db_sql", { confirmationId }),
    dismissAiDbSql: (confirmationId: string) =>
      call<boolean>("dismiss_ai_db_sql", { confirmationId }),
    // AWS Secrets Manager (active-account scoped).
    listSecrets: () => call<SecretSummary[]>("list_secrets"),
    describeSecret: (secretId: string) => call<SecretSummary>("describe_secret", { secretId }),
    createSecret: (request: CreateSecretInput) => call<SecretSummary>("create_secret", request),
    migrateSecret: (request: MigrateSecretInput) => call<SecretSummary>("migrate_secret", request),
    updateSecret: (request: UpdateSecretInput) => call<SecretSummary>("update_secret", request),
    deleteSecret: (request: DeleteSecretInput) => call<DeleteSecretResult>("delete_secret", request),
    getSecretValue: (secretId: string) => call<SecretValueResponse>("get_secret_value", { secretId }),
    /** Rebuilds the native menu. The frontend owns the language preference. */
    setAppLanguage: (request: { language: string }) => call<void>("set_app_language", request)
  };
}

export const tauriClient = createTauriClient();

async function defaultInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return tauriInvoke<T>(command, args);
  }

  return demoModeUnavailable(command, args);
}

async function demoModeUnavailable<T>(command: string, _args?: Record<string, unknown>): Promise<T> {
  const error: AppError = {
    kind: "demo",
    code: "DemoModeUnavailable",
    message: `Command ${command} requires the Tauri desktop runtime. Start the app with npm run tauri -- dev.`,
    retryable: false
  };

  throw error;
}
