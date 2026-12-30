# RustQL Admin restyle with Tailwind CSS

Status: approved 2026-12-30.

## Intent

Make the admin tool feel like a polished database tool rather than a prototype, while staying visibly the same product as the RustQL site.

## Goals

- **Sidebar:** database picker first; then Databases, Users and SQL console as navigation with the current one marked; then the table list with row counts, New table and Refresh.
- **Buttons:** solid rust (`#b7410e`) for the main action, outlined for ordinary actions, red for deleting, dropping and other destructive actions.
- **Messages:** red errors, amber warnings and open transactions, grey notes.
- **Data tables:** compact rows, header that stays visible while scrolling, row highlight on hover, right-aligned numbers.
- **SQL console:** framed editor with Run and Explain attached; a separate card per result.
- **Connect screen, forms, dialogs:** consistent spacing, fields and focus outlines; usable at phone width.

## Non-goals

- Dark mode, new features, wording changes, server changes.

## Constraints

- Labels, roles and keyboard behaviour stay as they are. Existing tests keep passing; a test may change only where it asserts a CSS class.
- No component, icon or font library.

## Approaches

1. **Tailwind utilities with a few small shared components (chosen).** One definition per button, field, message and table style; the old stylesheet goes away.
2. **Tailwind `@apply` behind the existing class names.** Smaller diff, but keeps a parallel hand-written stylesheet and gains little from Tailwind.
3. **Tailwind plus a component library.** Faster polish, but adds runtime dependencies and changes markup the tests rely on.

## Decisions

- Tailwind CSS v4 through its Vite plugin, as dev dependencies only. This replaces the "no CSS libraries" constraint in `2026-12-29-admin-tool-design.md`; the no-UI-library and no-chart-library parts still hold.
- Light theme, rust accent, system fonts, defined as Tailwind theme tokens.

## Left to the builder

Exact spacing, shades, and how the shared components are split.
