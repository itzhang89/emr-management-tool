# Security Policy

## Reporting a vulnerability

Use the repository's private advisory form when **Report a vulnerability** is
available. If the option is absent, open an issue asking the maintainers for a
private security contact and share only the contact request publicly.
[GitHub Advisories](https://github.com/itzhang89/emr-management-tool/security/advisories) ·
[GitHub reporting instructions](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

Include the app version and channel, operating system, affected feature,
observed behavior, and impact in the private report. Use sanitized logs and
example data. Keep credentials, tokens, connection strings, and customer data
out of reports and screenshots. Check the
[latest stable release](https://github.com/itzhang89/emr-management-tool/releases/latest)
when identifying the affected version.

## Desktop security boundaries

- **AWS and Tauri.** Scope AWS permissions to the features in use. Keep resource
  and permission checks in the Rust command or service layer. Scope Tauri
  capabilities to the window and permissions required by the feature.
  [AWS permission matrix](README.md#permission-matrix) ·
  [Tauri capabilities](src-tauri/capabilities)
- **Credential storage.** Builds use the operating system credential store or
  a local credential store according to distribution and build configuration.
  Windows Portable uses local storage in its `data/` directory. Treat the
  local store and its backups as sensitive. Keep stored secret values out of
  ordinary UI responses, logs, and clipboard payloads.
  [Release channels](README.md#release-channels)
- **AI and MCP.** Chat sends prompts and tool results to the configured provider.
  The MCP HTTP endpoint binds to loopback and validates the Host header.
  Use the DBHub connection policy or approved runbook to authorize supported
  writes. Tool calls are recorded in Audit.
  [DBHub safety rules](README.md#dbhub-safety-rules) ·
  [What leaves your machine](README.md#what-leaves-your-machine)

## Security feedback in the UI

- At the point of action, show the affected account and region or database
  connection, the target resource, and the consequence of the operation.
  Put policy-required confirmation next to the proposed action. Give users
  a safe way to dismiss it and keep focus away from the destructive action
  by default.
- Make pending confirmation, permission denial, execution failure, and success
  visually distinct and readable as text. Retain enough context to understand
  the outcome while redacting sensitive details.
