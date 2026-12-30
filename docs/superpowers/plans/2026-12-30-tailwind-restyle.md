# Tailwind Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle every RustQL Admin screen with Tailwind CSS, keeping behaviour and wording unchanged.

**Architecture:** Tailwind v4 runs through its Vite plugin. A small `ui.tsx` holds the shared pieces (button, message, field, table, dialog shell); screens use those plus utilities for layout. The old stylesheet sits in a low-priority layer while screens move over, then is deleted.

**Tech Stack:** React 19, Vite 8, TypeScript 7, Tailwind CSS 4.3.5, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-30-tailwind-restyle-design.md`

## Global Constraints

- New packages: `tailwindcss` and `@tailwindcss/vite`, dev dependencies only. No component, icon or font library.
- Light theme only; accent `#b7410e`; system fonts.
- No changes to wording, labels, roles, keyboard behaviour or `server/`. Adding `aria-current` and `data-*` attributes is allowed.
- A test may change only where it asserts a CSS class.
- **Full check**, before every commit: `npx tsc -b` and `npx vitest --run`, started together. Baseline: 283 passed, 26 skipped, about 30s.
- `npm run lint` cannot run on this machine: Windows Application Control blocks oxlint's native file. Report lint as not run; do not work around the policy.

## Review Focus

- A 500-character value or error message: cells truncate with the full text in `title`; messages wrap and never widen the page (Tasks 2, 4).
- A long database or table name: truncates in the sidebar with its count still visible (Task 3).
- A result column mixing NULL and numbers stays right-aligned; an all-NULL or empty column does not (Task 4).
- A dialog taller than a phone screen scrolls, so its buttons stay reachable (Task 2).
- No database selected: the sidebar still shows Databases, Users and SQL console (Task 3).

---

### Task 1: Tailwind setup and theme

**Files:** Modify `package.json`, `package-lock.json`, `vite.config.ts`, `src/styles/global.css`

**Interfaces — Produces:** theme colours `accent`, `accent-dark`, `ink`, `muted`, `line`, `surface`, `danger`, `warn`, used as `bg-accent`, `text-muted`, `border-line` and so on.

- [ ] **Step 1:** `npm i -D tailwindcss@^4.3.5 @tailwindcss/vite@^4.3.5`
- [ ] **Step 2:** Add `tailwindcss()` to `plugins` in `vite.config.ts`.
- [ ] **Step 3:** Start `global.css` with the block below and wrap all existing rules in `@layer components { ... }`. Unlayered rules would override every utility.

```css
@import 'tailwindcss';

@theme {
  --color-accent: #b7410e;
  --color-accent-dark: #96350b;
  --color-ink: #1f2328;
  --color-muted: #57606a;
  --color-line: #d0d7de;
  --color-surface: #f6f8fa;
  --color-danger: #b42318;
  --color-warn: #8a5a00;
  --font-sans: system-ui, 'Segoe UI', Roboto, sans-serif;
  --font-mono: ui-monospace, Consolas, monospace;
}
```

- [ ] **Step 4:** Run the full check and `npm run build`. Expected: 283 passed; the build writes a CSS file.
- [ ] **Step 5:** Commit `build: add tailwind`.

### Task 2: Shared pieces and dialogs

**Files:** Create `src/components/ui.tsx`, `src/components/ui.test.tsx`. Modify `ConfirmDialog.tsx`, `AccountDialogs.tsx`, `StructureTab.tsx` (dialog tone only).

**Interfaces — Produces:**
- `Button(props: ComponentProps<'button'> & { variant?: 'primary' | 'secondary' | 'danger' | 'link'; size?: 'sm' | 'md' })`: defaults `type="button"`, `secondary`, `md`; renders `data-variant`; forwards `ref`.
- `Message(props: ComponentProps<'p'> & { tone: 'error' | 'warning' | 'note' })`: renders `data-tone`; sets no role itself; wraps with `wrap-anywhere`.
- `SqlPreview(props: ComponentProps<'pre'>)`
- `DialogShell(props: { titleId: string; title: string; onCancel(): void; children: ReactNode })`: backdrop, `role="dialog"`, Escape; panel is `max-h-[90dvh] overflow-y-auto`.
- Class strings `inputClass`, `labelClass` (stacked), `checkLabelClass` (inline), `cardClass`.
- `ConfirmDialog` gains `tone?: 'primary' | 'danger'`, default `'danger'`.

- [ ] **Step 1:** Write failing tests in `ui.test.tsx`:
  - `Button` defaults: `type` is `button`, `data-variant` is `secondary`.
  - `Button variant="danger"` has `data-variant="danger"`, and a passed `ref` receives the element.
  - `Message tone="error"` has `data-tone="error"`, class `wrap-anywhere` and no `role`; a passed `role="alert"` is kept.
  - `DialogShell` calls `onCancel` once on Escape; its dialog has classes `max-h-[90dvh]` and `overflow-y-auto`.
  - `ConfirmDialog`'s confirm button is `danger` by default and `primary` with `tone="primary"`.
- [ ] **Step 2:** Run `npx vitest --run src/components/ui.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `ui.tsx`. Error is red, warning amber, note grey. Buttons are `rounded-md`, not pills, with a visible `focus-visible` outline and dimmed disabled state.
- [ ] **Step 4:** Move `ConfirmDialog` and `FormDialog` onto `DialogShell`, keeping title ids and initial focus. Warnings use `tone="warning"`. Pass `tone="primary"` from `StructureTab` for Add index.
- [ ] **Step 5:** Full check passes. Commit `feat: shared ui pieces and restyled dialogs`.

### Task 3: Connect screen, header and sidebar

**Files:** Modify `ConnectScreen.tsx`, `Header.tsx`, `Sidebar.tsx`, `Workspace.tsx`. Test `Sidebar.test.tsx`.

**Interfaces — Consumes:** Task 2's `ui.tsx`.

- [ ] **Step 1:** Write failing tests in `Sidebar.test.tsx`:
  - For views `databases` and `database`, the Databases button has `aria-current="page"`; for `users` and `user`, Users; for `sql`, SQL console. The other two have none.
  - With view `table`, only that table's button has `aria-current="page"`.
  - With `database: null`, Databases, Users and SQL console are all present.
  - A table's name span has class `truncate` and `title` equal to the name; its count span has `shrink-0`.
- [ ] **Step 2:** Run `npx vitest --run src/components/Sidebar.test.tsx`. Expected: the new `aria-current` and class tests FAIL.
- [ ] **Step 3:** Rebuild the sidebar in this order: database picker with its notes; navigation (Databases, Users, SQL console); the open-database link; New table and Refresh; table list. All existing conditions and labels stay.
- [ ] **Step 4:** Restyle the rest:
  - Header: one row that wraps on narrow screens; open transaction as an amber badge.
  - Lost-connection banner: red.
  - Tabs: accent underline on the selected one.
  - Layout: 256px sidebar, stacked above the content below `md`.
  - Connect screen: centred card on `bg-surface`, full-width primary button.
- [ ] **Step 5:** Full check passes. Commit `feat: restyle shell and connect screen`.

### Task 4: Data tables, Browse and SQL console

**Files:** Create `src/components/DataTable.tsx`, `src/components/DataTable.test.tsx`. Modify `BrowseTab.tsx`, `ResultView.tsx`, `SqlTab.tsx`, `RowForm.tsx`. Test `SqlTab.test.tsx`.

**Interfaces — Produces:**
- `TableFrame({ children }: { children: ReactNode })`: bordered container, `max-h-[70vh] overflow-auto`, around a `<table>`. Uses `border-separate border-spacing-0`, because collapsed borders vanish under a sticky header.
- `Th` and `Td`: `ComponentProps<'th' | 'td'> & { numeric?: boolean }`; `numeric` adds `text-right tabular-nums`; `Th` is sticky.
- `CellView({ value }: { value: Cell })`: replaces the separate copies; NULL renders with `data-null`; other values truncate with `title`.
- `isNumericColumn(rows: Cell[][], index: number): boolean`: true when at least one value is a number and every other value is a number or null.

- [ ] **Step 1:** Write failing tests in `DataTable.test.tsx`:
  - `isNumericColumn`: `[[1],[null]]` true; `[[null]]` false; `[]` false; `[[1],['a']]` false.
  - `CellView` with a 500-character string has the full string in `title` and class `truncate`; with `null` it shows `NULL` and has `data-null`.
  - `Td numeric` has class `text-right`.
- [ ] **Step 2:** Run that file. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `DataTable.tsx` with compact rows and a hover highlight.
- [ ] **Step 4:** Use it in `BrowseTab` (numeric when the column kind is `int` or `double`) and `ResultView` (`isNumericColumn`). In `SqlTab.test.tsx`, replace the `className` check on NULL with `toHaveAttribute('data-null')`.
- [ ] **Step 5:** Restyle the rest:
  - Browse: Insert row primary, Edit secondary, Delete danger; current page marked in accent.
  - Row form: a card; label above field on phones, beside it from `sm`.
  - SQL console: monospace editor in a frame with Run (primary) and Explain in its footer. Remove the inline `style`.
  - Results: one card per statement, SQL as the card header.
- [ ] **Step 6:** Full check passes. Commit `feat: restyle data tables and sql console`.

### Task 5: Structure, databases, users; remove the old CSS

**Files:** Modify `StructureTab.tsx`, `NewTableForm.tsx`, `DatabasesPage.tsx`, `DatabasePage.tsx`, `UsersPage.tsx`, `UserPage.tsx`, `GrantsEditor.tsx`, `src/styles/global.css`, `README.md`. Test `StructureTab.test.tsx`, `DatabasesPage.test.tsx`, `UsersPage.test.tsx`.

**Interfaces — Consumes:** `ui.tsx` and `DataTable.tsx`.

- [ ] **Step 1:** Write failing tests: the Drop buttons for a table, an index, a database and a user each have `data-variant="danger"`; New user has `primary`. In `StructureTab.test.tsx`, change the `.null` selector to `[data-null]`.
- [ ] **Step 2:** Run those three files. Expected: the variant and `[data-null]` tests FAIL.
- [ ] **Step 3:** Restyle the seven screens:
  - Tables use `TableFrame`; counts are numeric.
  - Submit buttons (Create, Add index, Run, Apply) are primary.
  - Drop table sits in a red-bordered section.
  - New-table columns are cards whose fields wrap; privileges are a wrapping checkbox grid.
  - Database facts are a compact grid; `current` and `system` are small tags.
- [ ] **Step 4:** Delete the `@layer components` block, leaving the import, the theme and a `body` base rule. Confirm no old class is left: `grep -rnE 'className="(card|btn-primary|muted|error|grid|dialog|browse-bar|row-actions|sql-preview|link-button)' src` prints nothing.
- [ ] **Step 5:** Add one README line: styles use Tailwind, with theme colours in `src/styles/global.css`.
- [ ] **Step 6:** Full check and `npm run build` pass. Commit `feat: restyle admin pages, drop old stylesheet`.

### Task 6: Look at it

- [ ] **Step 1:** Render each screen against `src/test/fakeApi.ts` from a throwaway page kept out of git, with long names, NULLs, a wide table, an error and an open transaction. No real database is touched.
- [ ] **Step 2:** Take screenshots at 1280px and 390px wide. Check: no sideways page scroll; the table header stays put while scrolling; dialog buttons are reachable; red, amber and rust are easy to tell apart; focus outlines show.
- [ ] **Step 3:** Fix what is wrong, rerun the full check, commit `fix: visual review`, and show the screenshots to the user.
