# EMR Management Tool

EMR Management Tool is a desktop GUI for submitting and managing Amazon EMR on EKS jobs. It is built with Tauri, React, and TypeScript.

## Features

- Manage named AWS accounts and import local AWS CLI profiles.
- Browse EMR virtual clusters in the selected AWS region.
- Submit EMR on EKS jobs from reusable job and resource templates.
- Preview job payloads before submission.
- View local job history and clone previous submissions.
- Read EMR job logs and browse S3 log/output files.
- Analyse job failures with an AI assistant, or expose tools to external agents over MCP (see [AI Assistant](#ai-assistant)).
- Query MySQL, PostgreSQL, and Yellowbrick databases directly — over SSH tunnels or SOCKS5 proxies — from the DBHub page (see [DBHub](#dbhub)).
- Check for application updates on supported stable releases, with an opt-in beta channel for previewing the next version.

## Install

Download the package for your operating system from GitHub Releases:

- macOS Apple Silicon: `macos-arm64` / `aarch64`
- macOS Intel: `macos-amd64` / `x64`
- Windows Installer: `.exe` (NSIS setup) or `.msi`
- Windows Portable: `*-portable.zip` (unzip to a writable directory and run without administrator rights)

### Windows Portable First Launch

1. Download and extract the `windows-amd64-portable.zip` archive into any writable folder (for example, in your user directory or a USB drive). No administrator rights are required.
2. Launch the application `.exe`.
3. Application data and AWS credentials are saved directly in a `data/` folder beside the executable. To back up or move your portable installation, simply copy or move the entire folder including `data/`.
4. If Windows SmartScreen displays an "Unknown publisher" prompt on unsigned builds, click **More info** and then **Run anyway**.

Packages built through GitHub Actions without an Apple Developer ID certificate are ad-hoc signed and not notarized. macOS may block the first launch until you explicitly allow the app.

1. Install the app, then launch it once. The app may quit immediately on first launch. This is expected.
2. Open **System Settings**.
3. Go to **Privacy & Security**.
4. Scroll to the bottom of the page. You should see the app name and a security warning.
5. Click **Allow Anyway**.
6. Launch the app again. In the permission dialog, choose **Always Allow**.

Only install packages from a trusted GitHub Release source.

### macOS Reinstall and Updates

GitHub Actions builds are ad-hoc signed and not notarized. Without an Apple Developer ID certificate, Gatekeeper may block each **newly downloaded** package until you click **Allow Anyway** again.

This applies to every package:

| Channel | App name | Bundle ID |
| --- | --- | --- |
| Stable | EMR Management Tool | `com.example.emr-management-tool` |
| Beta | EMR Management Tool | `com.example.emr-management-tool` |
| Development / beta debug packages | EMR Management Tool Dev | `com.example.emr-management-tool.development` |

A beta release ships both: the release-profile package shares the stable identity, so it replaces your stable install and can be kept current from inside the app, while the debug-profile package uses the Dev identity and installs side by side. Allow each identity once on first launch.

To avoid repeat Gatekeeper prompts on later upgrades, use **Settings → Check for Updates** in stable builds. In-app updates replace the app in place and usually do not trigger Gatekeeper again. Manual re-downloads from GitHub may still require **Allow Anyway**.

## First Use

1. Open the app.
2. Go to `Settings`.
3. Add an AWS account manually or import an AWS CLI profile.
4. Select the active account and region.
5. Open `Virtual Clusters` to confirm EMR on EKS access.
6. Open `Submit Job`, choose a template, preview the payload, and submit.

## Desktop Workspace

**Submit Job** opens by default. After a submission, open **Job History** to
track the run and use its **Logs** action to open a log tab. The job list stays
available in the first tab while you check another run. The sidebar can collapse
to leave more room for logs, SQL results, and S3 files.

Use **⌘** on macOS or **Ctrl** on Windows for these shortcuts.

| Action | Shortcut |
| --- | --- |
| Collapse or expand the sidebar | `⌘/Ctrl + /` |
| Switch AWS account | `⌘/Ctrl + E` |
| Move to the previous or next page | `⌘/Ctrl + [` or `⌘/Ctrl + ]` |
| Open the full shortcut reference | `⌘/Ctrl + Shift + /` |

## AWS Account Permissions

The app calls AWS directly through the SDK. Grant only the permissions needed for the features you use.

### Permission Matrix

| Feature | AWS service | Minimum actions |
| --- | --- | --- |
| Settings: test connection | STS | `sts:GetCallerIdentity` |
| Virtual Clusters | EMR on EKS | `emr-containers:ListVirtualClusters` |
| Submit / cancel jobs | EMR on EKS | `emr-containers:StartJobRun`, `emr-containers:CancelJobRun` |
| Job history / details | EMR on EKS | `emr-containers:ListJobRuns`, `emr-containers:DescribeJobRun` |
| Job submission (execution role) | IAM | `iam:PassRole` on the job execution role |
| Logs (CloudWatch) | CloudWatch Logs | `logs:DescribeLogStreams`, `logs:FilterLogEvents` |
| Logs (S3) | S3 | `s3:ListBucket`, `s3:GetObject` on the log bucket |
| S3 Browser (read) | S3 | `s3:ListAllMyBuckets`, `s3:ListBucket`, `s3:GetObject`, `s3:GetBucketLocation` |
| S3 Browser (edit) | S3 | `s3:PutObject`, `s3:DeleteObject` on target buckets |
| S3 Browser (folder move/rename, copy file) | S3 | `s3:GetObject` and `s3:GetObjectTagging` on the source, `s3:PutObject`, `s3:PutObjectTagging` and `s3:GetObjectTagging` on the destination, plus the S3 Browser read permissions |

Notes:

- `sts:GetCallerIdentity` is required for every account added in Settings.
- The account region in Settings must match the AWS region where your EMR virtual clusters live. Virtual Clusters and Job History both query EMR on EKS in that region.
- Job History syncs from AWS only after a virtual cluster is selected. Without a cluster, the page shows jobs submitted locally by this app.
- Job submission needs `iam:PassRole` for the execution role ARN used in the submit form. Scope it to that role and `emr-containers.amazonaws.com`.
- CloudWatch log permissions can be scoped to EMR log groups, for example `/aws/emr-containers/*`.
- S3 Browser resolves bucket region automatically. The account region in Settings should still match your EMR virtual cluster region.
- Single-file rename uses `GetObject`, `PutObject`, and `DeleteObject`. Folder rename and move use the verified transfer workflow below.
- If buckets use SSE-KMS, you may also need `kms:Decrypt` and `kms:GenerateDataKey` on the relevant KMS keys.
- Use **Help → View Logs** in the menu bar to open the local app log when troubleshooting permissions or AWS API failures.

### Example: EMR on EKS only (no S3 Browser editing)

Replace `ACCOUNT_ID`, `REGION`, and `EXECUTION_ROLE_NAME` before use.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "EmrManagementToolSts",
      "Effect": "Allow",
      "Action": "sts:GetCallerIdentity",
      "Resource": "*"
    },
    {
      "Sid": "EmrManagementToolEmrContainers",
      "Effect": "Allow",
      "Action": [
        "emr-containers:ListVirtualClusters",
        "emr-containers:ListJobRuns",
        "emr-containers:DescribeJobRun",
        "emr-containers:StartJobRun",
        "emr-containers:CancelJobRun"
      ],
      "Resource": "*"
    },
    {
      "Sid": "EmrManagementToolPassExecutionRole",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/EXECUTION_ROLE_NAME",
      "Condition": {
        "StringEquals": {
          "iam:PassedToService": "emr-containers.amazonaws.com"
        }
      }
    },
    {
      "Sid": "EmrManagementToolCloudWatchLogs",
      "Effect": "Allow",
      "Action": [
        "logs:DescribeLogStreams",
        "logs:FilterLogEvents"
      ],
      "Resource": "arn:aws:logs:REGION:ACCOUNT_ID:log-group:/aws/emr-containers/*"
    }
  ]
}
```

### Example: add read-only S3 Browser and job log buckets

Add this statement and replace `LOG_BUCKET` with your EMR log bucket name:

```json
{
  "Sid": "EmrManagementToolS3Read",
  "Effect": "Allow",
  "Action": [
    "s3:ListAllMyBuckets",
    "s3:ListBucket",
    "s3:GetObject",
    "s3:GetBucketLocation"
  ],
  "Resource": [
    "arn:aws:s3:::LOG_BUCKET",
    "arn:aws:s3:::LOG_BUCKET/*"
  ]
}
```

To browse all buckets in the account, use `"Resource": ["arn:aws:s3:::*", "arn:aws:s3:::*/*"]` instead of a single bucket.

### Example: full S3 Browser (upload, save, delete, rename)

Add write actions on the buckets you want to edit:

```json
{
  "Sid": "EmrManagementToolS3Write",
  "Effect": "Allow",
  "Action": [
    "s3:PutObject",
    "s3:DeleteObject"
  ],
  "Resource": "arn:aws:s3:::YOUR_BUCKET/*"
}
```

Single-file rename downloads the object and writes it back under a new key. It needs `s3:GetObject`, `s3:PutObject`, and `s3:DeleteObject` on the same prefix.

### Verified S3 transfers

Use the S3 Browser row menu to move or rename a folder, or to copy a file.
Folder transfers default to quick verification. S3 keeps the object content
server-side while the app checks each destination key, size and copy receipt
before deleting any source objects. Enable **Detailed verification** to also
check metadata, tags and content checksums, including streaming verification
when a full-object checksum is unavailable.

The **S3 transfers** panel shows progress and lets you continue an interrupted
task or clean up its destination copies before source deletion starts. The transfer preview lists objects and bucket
settings first. After confirmation, object-level checks run in the background
and pause for approval if the destination uses weaker encryption.

Transfers check existing destination objects by content. Identical objects are
skipped, and their source objects stay in place. A name conflict or an object
failure can pause the task for a decision. Use **Overwrite** to replace the
reviewed destination or **Skip object** to retain the source. You can apply
the decision to later conflicts of the same kind within the task.

- Folder moves and renames need `s3:DeleteObject` on the source and
  `s3:GetBucketObjectLockConfiguration` on the source Bucket. An Object Lock
  Bucket also requires `s3:GetObjectRetention` and `s3:GetObjectLegalHold`.
- Use `s3:GetObjectVersionTagging` to verify tags on versioned objects.
  To clean up destination copies, allow `s3:DeleteObject` and
  `s3:DeleteObjectVersion` on the applicable destination paths.
- Large transfers need `s3:AbortMultipartUpload` to stop incomplete uploads.
  Streaming verification of a newly archived copy may need `s3:RestoreObject`.
- For destination review, allow `s3:GetBucketVersioning`,
  `s3:GetBucketObjectLockConfiguration`, `s3:GetBucketPolicy`,
  `s3:GetBucketPolicyStatus`, `s3:GetBucketAcl`, `s3:GetBucketOwnershipControls`,
  and `s3:GetEncryptionConfiguration` on the destination Bucket. Unreadable
  settings appear as **Unknown**.
- For KMS-encrypted objects, allow `kms:Decrypt` on source keys and
  `kms:GenerateDataKey` and `kms:Decrypt` on the destination key.
  Cross-region transfers use the destination Bucket's default encryption.
- Task manifests and recovery state are stored in the local application database.
  If S3 accepts a write and the app exits before recording its response, cleanup
  leaves the unconfirmed object in place.

### Troubleshooting

- If Virtual Clusters is empty, first confirm the account region in Settings matches the region shown in the AWS console for your EMR virtual cluster.
- If Job History is empty after submitting jobs elsewhere, select the correct virtual cluster in the page header so the app can call `ListJobRuns`.
- Open **Help → View Logs** to inspect AWS API failures. The log file is stored under your local app data directory in `emr-management-tool/logs/app.log`.

## DBHub

The **DBHub** page is the entry point for every queryable data source. It has two
fixed tabs — **Overview** and **Glue Catalog** — plus one dynamic tab per
connection you pin.

**Overview** manages the active AWS account's database connections and network
profiles. Each connection card shows its routing (direct or through a named
profile). **Show as tab** pins a query workspace next to Glue Catalog.
**Allow writes** controls write access, and **Enabled for AI** exposes the
connection's SQL tool to AI Chat and the MCP endpoint. The connection form
accepts a host or URL, and **Test Connection** checks the configured route.

**Network Profiles** live in Overview too: an SSH-tunnel or SOCKS5 profile is a
saved route a connection can reference. Profiled connections are reached through
a local forward (the app binds `127.0.0.1` on a free port and relays through the
tunnel/proxy), so the SQL drivers stay identical for direct and profiled
connections.

**Connection tabs** reuse the Glue workspace layout: a catalog tree
(databases and tables read through the driver) on the left, a SQL editor and a
result grid on the right. Workspaces persist locally per account and connection —
your SQL draft, tree selection, and result-tab metadata survive switching pages
or AWS accounts; large result sets keep only their metadata with a rerun hint.

### DBHub safety rules

- **Everything is scoped to the active AWS account.** Connections, profiles,
  tabs, and local caches of one account are invisible to every other account.
- **Read-only access is enforced by the SQL gate and the database session.**
  With **Allow writes** off, the connection is read-only for users and AI.
- **AI write access follows the connection policy.** **Observer** is read-only.
  If **Allow writes** is on, **Confirm** pauses permitted writes for approval
  and **Free** allows permitted row changes without per-statement approval.
  The AI gate blocks structural changes in every mode.
- **Stored passwords are masked in the UI.** Their storage follows the
  build's [credential store](#release-channels) setting.
- **AI tools identify connections by name.** An AI-enabled connection is
  exposed as `execute_sql_<slug>`. Disabled and foreign-account connections
  are inaccessible to the tool. Renaming a connection changes its tool name.
  Queries use the connection workspace's Network Profile route.
- **Every AI-driven query is audited** in the same tool-audit table as the
  other MCP tools.

## AI Assistant

Use **AI Assistant** to open conversations, maintain runbooks and manage AI settings.

**Chat** answers questions about job failures, database analysis, daily ETL
patrol, and source↔warehouse freshness. Assistants are presets — a system prompt,
a default model, and which tools they may use — and each holds its own
conversations. Three built-ins are seeded on first run:

- **EMR failure analysis** — Job History → Analyze opens a conversation for
  the selected job run, with access to EMR logs, runbooks and enabled workspaces.
- **ETL daily patrol** — multi-tool patrol (EMR, Glue/Athena, DBHub SQL,
  `compare_table_freshness`, runbooks); call tools on demand per step.
- **Source ↔ Yellowbrick reconcile** — metadata freshness compare then attribution
  via Glue/EMR/`match_runbooks`; does **not** call `propose_rerun_job`.

Table mappings for compare are supplied in Chat (connection tool slug, tables,
watermark column) — there is no persistent mapping store yet. On mismatch the
model attributes root cause; it does not repair warehouse data.

DBHub connection workspaces open Chat under a per-connection assistant
(`DB · <connection>`), restricted to that connection's `execute_sql_<slug>`
tool, so analyses for the same database stay grouped. Every tool call the model
makes is shown as an expandable step with its arguments and result.

### Diagnosing an EMR job

Start with `analyze_job_failure` and the complete `jobId`. The tool looks up the
run in the active AWS account and region and fetches a fresh EMR description.
`find_job` is optional for a summary. The model receives selected Spark
settings and log availability. Account routing, virtual cluster IDs and log
destinations stay in the app.

- Driver analysis checks S3 stderr first, then stdout for a missing or
  incomplete ETLLogger summary. CloudWatch can supply missing evidence.
  Controller errors are reported separately. Check truncation flags before
  concluding that a log contains no errors.
- `--names` describes serial execution order. The latest ETLLogger summary
  identifies failed business jobs, their IDs and repeated runs. For business
  failures, Chat can look up `**/<failed_job_name>.sql` in authorized
  workspaces and compare explicit `stepId` markers with the driver log.
- To inspect an S3 log, use `list_job_log_objects` and pass the returned
  `logId` with `jobId` to `get_job_log_text`. Driver logs appear first. Pass
  `nextOffset` as `offset` to list another page. An optional `keyword` selects
  context around its last match. Clients using the old `s3Key` input must
  refresh their tool definitions and use `logId`.

### Workspaces and conversation history

In **AI settings → Workspaces**, add a local project folder or an S3 prefix
for the active AWS account and region. Give each folder a name, purpose and
search hints. For example, suggest looking under `resources/sql` for files
matching the job name. **Advanced settings** controls extensions, excluded
folders and priority. Search hints cannot grant permissions.

- Job History → Analyze starts with enabled folders for EMR failure analysis.
  Use the **Workspaces** menu in the composer to narrow or clear the selection.
  Other chats start with no folder access. The assistant must also have the
  corresponding tool permissions.
- Chat can list authorized roots, browse subfolders, find files by glob, search
  for literal text and read numbered lines. Try “Find `**/Main.scala` and explain
  the error at line 128.” Click a file in the tool result to preview the current
  version. Check the deployed revision before drawing conclusions.
- File listings are cached for five minutes, up to 10,000 local entries or ten
  S3 pages. Content searches check at most eight candidate files of up to 2 MiB
  each. Narrow a partial search with a path pattern. Reads default to 80 lines
  and are capped at 200. Each reply has a shared limit of 12 workspace calls
  and roughly 58,000 characters of file results. With reading disabled,
  searches return paths and line numbers only. Workspace tools cannot change
  files or run commands.
- The sidebar shows the last analysis time, engine, recorded model and job ID.
  Search by model, agent, title or job ID. Older conversations may lack a
  recorded engine or model.

In **AI settings → Local agents**, enable a locally installed Codex CLI or
Claude Code. The CLI manages authentication. Claude Code can use compatible
endpoints configured with `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` in
the same settings file. Its workspace bridge runs only for the current turn
on a private loopback port. Workspace tools are unavailable to external MCP clients.

### Runbooks and providers

**Runbooks** (AI Assistant tab) store match rules and remediation advice. An
*approved* runbook that includes an EMR rerun action allows Chat's
`propose_rerun_job` tool to auto-submit a new run from local job history
(`source_request`) or, when missing, from `describe_job_run` for sparkSubmit
jobs. A `compare_source_yellowbrick` action type remains reserved (not executed);
use the `compare_table_freshness` MCP tool from Chat instead.

**MCP tools** include EMR log analysis, per-connection `execute_sql_<slug>`,
`compare_table_freshness` (row count / MAX(watermark) lag), read-only
Glue/Athena (`list_glue_*`, `execute_athena_sql`), and runbook match/rerun.


**LLM Setting** configures providers in three levels: a provider (a name plus the
API shape, `openai` or `anthropic`), its endpoints (base URL and API key), and the
models each endpoint offers. Nothing is hardcoded, so any OpenAI-compatible
gateway works. `Sync` fetches the endpoint's model list and lets you pick which
ones to import.

**MCP Server** starts a Streamable HTTP endpoint on `127.0.0.1` for external
agents (Claude Code, Cursor, Codex, and any other MCP client), with a copyable
config per tool. **Audit** lists every tool invocation both Chat and external
agents made.

### What leaves your machine

Before this feature the app sent data to AWS and nowhere else. Chat changes that:
your messages and the tool results, including log excerpts, go to the provider you
configure. No provider is configured by default.

- **Workspace data can reach the selected model.** This includes folder names,
  hints, relative file paths, search matches and excerpts. Only authorize
  projects without secrets. Redaction is best effort. Tool history stores
  references and line numbers instead of file contents, but the answer can
  quote excerpts. Removing a folder revokes future reads and keeps previous
  answers and the original files.
- **AWS credentials** stay in the AWS SDK clients. EMR failure analysis
  excludes `list_accounts`. Other assistants with this permission can see
  account labels, local profile IDs, regions, usernames and active status.
- **Stored LLM API keys are masked in the UI.** They are stored per endpoint in
  the credential store configured for the build.
- **Log content is redacted before it leaves a tool** — ARNs, bucket names,
  account ids, IPs, and hostnames become placeholders.
- **Tool write access is scoped by policy.** EMR diagnosis and Glue/Athena are
  read-only. DBHub SQL follows the [connection policy](#dbhub-safety-rules).
  `propose_rerun_job` can submit a new EMR job run when an approved runbook
  with a rerun action matches. Tool calls appear in **Audit**.
- **The HTTP endpoint binds loopback only** and validates the `Host` header.
- **Conversations persist to the local SQLite database**, so tool output including
  log excerpts is stored on disk. Deleting a conversation or an assistant removes
  it.

## Development

See [DESIGN.md](DESIGN.md) for the Codex-inspired desktop patterns,
[Guidelines.md](Guidelines.md) for UI changes, [PROJECT.md](PROJECT.md) for
architecture, and [SECURITY.md](SECURITY.md) for reporting and security
boundaries.

Requirements:

- Node.js 22
- Rust stable
- Platform-specific Tauri prerequisites

Install dependencies:

```bash
npm ci
```

Run the app in development mode:

```bash
npm run tauri -- dev
```

Build a local package:

```bash
npm run tauri -- build
```

Build a macOS development package:

```bash
npm run tauri -- build --debug --target aarch64-apple-darwin --config src-tauri/tauri.development.conf.json
```

## Git Hooks

`npm install` sets `core.hooksPath` to `.githooks`. The `pre-push` hook runs `npm run check:secrets` against the commits about to be pushed and blocks the push if high-confidence secrets are found (AWS keys, private keys, common tokens, DB URLs with passwords).

```bash
npm run check:secrets
```

Known safe fixtures can be listed in `.secretsallowlist`. Bypass once with `git push --no-verify` only when you are sure the finding is a false positive.

## Release Channels

The Release workflow generates Chinese release notes from commit subjects. Stable tags
compare against the previous reachable stable version. Betas use the preceding beta
of the same version, falling back to the previous stable version. Manual stable builds
compare the selected commit against the latest reachable stable tag.

For Copilot summaries, add a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
from a Copilot Free account with **Copilot Requests → Read** as the Actions secret
`COPILOT_GITHUB_TOKEN`. The CLI uses the token owner's Copilot allowance. Missing
credentials, exhausted quota, or an invalid response trigger a linked commit list.
Reruns preserve existing notes. Clear the release body before rerunning the notes job
to regenerate it.

- `stable`: release build. Stable Windows and macOS releases support automatic updates when signing keys are configured.
- `beta`: release builds of the next version (`v0.2.2-beta1`, `beta2`, …), derived from the newest stable tag. Opt in with **Settings → Beta updates** to be offered them; leave it off to stay on stable releases. Each beta also publishes debug-profile packages for troubleshooting, which never self-update.
- `development`: the value local `npm run tauri -- dev` builds carry — debug build, local credential store, no automatic updates.

Credential storage is controlled at build time with `EMR_CREDENTIAL_STORE`:

- `auto`: debug and development builds use local storage. Release builds use the OS credential store when the distribution and release workflow select this mode.
- `local`: store credentials in the local app store.
- `keychain`: store credentials in the OS keychain.

Windows Portable uses local storage regardless of this setting. The release
workflow can also select local storage for packaged builds.
