# Desktop UI Guidelines

Apply the workspace patterns in [DESIGN.md](DESIGN.md) when changing a desktop
page, editor, or dialog.

## UI stack

| Use | Installed library or existing component |
| --- | --- |
| Buttons, dialogs, tabs, menus, and other shared controls | Local shadcn/ui components with Radix UI primitives in [src/components/ui](src/components/ui) |
| Layout, typography, and semantic colors | Tailwind CSS v4 with theme tokens in [src/index.css](src/index.css) |
| Icons and toast notifications | `lucide-react` and `sonner` |
| Searchable choices and date selection | `cmdk` through [command.tsx](src/components/ui/command.tsx), and React DayPicker through [calendar.tsx](src/components/ui/calendar.tsx) |
| Charts | Recharts and the shared [chart utilities](src/components/ui/chart.tsx) |
| SQL, JSON, and S3 text editors | CodeMirror 6 through [SqlEditor](src/components/sql/SqlEditor.tsx), [JsonTemplateEditor](src/components/templates/JsonTemplateEditor.tsx), and [S3ObjectEditor](src/components/s3/S3ObjectEditor.tsx) |
| Assistant Markdown | `react-markdown` and `remark-gfm` through the existing [Markdown component](src/components/ai/chat/Markdown.tsx) |

The shadcn/ui source and configuration live in the repository. The installed
packages are listed in [package.json](package.json), and the shadcn/ui aliases
and style are defined in [components.json](components.json).

## Build with shared components

- Use React, TypeScript, Tailwind CSS, and the existing shadcn/ui primitives in
  [src/components/ui](src/components/ui). Extend a shared primitive when several
  surfaces need the same behavior. Put feature components in
  [src/components](src/components) and pages in [src/pages](src/pages).
- When the repository lacks a matching component, variant, or interaction,
  consult the official component examples before building it. Check Blocks for
  layouts that combine several controls. Adapt the relevant parts to the
  project's Radix primitives, desktop layout, and theme tokens.
  [Components](https://ui.shadcn.com/docs/components) ·
  [Blocks](https://ui.shadcn.com/blocks)
- Start with the color, type, and radius tokens in [src/index.css](src/index.css).
  Use the shared button sizes and variants for comparable actions. Keep custom
  colors tied to semantic states that users can also read as text.
- Use flex or grid for the layout. Reuse
  [AppShell](src/components/layout/AppShell.tsx) and
  [PageHeader](src/components/layout/PageHeader.tsx) where applicable. Give
  panes that own scrolling room to shrink, and keep wide data inside its pane.
- Use [page metadata](src/pages/pageMeta.ts) for global navigation changes. Its
  order also drives page shortcuts.

## Preserve context and feedback

- Keep the account, region, and affected resource visible when a command can
  change remote state. Use action labels that name the operation, such as
  **Cancel Job** or **Delete Object**. Follow the authorization and disclosure
  rules in [SECURITY.md](SECURITY.md).
- Provide distinct loading, empty, error, and permission-denied states. Keep
  usable results visible during refresh and make persistent failures visible
  at the relevant control or pane. Offer a retry when safe.
- Reuse the [keyboard shortcut helpers](src/lib/keyboardShortcut.ts) for platform
  modifiers and IME handling. Check that a new shortcut coexists with editor
  shortcuts and ordinary text entry. Return focus to the originating control
  after closing a dialog.
- Use the [translation layer](src/i18n) for user-facing strings. Allow labels to
  wrap or truncate without hiding key actions and provide access to full
  identifiers and paths when truncated.

## Review a UI change

- At **1200 × 760** and in a larger window, verify the primary action, selected
  destination, and workspace context with the sidebar expanded and collapsed.
- Check keyboard focus, accessible control names, and any affected shortcuts
  on macOS and Windows. Verify layout with English and Chinese labels.
- Exercise the affected empty, loading, error, and long-content cases. Check
  that switching tabs preserves relevant work and switching accounts shows
  data only for the new context.
