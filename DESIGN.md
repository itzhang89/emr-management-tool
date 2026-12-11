# Desktop Design

EMR Management Tool is a desktop workspace for data engineers. The main loop is
**submit a job → check its status → inspect logs**. Make it easy to move through
that loop, compare runs, and return to the task in progress.

Codex desktop is the reference for persistent navigation, switching between
ongoing tasks, and reviewing details alongside the work they belong to. Apply
those patterns to EMR jobs, S3 files, SQL workspaces, and assistant conversations.
[Introducing the Codex app](https://openai.com/index/introducing-the-codex-app/) ·
[Codex workspace and review tools](https://openai.com/index/codex-for-almost-everything/)

## Window and navigation

- Use a collapsible left sidebar for app-level destinations and a main workspace
  for the active task. Keep the AWS account and region discoverable in both
  sidebar states. Keep Settings at the bottom.
- Open **Submit Job** by default. List **Job History** first and **Submit Job**
  second in the sidebar. Follow these with S3 Browser, DBHub, and AI Assistant.
  Keep supporting destinations available through the same navigation.
- Use page headers for the current destination and its main action. Put filters
  and local actions above their list or editor. Use an inline panel when the
  user needs to read details and retain the list or editor in view.
- Fit the configured minimum window of **1200 × 760**. Let the workspace take
  extra width and give tables, logs, and editors their own scroll regions.
  Keep the shell fixed to the window.

## Workspace patterns

| Workflow | Interaction |
| --- | --- |
| Submit Job | Keep the template, destination cluster, and payload preview in the submission flow. Make **Submit Job** the dominant action. |
| Job History | Keep the job list in the first tab. Open a run's **Logs** action directly in a separate tab inside Job History. Keep job identity and state visible while reading logs. |
| DBHub and S3 Browser | Put the browse tree or list beside the editor when space allows. Keep the active connection, object path, and unsaved changes visible where they apply. |
| AI Assistant | Keep conversations grouped by assistant. Show job or connection context and expandable tool steps alongside the response. Surface any required approval next to the operation. |

Keep drafts, selections, and filters when switching within the same workspace.
Scope retained state to its AWS account and relevant resource. Refresh in place
and preserve scroll position where possible. Require confirmation or existing
policy authorization according to the operation. See [Security](SECURITY.md).

## Visual language

- Use the light palette in [the shared theme](src/index.css) as the baseline.
  Separate navigation, workspace, and detail regions with quiet surfaces and
  thin borders. Reserve stronger elevation for floating menus and dialogs.
- Keep blue for primary actions and focus. Distinguish hovered, selected, and
  keyboard-focused states. Pair job status and warning colors with clear labels.
- Use the shared sans-serif stack for interface text and the monospace stack for
  SQL, JSON, log lines, and identifiers. Use compact rows and restrained spacing
  so users can scan related information together.
- Keep one prominent action per task area. Put secondary actions in the toolbar
  or beside their target. Give icon-only controls an accessible name and a
  tooltip where the action would otherwise be unclear.

See [Guidelines.md](Guidelines.md) for implementation and review criteria.
