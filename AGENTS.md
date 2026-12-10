# Project instructions

## Desktop UI changes

1. Inspect the feature's existing components in `src/components` before adding
   UI. Reuse a feature component when it already handles the same interaction.
2. Import shared controls from `@/components/ui` using their individual module
   paths. For example, use `@/components/ui/button`, `@/components/ui/dialog`,
   and `@/components/ui/tabs` for buttons, dialogs, and tabs. Use the Tailwind
   theme tokens in `src/index.css` for styling.
3. If the project lacks a suitable component, variant, or interaction pattern,
   check the official [shadcn/ui Components](https://ui.shadcn.com/docs/components)
   before designing a custom solution. For layouts that combine several
   controls, also check [shadcn/ui Blocks](https://ui.shadcn.com/blocks).
   Adapt useful examples to the project's Radix primitives, `components.json`,
   and shared theme tokens. Compose existing controls where practical and put
   new reusable primitives in `src/components/ui`. Add a UI dependency only
   when the installed stack cannot reasonably support the requested behavior.
   Explain that gap in the change summary.
4. Reuse the installed tools for specialized UI. Use Lucide for icons,
   Sonner for toasts, the shared calendar and command controls for date and
   searchable pickers, Recharts for charts, and existing CodeMirror editors
   for editing code. See [the UI stack and component paths](Guidelines.md#ui-stack).

Follow [DESIGN.md](DESIGN.md) for layout and visual hierarchy and
[Guidelines.md](Guidelines.md) for accessibility and UI verification.
