# Repository Guidelines

## Project structure

- React pages live in `src/pages`, feature components in `src/components`, and assets in `src/assets` and `public`. Use `src/services` for client logic and `src/stores` for shared state.
- Under `src-tauri/src`, Rust commands live in `commands/`, AWS integrations in `aws/`, SQLite persistence in `db/`, and assistant logic in `chat/` and `mcp/`. Keep command payloads aligned with TypeScript types. See [PROJECT.md](PROJECT.md).

## Development and verification

Install stable Rust and platform-specific Tauri prerequisites. Run commands from the repository root.

- `npm ci` installs locked dependencies and configures Git hooks.
- `npm run tauri -- dev` launches the desktop app. `npm run dev` starts Vite alone.
- `npm run build` type-checks and bundles the frontend. `npm run tauri -- build` packages the app.
- `npm test` runs Vitest with jsdom. Colocate Testing Library tests in `*.test.tsx` and logic tests in `*.test.ts`. Target a file with `npm test -- src/services/jobRunState.test.ts`.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` runs Rust library tests. Cover changed behavior and regressions, especially account switching and stale responses.

## Coding conventions

Use two-space indentation, double quotes, and semicolons in TypeScript. Name React components in PascalCase and services in camelCase. Use rustfmt and snake_case for Rust functions and modules.

## Desktop UI changes

Inspect existing feature components first. Import shared controls individually, e.g. `@/components/ui/button`. Use Tailwind tokens from `src/index.css`.

For missing patterns, consult [shadcn/ui Components](https://ui.shadcn.com/docs/components) and [Blocks](https://ui.shadcn.com/blocks) for composite layouts. Adapt examples to Radix and `components.json`. Put reusable primitives in `src/components/ui`. Add dependencies only for gaps in the installed stack and explain why.

Reuse Lucide, Sonner, shared calendar and command controls, Recharts, and CodeMirror editors. Use English strings as translation keys and add Chinese translations under `src/i18n/locales/zh`.

Follow [DESIGN.md](DESIGN.md) and [Guidelines.md](Guidelines.md). Verify both languages, sidebar states, keyboard focus, and shortcuts at 1200 × 760 and larger sizes. Scope cached data and drafts to the AWS account and resource. Follow [SECURITY.md](SECURITY.md) for remote actions and sensitive data.

## Commits and pull requests

Group related changes in focused commits, e.g. `fix(ai): improve provider rows`. Run `npm run check:secrets` before pushing. Describe behavior changes, link relevant issues, list checks run, and include redacted screenshots for visual changes.
