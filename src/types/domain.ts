export type AwsRegion = string;

export interface AwsCredentialsInput {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: AwsRegion;
}

export interface AwsSettings {
  region: AwsRegion;
  hasSavedCredentials: boolean;
  identity?: AwsIdentity;
}

export interface AwsIdentity {
  account: string;
  arn: string;
  userId: string;
}

export type AwsAuthMethod = "accessKey" | "sso" | "mfaSession" | "assumeRole";

export type AwsAuthStatusKind = "signedIn" | "needsLogin" | "needsMfa" | "expired";

export interface AwsAccount {
  id: string;
  name: string;
  region: AwsRegion;
  authMethod?: AwsAuthMethod;
  accessKeyIdMasked: string;
  ssoStartUrl?: string;
  ssoRegion?: string;
  ssoAccountId?: string;
  ssoRoleName?: string;
  mfaSerial?: string;
  roleArn?: string;
  externalId?: string;
  roleSessionName?: string;
  sessionExpiresAt?: string;
  identity?: AwsIdentity;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AwsAccountSummary {
  id: string;
  name: string;
  region: AwsRegion;
  authMethod?: AwsAuthMethod;
  accessKeyIdMasked: string;
  ssoStartUrl?: string;
  ssoAccountId?: string;
  ssoRoleName?: string;
  mfaSerial?: string;
  roleArn?: string;
  sessionExpiresAt?: string;
  identity?: AwsIdentity;
  isActive: boolean;
}

export interface AwsAccountAuthStatus {
  accountId: string;
  authMethod: AwsAuthMethod;
  status: AwsAuthStatusKind;
  sessionExpiresAt?: string;
  message?: string;
}

export interface AwsAccountCredentialsInput {
  id?: string;
  name: string;
  authMethod?: AwsAuthMethod;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  region: AwsRegion;
  makeActive: boolean;
  ssoStartUrl?: string;
  ssoRegion?: string;
  ssoAccountId?: string;
  ssoRoleName?: string;
  mfaSerial?: string;
  roleArn?: string;
  externalId?: string;
  roleSessionName?: string;
}

export interface AwsAccountUpdateInput {
  accountId: string;
  /** Must match the existing account name; names are immutable. */
  name: string;
  region: AwsRegion;
  authMethod?: AwsAuthMethod;
  accessKeyId?: string;
  secretAccessKey?: string;
  ssoStartUrl?: string;
  ssoRegion?: string;
  ssoAccountId?: string;
  ssoRoleName?: string;
  mfaSerial?: string;
  roleArn?: string;
  externalId?: string;
  roleSessionName?: string;
}

export interface TestAwsAccountRequest {
  accountId: string;
  region: AwsRegion;
  secretAccessKey?: string;
}

export interface AwsSsoLoginResult {
  accountId: string;
  verificationUri: string;
  identity?: AwsIdentity;
  sessionExpiresAt?: string;
}

export interface AwsMfaCodeResult {
  accountId: string;
  identity: AwsIdentity;
  sessionExpiresAt: string;
}

export interface AwsCliProfileSummary {
  profileName: string;
  region?: AwsRegion;
  accessKeyIdMasked?: string;
  canImport: boolean;
  importError?: string;
}

export interface ImportAwsCliProfileRequest {
  profileName: string;
  name?: string;
  region?: AwsRegion;
  makeActive: boolean;
}

export interface AwsCliProfileCredentials {
  profileName: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region?: AwsRegion;
}

export interface AwsCommandContext {
  accountId?: string;
}

export interface VirtualCluster {
  id: string;
  name: string;
  state: "RUNNING" | "TERMINATING" | "TERMINATED" | "ARRESTED" | "UNKNOWN";
  namespace: string;
  eksClusterName: string;
  createdAt: string;
}

export interface ListVirtualClustersRequest extends AwsCommandContext {
  nextToken?: string;
  maxResults?: number;
}

export interface ListVirtualClustersResponse {
  clusters: VirtualCluster[];
  nextToken?: string;
}

export type JobState = "PENDING" | "SUBMITTED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCEL_PENDING" | "CANCELLED";

export interface JobHistoryFilter {
  states?: readonly JobState[];
  createdWithinHours?: number;
  createdAfter?: string;
  createdBefore?: string;
  exactId?: string;
}

export type DashboardJobRun = Pick<JobRunSummary, "id" | "name" | "state" | "createdAt">;

export interface JobRunDescribeJobDriver {
  type: "sparkSubmit" | "sparkSql";
  entryPoint?: string;
  entryPointArguments?: string[];
  sparkSubmitParameters?: string;
  sparkSqlParameters?: string;
}

export interface CloudWatchMonitoringConfiguration {
  logGroupName?: string;
  logStreamNamePrefix?: string;
}

export interface S3MonitoringConfiguration {
  logUri?: string;
}

export interface JobRunMonitoringConfiguration {
  persistentAppUI?: "ENABLED" | "DISABLED";
  persistentAppUi?: string; // Legacy templates
  cloudWatchMonitoringConfiguration?: CloudWatchMonitoringConfiguration;
  s3MonitoringConfiguration?: S3MonitoringConfiguration;
}

export interface JobLogConfiguration {
  name: string;
  s3LogUri: string | null;
  cloudWatchLogGroupName: string | null;
  cloudWatchLogStreamNamePrefix: string | null;
}

export interface JobRunConfigurationOverrides {
  applicationConfiguration?: unknown[];
  monitoringConfiguration?: JobRunMonitoringConfiguration;
}

export interface JobRunDescribeDetails {
  arn?: string;
  clientToken?: string;
  executionRoleArn?: string;
  releaseLabel?: string;
  createdBy?: string;
  stateDetails?: string;
  failureReason?: string;
  tags?: Record<string, string>;
  retryMaxAttempts?: number;
  retryCurrentAttemptCount?: number;
  jobDriver?: JobRunDescribeJobDriver;
  configurationOverrides?: JobRunConfigurationOverrides;
}

export interface AwsDescribedJobRun {
  id?: string;
  name?: string;
  state?: JobState;
  virtualClusterId?: string;
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
  releaseLabel?: string;
  stateDetails?: string;
  failureReason?: string;
  arn?: string;
  executionRoleArn?: string;
  createdBy?: string;
  clientToken?: string;
  jobDriver?: unknown;
  tags?: unknown;
  configurationOverrides?: unknown;
  retryPolicyConfiguration?: { maxAttempts?: number };
  retryPolicyExecution?: { currentAttemptCount?: number };
}

export interface JobRunSummary {
  id: string;
  name: string;
  state: JobState;
  accountId?: string;
  region?: string;
  virtualClusterId: string;
  virtualClusterName?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationSeconds?: number;
  sourceRequest?: StartJobRunRequest;
  describeDetails?: JobRunDescribeDetails;
}

export interface SparkResourceConfig {
  driverCores: number;
  driverMemory: string;
  executorCores: number;
  executorMemory: string;
  executorInstances: number;
}

export interface JarApplicationConfig {
  type: "jar";
  jarPath: string;
  mainClass: string;
}

export interface SubmitJobFormValues {
  name: string;
  virtualClusterId: string;
  executionRoleArn: string;
  releaseLabel: string;
  application: JarApplicationConfig;
  arguments: string[];
  resources: SparkResourceConfig;
  sparkConfig: Record<string, string>;
}

export interface StartJobRunRequest extends ResolvedJobPayload {
  accountId?: string;
  templateName?: string;
}

export type TemplateVariableType =
  | "text"
  | "number"
  | "boolean"
  | "enum"
  | "multiEnum"
  | "date"
  | "dateTime";

export interface TemplateVariableDefinition {
  name: string;
  label?: string;
  description?: string;
  type: TemplateVariableType;
  defaultValue?: string | number | boolean | string[];
  options?: string[];
  format?: string;
  required?: boolean;
}

export type JobConfigTemplateScope = "private" | "shared";
export interface AccountTemplateVariable {
  value: string;
  description?: string;
}

export type AccountTemplateVariables = Record<string, AccountTemplateVariable>;

/** The write-only merge is never persisted in the template, including shared templates. */
export interface AccountVariableImport {
  variables: AccountTemplateVariables;
  expected: AccountTemplateVariables;
}

export type JobTemplateWrite = JobConfigTemplate & { variableImport?: AccountVariableImport };

export interface JobConfigTemplate {
  id: string;
  accountId?: string;
  scope?: JobConfigTemplateScope;
  name: string;
  description?: string;
  payloadTemplate: string;
  customVariables: TemplateVariableDefinition[];
  defaultResourceTemplateId?: string;
  builtIn?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResolvedJobPayload {
  tags?: Record<string, string>;
  name: string;
  virtualClusterId: string;
  executionRoleArn: string;
  releaseLabel: string;
  jobDriver: {
    sparkSubmitJobDriver: {
      entryPoint: string;
      entryPointArguments?: string[];
      sparkSubmitParameters?: string;
    };
  };
  configurationOverrides?: JobRunConfigurationOverrides;
}

export interface TemplateResolveContext {
  virtualClusterId: string;
  submitUser: string;
  account?: Pick<AwsAccountSummary, "identity" | "region" | "ssoAccountId" | "roleArn">;
  customVariables: Record<string, string | number | boolean | string[]>;
  accountVariables?: AccountTemplateVariables;
  now?: Date;
}

export interface ApplicationTemplate {
  id: string;
  name: string;
  description: string;
  jarPath: string;
  mainClass: string;
  defaultArguments: string[];
  sparkConfig: Record<string, string>;
  resourceTemplateId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResourceTemplate {
  id: string;
  name: string;
  resources: SparkResourceConfig;
  builtIn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LogEntry {
  timestamp: string;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  streamName: string;
}

export type JobLogType = "controller" | "driver" | "executor";
export type JobLogSource = "cloudwatch" | "s3";
export type JobLogOutputStream = "stdout" | "stderr" | string;

export interface JobLogStream {
  source: "cloudwatch";
  id: string;
  label: string;
  type: JobLogType;
  container: string;
  pod: string;
  stream: JobLogOutputStream;
  cloudWatchStreamName: string;
  lastEventTimestamp?: string;
}

export interface JobLogObject {
  source: "s3";
  id: string;
  label: string;
  type: JobLogType;
  container: string;
  pod: string;
  stream: JobLogOutputStream;
  s3Key: string;
  size: number;
  lastModified?: string;
}

export interface JobLogGroup {
  label: string;
  items: Array<JobLogStream | JobLogObject>;
}

export interface JobLogTreeSection {
  type: JobLogType;
  label: string;
  groups: JobLogGroup[];
}

export interface JobLogStreamsRequest extends AwsCommandContext {
  jobId: string;
  logGroupName: string;
  streamNamePrefix: string;
  nextToken?: string;
}

export interface JobLogStreamsResponse {
  jobId: string;
  streams: JobLogStream[];
  nextToken?: string;
}

export interface JobLogsResponse {
  jobId: string;
  entries: LogEntry[];
  nextForwardToken?: string;
}

export interface JobLogsRequest extends AwsCommandContext {
  jobId: string;
  nextForwardToken?: string;
  logGroupName?: string;
  streamNamePrefix?: string;
  logStreamName?: string;
  logType?: "driver" | "executor" | "controller" | "all";
  filterPattern?: string;
  limit?: number;
}

export interface S3Bucket {
  name: string;
  createdAt?: string;
  region?: string;
}

export interface S3ObjectEntry {
  bucket: string;
  key: string;
  kind: "folder" | "file";
  size: number;
  lastModified?: string;
  etag?: string;
}

export interface S3UploadPrepareResult {
  localPath: string;
  fileName: string;
  key: string;
  bucket: string;
  totalBytes: number;
  exists: boolean;
  suggestedFileName?: string;
}

export interface S3UploadFromPathRequest {
  accountId?: string;
  bucket: string;
  key: string;
  localPath: string;
}

export interface S3TextObject {
  accountId?: string;
  bucket: string;
  key: string;
  content: string;
  etag?: string;
  contentType?: string;
  lastModified?: string;
}

export interface S3PrefixDeletionSummary {
  prefix: string;
  fileCount: number;
  folderCount: number;
  totalObjectCount: number;
  totalBytes: number;
  truncated: boolean;
}

export interface S3JobLogObjectsRequest extends AwsCommandContext {
  bucket: string;
  prefix: string;
  continuationToken?: string;
}

export interface S3JobLogObjectsResponse {
  bucket: string;
  objects: JobLogObject[];
  nextToken?: string;
}

export interface AppError {
  kind: "aws" | "storage" | "validation" | "internal" | "demo";
  code: string;
  message: string;
  service?: string;
  requestId?: string;
  retryable?: boolean;
  accountId?: string;
  /** Structured diagnostics for a failed request (e.g. an LLM call), if any. */
  details?: ChatErrorDetails;
}

/**
 * Structured diagnostics for a failed model request, shown behind the "details"
 * disclosure on an errored reply. Fields present depend on where it failed: a
 * transport failure has no HTTP status; a resolve (config) failure no request at
 * all. Bodies are truncated on the backend; the UI truncates defensively too.
 */
export interface ChatErrorDetails {
  url?: string;
  /** HTTP method, e.g. "POST". */
  method?: string;
  httpStatus?: number;
  /** The JSON body that was sent (never contains an API key — keys are headers). */
  requestBody?: unknown;
  /** What the provider returned. */
  responseBody?: string;
  /** The provider's own reported reason, when it gave one. */
  providerReason?: string;
  errorCode?: string;
  /** "http" | "stream" | "transport" | "resolve" */
  errorKind?: string;
  /** The innermost cause chain for transport/resolve failures. */
  stack?: string;
}

export interface GlueListRequest extends AwsCommandContext {
  catalogId?: string;
  databaseName?: string;
  nextToken?: string;
  maxResults?: number;
}

export interface GlueDatabase {
  name: string;
  description?: string;
  locationUri?: string;
}

export interface GlueDatabaseDetail {
  name: string;
  catalogId: string;
  description?: string;
  locationUri?: string;
  createTime?: string;
  parameters: Record<string, string>;
}

export interface GlueGetDatabaseRequest extends AwsCommandContext {
  catalogId?: string;
  databaseName: string;
}

export interface GlueUpdateDatabaseRequest extends AwsCommandContext {
  catalogId?: string;
  database: GlueDatabaseDetail;
}

export interface GlueListDatabasesResponse {
  databases: GlueDatabase[];
  nextToken?: string;
}

export interface GlueTableSummary {
  name: string;
  databaseName: string;
  tableType?: string;
  createTime?: string;
}

export interface GlueListTablesResponse {
  tables: GlueTableSummary[];
  nextToken?: string;
}

export interface GlueColumn {
  name: string;
  type: string;
  comment?: string;
}

export interface GlueTableDetail {
  name: string;
  databaseName: string;
  catalogId: string;
  description?: string;
  tableType?: string;
  owner?: string;
  createTime?: string;
  updateTime?: string;
  parameters: Record<string, string>;
  columns: GlueColumn[];
  partitionKeys: GlueColumn[];
  location?: string;
  inputFormat?: string;
  outputFormat?: string;
  serdeLibrary?: string;
  serdeParameters: Record<string, string>;
}

export interface GlueGetTableRequest extends AwsCommandContext {
  catalogId?: string;
  databaseName: string;
  tableName: string;
}

export interface GlueUpdateTableRequest extends AwsCommandContext {
  catalogId?: string;
  table: GlueTableDetail;
}

export interface AthenaWorkgroup {
  name: string;
  description?: string;
  state?: string;
  managedResultsEnabled?: boolean;
  enforceConfiguration?: boolean;
  outputLocation?: string;
  sparkEnabled?: boolean;
  effectiveEngineVersion?: string;
}

export interface StartAthenaQueryRequest extends AwsCommandContext {
  sql: string;
  database?: string;
  workgroup: string;
  outputLocation?: string;
  catalog?: string;
}

export interface AthenaQueryExecutionRequest extends AwsCommandContext {
  queryExecutionId: string;
}

export type AthenaQueryState = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED" | "UNKNOWN";

export interface AthenaQueryExecution {
  queryExecutionId: string;
  state: AthenaQueryState;
  stateChangeReason?: string;
  submissionDateTime?: string;
  completionDateTime?: string;
  dataScannedBytes?: number;
  engineExecutionTimeMs?: number;
}

export interface AthenaQueryResultsRequest extends AwsCommandContext {
  queryExecutionId: string;
  nextToken?: string;
  maxResults?: number;
}

export interface AthenaQueryResults {
  columnNames: string[];
  rows: string[][];
  nextToken?: string;
}

export interface ExportAthenaQueryCsvRequest extends AwsCommandContext {
  queryExecutionId: string;
  suggestedName: string;
}

export interface SqlHistoryEntry {
  id: string;
  sql: string;
  submittedAt: string;
}

export interface SqlFavoriteEntry {
  id: string;
  name: string;
  sql: string;
  createdAt: string;
}

export interface AthenaAccountPreferences {
  outputBasePath?: string;
  appendAwsUsername?: boolean;
  /** Saved by versions that used the local submit user. */
  appendSubmitUser?: boolean;
  lastWorkgroup?: string;
  catalogCollapsed?: boolean;
  lastDatabase?: string;
  querySettingsIntroSeen?: boolean;
  skipCreateLocationReminder?: boolean;
}

export interface PortableUpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string;
  url: string;
  signature: string;
}

/** Release channel an update check reads. The Rust side allow-lists this. */
export type UpdateChannel = "stable" | "beta";

/** Metadata for an installer-channel update, minus the download details. */
export interface AppUpdateInfo {
  version: string;
  currentVersion: string;
  notes?: string;
}

export interface McpStatus {
  running: boolean;
  mcpPort?: number | null;
  endpointUrl?: string | null;
}

/** One advertised MCP tool for the MCP Server panel. */
export interface McpToolInfo {
  name: string;
  description?: string | null;
  enabled: boolean;
  /** Placeholder until per-tool confirmation exists (`default_allow`). */
  autoApprove: string;
  isDbhub: boolean;
  /** `emr` | `dbhub` | `glue` | `runbook` */
  category: string;
}

/** One MCP tool invocation from the audit database (mcp_audit table). */
export interface McpAuditEntry {
  id: string;
  accountId?: string | null;
  timestamp: string;
  /** "success" | "error" */
  status: string;
  tool: string;
  client?: string | null;
  durationMs: number;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  error?: string | null;
  /** Provider that drove the call — only in-process Chat calls carry one. */
  providerId?: string | null;
  /** The API model id (e.g. "claude-opus-4-8") used for the Chat call. */
  modelId?: string | null;
}

/** Match rules for a remediation runbook. */
export interface RunbookMatch {
  accountIds?: string[];
  jobNameRegex?: string | null;
  errorContains?: string | null;
  currentStatusPrefix?: string | null;
  projectName?: string | null;
}

/** Runbook actions. `compareSourceYellowbrick` is reserved and not executed yet. */
export type RunbookAction =
  | { type: "advise"; message: string }
  | { type: "rerunEmrJob" }
  | { type: "compareSourceYellowbrick" };

export interface RemediationRunbook {
  id: string;
  name: string;
  enabled: boolean;
  approved: boolean;
  priority: number;
  matchRules: RunbookMatch;
  actions: RunbookAction[];
  createdAt: string;
  updatedAt: string;
}

export interface RemediationRunbookInput {
  allAccounts?: boolean;
  name: string;
  enabled?: boolean;
  approved?: boolean;
  priority?: number;
  matchRules: RunbookMatch;
  actions: RunbookAction[];
}

// --- LLM provider configuration -------------------------------------------
// Two levels: provider → model. A provider is one place to send requests —
// protocol, address, API keys, custom headers — and its models hang directly off
// it. There is no endpoint level: a second address means a second provider, and
// duplicating one makes that cheap.
//
// Secrets are never part of these types. An API key reports a masked value that
// can be replaced but not read back, and custom headers report only their names.

/**
 * Which request/response shape a provider speaks — not a vendor name. An
 * OpenAI-compatible gateway is "openai" no matter who runs it.
 */
export type LlmProtocol = "openai" | "anthropic" | "gemini";

/** Only "chat" participates in Chat's model picker. */
export type LlmModelType = "chat" | "image" | "embed";

/**
 * What a model can do. Recorded and displayed, but not yet used to shape
 * outgoing requests — the values come from user input or a gateway's guess, and
 * trimming a request by them would turn one mis-set checkbox into "the model
 * suddenly cannot call tools".
 */
export interface LlmModelCapabilities {
  reasoning: boolean;
  toolCalling: boolean;
  text: boolean;
  vision: boolean;
  audio: boolean;
  video: boolean;
}

export interface LlmModel {
  id: string;
  providerId: string;
  /** The value sent to the API, e.g. "claude-opus-4-8". */
  modelId: string;
  /** Grouping label in the model tree, shown as "group" in the UI. */
  series: string;
  displayName?: string | null;
  modelType: LlmModelType;
  capabilities: LlmModelCapabilities;
  isDefault: boolean;
  contextWindow?: number | null;
  maxInputTokens?: number | null;
  maxOutputTokens?: number | null;
  createdAt: string;
}

/**
 * Whether a stored API key is usable. "unknown" means nothing has probed it yet
 * — distinct from "unhealthy", which means something tried and was refused.
 */
export type LlmApiKeyStatus = "unknown" | "healthy" | "unhealthy";

export interface LlmApiKey {
  id: string;
  providerId: string;
  label?: string | null;
  /** e.g. "sk-••••abcd". Display only — the real key stays in the keychain. */
  masked: string;
  status: LlmApiKeyStatus;
  /** Why a probe failed, when it did. */
  statusMessage?: string | null;
  checkedAt?: string | null;
  sortOrder: number;
  createdAt: string;
}

/**
 * One place to send requests: a protocol, an address, the keys that open it, and
 * the models it offers.
 */
export interface LlmProvider {
  id: string;
  name: string;
  protocol: LlmProtocol;
  /** Empty until filled in. A provider with no address cannot be enabled. */
  baseUrl: string;
  enabled: boolean;
  /** True for a seeded preset the user has not replaced. */
  builtIn: boolean;
  /** Names of the configured custom headers; the values stay in the keychain. */
  headerNames: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  apiKeys: LlmApiKey[];
  models: LlmModel[];
}

export interface CreateLlmProviderRequest {
  baseUrl?: string;
  name: string;
  protocol?: LlmProtocol;
}

export interface UpdateLlmProviderRequest {
  id: string;
  name?: string;
  protocol?: LlmProtocol;
  baseUrl?: string;
  enabled?: boolean;
  sortOrder?: number;
}

/** Copies settings and models under a new name — never the API keys. */
export interface DuplicateLlmProviderRequest {
  id: string;
  name: string;
}

/** Omit `value` to keep the stored one — the UI cannot read it back. */
export interface LlmHeaderInput {
  name: string;
  value?: string;
}

/** Submitted as a unit: names absent from the list are removed. */
export interface SetLlmProviderHeadersRequest {
  providerId: string;
  headers: LlmHeaderInput[];
}

export interface AddLlmApiKeyRequest {
  providerId: string;
  value: string;
  label?: string;
}

export interface UpdateLlmApiKeyRequest {
  id: string;
  label?: string;
  sortOrder?: number;
}

export interface LlmProviderTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  modelCount?: number | null;
}

/** A model the provider advertises, before the user chooses to import it. */
export interface LlmModelCandidate {
  modelId: string;
  series: string;
  displayName?: string | null;
  /** Reported by Gemini's listing; null for the shapes that do not report them. */
  contextWindow?: number | null;
  maxInputTokens?: number | null;
  maxOutputTokens?: number | null;
  alreadyAdded: boolean;
}

export interface AddLlmModelInput {
  modelId: string;
  series?: string;
  displayName?: string;
  modelType?: LlmModelType;
  capabilities?: LlmModelCapabilities;
  contextWindow?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

export interface AddLlmModelsRequest {
  providerId: string;
  models: AddLlmModelInput[];
}

export interface UpdateLlmModelRequest {
  id: string;
  modelId?: string;
  series?: string;
  displayName?: string;
  modelType?: LlmModelType;
  capabilities?: LlmModelCapabilities;
  isDefault?: boolean;
  contextWindow?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

// --- Chat ------------------------------------------------------------------
// Two levels: an assistant is a preset (system prompt, default model, which
// tools it may use), and a session is one conversation with that assistant.

export interface ChatAssistant {
  id: string;
  name: string;
  systemPrompt?: string | null;
  /** `LlmModel.id`, not the API's model id. */
  defaultModelId?: string | null;
  /** null means every MCP tool is available. */
  enabledTools?: string[] | null;
  accent?: string | null;
  /** When true, replies match the language of the question. Defaults to true. */
  matchQuestionLanguage: boolean;
  sortOrder: number;
  /** The seeded "EMR failure analysis" assistant, which cannot be deleted. */
  builtIn: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JobAnalysisContext {
  jobId: string;
  jobName: string;
  accountId: string;
  region: string;
  accountName?: string | null;
  virtualClusterId: string;
  virtualClusterName?: string | null;
  createdAt: string;
  durationSeconds?: number | null;
}

export interface ChatSession {
  workspaceIds?: string[] | null;
  scopeAccount?: string | null;
  scopeRegion?: string | null;
  analyzedAt?: string | null;
  lastModel?: string | null;
  engine?: string | null;
  actual?: string | null;
  job?: JobAnalysisContext | null;
  id: string;
  assistantId: string;
  title: string;
  /** Overrides the assistant's default model for this conversation. */
  modelId?: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/**
 * "context_reset" is a real stored message, not a deletion: history stays
 * readable while the next request starts from after the marker.
 */
export type ChatRole = "user" | "assistant" | "tool" | "context_reset";

export interface ChatToolCall {
  auditId?: string | null;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  error?: string | null;
  durationMs?: number | null;
  /**
   * Opaque provider token the backend echoes back on the next request — Gemini
   * rejects a follow-up whose function calls arrive without it. Present here only
   * because it is on the wire; nothing in the UI reads it.
   */
  signature?: string | null;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  /** Monotonic within a session; the sort key. */
  seq: number;
  role: ChatRole;
  content?: string | null;
  toolCalls: ChatToolCall[];
  modelId?: string | null;
  durationMs?: number | null;
  error?: string | null;
  /** Structured diagnostics behind the error line, when the backend captured them. */
  errorDetails?: ChatErrorDetails | null;
  createdAt: string;
  /**
   * Every answer recorded for this assistant message, oldest first. Non-empty
   * only on assistant messages returned by `list_chat_messages`. Capsules in the
   * action row are built from this list; the message's own `modelId`/`content`
   * mirror whichever entry has `isActive`.
   */
  versions?: ChatMessageVersionSummary[];
}

/** One past answer for an assistant message, shown as a switchable capsule. */
export interface ChatMessageVersionSummary {
  id: string;
  /** Which model produced this version (API-facing id). */
  modelId?: string | null;
  /** Whether this is the version currently displayed. */
  isActive: boolean;
  createdAt: string;
}

export interface CreateChatAssistantRequest {
  name: string;
  systemPrompt?: string;
  defaultModelId?: string;
  enabledTools?: string[];
  accent?: string;
  /** Defaults to true when omitted. */
  matchQuestionLanguage?: boolean;
}

/** Upsert the assistant that owns Chat sessions for one DBHub connection. */
export interface EnsureDbhubChatAssistantRequest {
  connectionId: string;
  connectionName: string;
  /** MCP tool the assistant may use, e.g. execute_sql_bigdata_etl. */
  toolName: string;
}

/** Omit a field to leave it unchanged; pass `enabledTools: null` to allow all. */
export interface UpdateChatAssistantRequest {
  id: string;
  name?: string;
  systemPrompt?: string;
  defaultModelId?: string;
  enabledTools?: string[] | null;
  accent?: string;
  matchQuestionLanguage?: boolean;
  sortOrder?: number;
}

export interface CreateChatSessionRequest {
  job?: JobAnalysisContext;
  assistantId: string;
  title?: string;
  modelId?: string;
}

export interface UpdateChatSessionRequest {
  id: string;
  title?: string;
  modelId?: string;
}

// --- Chat streaming events -------------------------------------------------
// Emitted by the Rust chat loop while `chat_send` runs, so the UI streams rather
// than waiting for the whole exchange.

export interface ChatDeltaEvent {
  sessionId: string;
  messageId: string;
  text: string;
}

/** Emitted twice per tool call: once at "start", once at "end". */
export interface ChatToolEvent {
  auditId?: string | null;
  sessionId: string;
  messageId: string;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  phase: "start" | "end";
  durationMs?: number | null;
  result?: Record<string, unknown> | null;
  error?: string | null;
}

export interface ChatDoneEvent {
  sessionId: string;
  messageId: string;
  durationMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export interface ChatErrorEvent {
  sessionId: string;
  messageId: string;
  message: string;
  /** Structured diagnostics for the failed call, when the backend captured them. */
  details?: ChatErrorDetails | null;
}

/**
 * A conversation named from its first message. Arrives before the answer, so the
 * sidebar stops saying "New conversation" while the tools are still running.
 */
export interface ChatTitleEvent {
  sessionId: string;
  title: string;
}

export const CHAT_EVENTS = {
  delta: "chat:delta",
  tool: "chat:tool",
  done: "chat:done",
  error: "chat:error",
  title: "chat:title"
} as const;

// --- Configurable log desensitization (redaction) rules ---------------------

/** `"builtin"` rules are fixed engine redactions; `"custom"` are user regexes. */
export const REDACT_KIND = {
  builtin: "builtin",
  custom: "custom"
} as const;
export type RedactKind = (typeof REDACT_KIND)[keyof typeof REDACT_KIND];

/** The fixed category groups the Redaction tab renders, in display order. */
export const REDACT_CATEGORIES = ["secret", "pii", "network", "custom"] as const;
export type RedactCategory = (typeof REDACT_CATEGORIES)[number];

export interface RedactRule {
  /** Stable slug for built-ins (`arn`, `s3-bucket`, …); uuid for custom rules. */
  id: string;
  name: string;
  category: RedactCategory;
  /** Regex source. Built-ins carry none (their mask is an engine implementation). */
  pattern?: string;
  /** `__MASK_ALL__`, `__KEEP_HEAD_TAIL_<a>_<b>__`, or a literal. Custom only. */
  replacement?: string;
  /** Optional text used for the row's inline before→after preview. */
  sample?: string;
  enabled: boolean;
  kind: RedactKind;
  sortOrder: number;
}

export interface RedactConfig {
  rules: RedactRule[];
}

/** The local rule set a custom rule is tested against, mirroring `/api/test`. */
export interface RedactTestResult {
  masked: string;
  count: number;
  /** Rule display names (de-duplicated) that masked at least one span. */
  hits: string[];
}

// --- DBHub: database connections and network profiles ----------------------

/** What wire protocol a connection speaks. Yellowbrick rides Postgres wire. */
export type DbConnectionKind = "mysql" | "postgres" | "yellowbrick" | "sqlserver";

/** How a connection authenticates — local keychain or AWS Secrets Manager. */
export type DbAuthMode = "manual" | "aws_secret";

/**
 * How far the AI tools may go on a connection, once it is enabled for them.
 *
 * The field name is narrower than what it holds — `free` is not read-only.
 * `observer` refuses writes; `confirm` parks them for a one-click run in chat;
 * `free` runs row changes the human gate would allow (DDL stays refused).
 * Without `allowWrites`, every mode collapses to observer.
 */
export type DbReadOnlyPolicy = "observer" | "confirm" | "free";

/**
 * What a statement *is*, independent of who may run it. Ordered by severity:
 * a run of statements is only as free as its strictest one.
 */
export type StatementTier = "free" | "confirm" | "refuse";

/**
 * A connection's own changes to the ladder, keyed by a verb (`TRUNCATE`) or by
 * the name of a routine (`sp_rebuild_index`, or a glob like `etl_*`).
 *
 * How a key is matched is the gate's business and it is deliberately narrow: an
 * override is the one thing that can *loosen* the ladder. A verb key applies
 * only when that verb decided the tier, and a name key only to a routine call —
 * so `sp_x: free` says "calling this is fine", never "this name is safe to write
 * anywhere".
 */
export type GateOverrides = Record<string, StatementTier>;

/** One rung of the default ladder, as the classifier itself reports it. */
export interface GateLadderEntry {
  verb: string;
  tier: StatementTier;
}

/**
 * One statement the gate refused on a connection, grouped by shape.
 *
 * `sql` is the *masked* statement — literals blanked — so two runs differing
 * only in values are one row with `hits` counted. Everything a rule can be
 * built from (the verb, the routine name) is code and survives.
 */
export interface GateRefusal {
  statementKey: string;
  sql: string;
  tier: StatementTier;
  matched: string;
  actor: "human" | "ai";
  hits: number;
  lastAt: string;
}

/** A saved database connection, bound to the active AWS account. */
export interface DbConnection {
  id: string;
  accountId: string;
  kind: DbConnectionKind;
  name: string;
  host: string;
  port: number;
  database?: string;
  username: string;
  networkProfileId?: string;
  /** Show this connection as its own query tab next to Glue Catalog. */
  showAsTab: boolean;
  /** Register the read-only SQL tool for this connection into the AI Chat. */
  enabledForAi: boolean;
  /** This connection's own changes to the statement ladder, if it has any. */
  gateOverrides: GateOverrides;
  aiReadOnlyPolicy: DbReadOnlyPolicy;
  /**
   * Whether queries typed in this connection's own workspace may write.
   *
   * The read-only promise exists to bound what the AI can do, and the AI paths
   * ignore this flag. This is the human's escape hatch — off by default.
   */
  allowWrites: boolean;
  authMode: DbAuthMode;
  /** Bound Secrets Manager ARN when authMode is aws_secret. */
  secretArn?: string;
  /** Display cache for the bound secret; dial uses secretArn. */
  secretName?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** Creation body; the password is optional and lands in the secrets store. */
export interface DbConnectionInput {
  kind: DbConnectionKind;
  name: string;
  host: string;
  port: number;
  database?: string;
  username: string;
  networkProfileId?: string;
  showAsTab?: boolean;
  enabledForAi?: boolean;
  aiReadOnlyPolicy?: DbReadOnlyPolicy;
  sortOrder?: number;
  password?: string;
  authMode?: DbAuthMode;
  secretArn?: string;
  secretName?: string;
}

/** Patch body — absent fields keep their stored values. */
export interface DbConnectionUpdateInput extends Partial<Omit<DbConnectionInput, "kind">> {
  id: string;
}

/**
 * A probe of values the dialog has not saved. Nothing is written: Test is a
 * read-only act as far as the user is concerned. `id` is set when editing, so
 * a blank password field can fall back to the stored secret.
 */
export interface DbConnectionTestInput {
  id?: string;
  kind: DbConnectionKind;
  host: string;
  port: number;
  database?: string;
  username: string;
  networkProfileId?: string;
  password?: string;
  authMode?: DbAuthMode;
  secretArn?: string;
}

/** Overview-card switches; absent fields stay untouched. */
export interface DbConnectionFlags {
  showAsTab?: boolean;
  enabledForAi?: boolean;
  aiReadOnlyPolicy?: DbReadOnlyPolicy;
  /**
   * Replace this connection's own rules. An empty object clears them back to
   * the default ladder; absent leaves them as they are.
   */
  gateOverrides?: GateOverrides;
  allowWrites?: boolean;
}

/** One tag on an AWS Secrets Manager secret. */
export interface SecretTag {
  key: string;
  value: string;
}

/** List/describe projection — never includes SecretString. */
export interface SecretSummary {
  name: string;
  arn: string;
  description?: string;
  tags: SecretTag[];
  lastChangedDate?: string;
}

export interface CreateSecretInput {
  name: string;
  description?: string;
  secretString: string;
  tags?: SecretTag[];
  autoTag?: boolean;
}

export interface MigrateSecretInput {
  secretId: string;
  name: string;
  accountId: string;
  region: string;
}

export interface UpdateSecretInput {
  secretId: string;
  secretString: string;
  description?: string;
  autoTag?: boolean;
}

export interface DeleteSecretInput {
  secretId: string;
  accountId?: string;
  region?: string;
  /** Recovery window in days (7–30). Defaults to 7. */
  recoveryWindowInDays?: number;
}

export interface DeleteSecretResult {
  name: string;
  arn: string;
  deletionDate?: string;
}

export interface SecretValueResponse {
  value: string;
}

/** Transport details of one network profile (tagged union on `type`). */
export type NetworkTransport =
  | {
      type: "ssh-tunnel";
      host: string;
      port: number;
      username: string;
      /**
       * `password` | `private-key` | `ssh-config`. In ssh-config mode `host`
       * is the ~/.ssh/config alias and the other fields are ignored.
       */
      authMethod: string;
      /** Absolute path to the key file (private-key mode). */
      privateKeyPath?: string;
      /** Mirrored flag — the secret itself never crosses to the WebView. */
      credentialsSaved: boolean;
    }
  | {
      type: "socks5";
      host: string;
      port: number;
      username?: string;
      credentialsSaved: boolean;
    };

/** The SSH auth methods, for the profile form's dropdown. */
export const SSH_AUTH_METHODS = [
  { value: "password", label: "Password" },
  { value: "private-key", label: "Private key file" },
  { value: "ssh-config", label: "SSH config alias" }
] as const;

/** A saved SSH-tunnel or SOCKS5 profile, also account-bound. */
export interface NetworkProfile {
  id: string;
  accountId: string;
  name: string;
  transport: NetworkTransport;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Create/update body; `id` present = update. Secret travels separately. */
export interface NetworkProfileInput {
  id?: string;
  name: string;
  transport: NetworkTransport;
  enabled?: boolean;
  secret?: string;
}

/**
 * A probe of a profile the dialog has not saved. Same rule as
 * `DbConnectionTestInput`: Test writes nothing. `id` is set when editing, so a
 * blank secret field can fall back to the stored one.
 */
export interface NetworkProfileTestInput {
  id?: string;
  transport: NetworkTransport;
  secret?: string;
}

/** Handshake-only connectivity probe result. */
export interface DbTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

/** One row page of a read-only query run. Rows are JSON objects keyed by column. */
export interface DbQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  durationMs: number;
  /** Rows skipped to reach this page. */
  offset: number;
  /** Where the next page starts, when the backend says there is one. */
  nextOffset?: number | null;
  /**
   * Whether this statement can be read a page at a time at all. Said on the
   * first page so "load more" appears only where it would work.
   */
  pageable: boolean;
  /** Whether this run may have changed what the catalog tree lists. */
  catalogChanged: boolean;
}

/** Body of the query-tab SQL run. */
export interface DbQueryRequest {
  connectionId: string;
  sql: string;
  maxRows?: number;
  /** Rows to skip — non-zero asks for the next page of the same statement. */
  offset?: number;
  /** This run's handle, so the stop button can name it. */
  requestId?: string;
  /**
   * Set when this statement has already been put to the reader and they said
   * yes. Absent means the gate decides as it always does, so a caller that does
   * not know about confirmations cannot skip one by forgetting the field.
   */
  confirmed?: boolean;
}

/**
 * Asks how many rows a statement would return.
 *
 * Its own request rather than a flag on the run: the count re-runs the whole
 * statement inside a `COUNT(*)`, which on a warehouse costs what running it
 * costs, so it is a thing the user asks for and not a thing a run does.
 */
export interface DbQueryCountRequest {
  connectionId: string;
  sql: string;
}

/** One statement's total row count, and what counting it cost. */
export interface DbQueryCount {
  count: number;
  durationMs: number;
}

/**
 * Ask Rust to split a SQL script (and optionally resolve the caret).
 * Offsets are CodeMirror UTF-16 document positions.
 */
export interface ParseDbSqlRequest {
  sql: string;
  /** Connection kind name (`mysql`, `postgres`, …); omit for generic. */
  dialect?: string;
  offset?: number;
}

export interface ParsedDbSqlStatement {
  start: number;
  end: number;
  text: string;
  parseOk: boolean;
  parseError?: string;
  /** First named relation from the AST — preferred Result-tab title. */
  primaryTable?: string;
}

export interface ParseDbSqlResult {
  statements: ParsedDbSqlStatement[];
  /** Index into `statements` for the caret, when an offset was supplied. */
  atOffset?: number;
}

/** One column of a relation — what editor completion resolves. */
export interface DbColumnEntry {
  name: string;
  dataType?: string;
}

/** One column in the DBHub table-metadata pane. */
export interface DbTableColumn {
  name: string;
  dataType: string;
  nullable?: boolean;
  defaultValue?: string;
  comment?: string;
  ordinal?: number;
  columnKey?: string;
  extra?: string;
}

export interface DbTableIndex {
  name: string;
  columns: string[];
  unique: boolean;
  indexType?: string;
}

/** Full relation metadata for the workspace metadata tab. */
export interface DbTableDetail {
  database: string;
  schema?: string;
  name: string;
  objectKind?: SchemaObjectKind;
  tableType?: string;
  engine?: string;
  collation?: string;
  comment?: string;
  rowEstimate?: number;
  dataLength?: number;
  createTime?: string;
  updateTime?: string;
  columns: DbTableColumn[];
  indexes: DbTableIndex[];
  ddl?: string;
  properties: Record<string, string>;
}

export interface DbTableMetadataUpdateRequest {
  connectionId: string;
  database: string;
  schema?: string;
  table: string;
  comment?: string | null;
  columnComments: Array<{ name: string; comment?: string | null }>;
}

/** One entry of the workspace catalog tree (database or table). */
/**
 * What a schema can hold. A fixed set rather than each engine's own spelling
 * — MySQL says `BASE TABLE` and Postgres says `FOREIGN`, and the tree should
 * not have to know either.
 */
export type SchemaObjectKind =
  | "table"
  | "view"
  | "foreign-table"
  | "materialized-view"
  | "procedure"
  | "function"
  | "event";

export interface DbCatalogEntry {
  name: string;
  /** Absent for databases and schemas, which are levels rather than objects. */
  kind?: SchemaObjectKind;
}



export interface HistoryProgress {
  accountId: string;
  region: string;
  virtualClusterId: string;
  // AWS scan boundaries are seconds. UI timers use epoch milliseconds.
  target: { start: number; end: number };
  coverage: [number, number][];
  pendingSeconds: number;
  current: { start: number; end: number } | null;
  processed: number;
  startedAt: number;
  retryAt: number | null;
  status: "scanning" | "waiting" | "queued" | "finished" | "removed" | "failed" | "complete";
  revision: number;
}
