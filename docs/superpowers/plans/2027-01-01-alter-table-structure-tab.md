# RustQL Admin: editing tables in the Structure tab. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Structure tab edit a table:
- add, edit and drop columns;
- rename indexes, and add or drop the primary key;
- rename the table.

This works against RustQL milestone 12's `ALTER TABLE` and `RENAME TABLE`.

**Architecture:**
- All frontend; the backend is unchanged.
- Pure SQL builders go in `src/sql/build.ts`, around a shared `columnSql`. A pure `parseSqlType` goes in `src/sql/schema.ts`. A pure edit diff, `columnChange`, goes in a new `src/sql/alter.ts`.
- A `ColumnForm` component serves both Add and Edit.
- `StructureTab` gains the new actions, all through the existing `Pending` + `ConfirmDialog` flow.

**Tech Stack:** As the existing tool: Vite + React 19 + TypeScript, Vitest + Testing Library, Tailwind classes from `ui.tsx`.

**Spec:** `docs/superpowers/specs/2027-01-01-alter-table-structure-tab-design.md`. The engine side is `c:\laragon\www\RustQL\docs\superpowers\specs\2027-01-01-milestone-12-alter-table-design.md`.

**Prerequisite:** none for unit and component tests. The manual check in Task 5 needs a RustQL server built from the RustQL branch `milestone-12-alter-table` and run in WSL.

## Global Constraints

- Every constraint in `docs/superpowers/plans/2026-12-29-admin-tool.md` → Global Constraints still binds:
  - runtime dependencies;
  - `query()` only;
  - own `quoteString`/`quoteIdent`;
  - look, error and OK rendering;
  - commit trailer;
  - no credentials.
- Branch `alter-table`. Never modify the RustQL repo.
- **Full check before every commit:**
  - `npx tsc -b` and `npx vitest --run`, both clean;
  - lint in WSL: `wsl.exe -e bash -lc 'cd /mnt/c/laragon/www/rustql-admin && /tmp/oxl/node_modules/.bin/oxlint'`. If `/tmp/oxl` or `/tmp/node24` is gone, reinstall oxlint 1.100.0 under Node 24 in `/tmp` as before, and say so in the report.
- Commit messages end with a blank line and then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **SQL shapes, exactly** (identifiers through `quoteIdent`, defaults through `toLiteral`):
  - `ALTER TABLE {t} ADD COLUMN {columnSql}[ FIRST| AFTER {c}]`
  - `ALTER TABLE {t} CHANGE COLUMN {old} {columnSql}[ FIRST| AFTER {c}]`
  - `ALTER TABLE {t} RENAME COLUMN {a} TO {b}`
  - `ALTER TABLE {t} ALTER COLUMN {c} SET DEFAULT {literal}` and `ALTER TABLE {t} ALTER COLUMN {c} DROP DEFAULT`
  - `ALTER TABLE {t} DROP COLUMN {c}`
  - `ALTER TABLE {t} RENAME INDEX {a} TO {b}`
  - `ALTER TABLE {t} ADD PRIMARY KEY ({c1}, {c2})` and `ALTER TABLE {t} DROP PRIMARY KEY`
  - `RENAME TABLE {t} TO {new}`
- **`columnSql(def)`** is exactly the per-column text `createTable` emits today:
  ``{name} {TYPE}[ NOT NULL][ AUTO_INCREMENT][ DEFAULT lit][ UNIQUE]``.
  `ALTER … ADD COLUMN` also appends ` PRIMARY KEY` when `def.primaryKey`. `createTable`'s output must not change; its tests pin it.
- **Fixed copy (verbatim):**
  - `Add column`, `Edit`, `Drop`, `Rename`, `Add primary key`, `Rename to`, `Position`
  - Position options: `At the end`, `First`, `After {column}`; in Edit, first option `Keep current position`
  - Hint: `Adding at the end is instant. Anywhere else rewrites every row.`
  - Note: `Rebuilt the table: {N} rows copied.` (`1 row copied` when N is 1)
  - Disabled-drop tooltip: `A table needs at least one column`
  - Unknown-type Edit tooltip: `This column's type can't be edited here`
  - `This commits the open transaction first.` (existing `TX_WARNING`, reused for every new action)
- **The Edit form hides the Primary key and Unique checkboxes.** Add shows them.

## Review Focus

1. **A column or table name with a backtick, space or quote** (`` we`ird ``, `a b`). Every new statement quotes it, and Edit reads it back and finds the column. (Task 1 and Task 4 tests.)
2. **A default containing a quote or backslash** (`it's\`). `SET DEFAULT` and `CHANGE` send a literal that round-trips: the form filled in from `DESCRIBE` shows no change. (Task 2 test `default_with_quote_round_trips`.)
3. **Editing a `tinyint(1)` (BOOLEAN) or `varchar(255)` column without touching anything.** The submit button stays disabled, so no spurious `CHANGE` is sent. (Task 2 test `unchanged_boolean_and_varchar_are_no_change`.)
4. **A server refusal on a copy change** (1406 narrowing a VARCHAR, 1138 making a column NOT NULL). The error stays in the dialog, the form keeps its values, and no copied-rows note appears. (Task 4 test `server_error_stays_in_dialog`.)
5. **Renaming the open table while the Browse tab has paging or sort state.** The view reopens under the new name on Structure, and switching to Browse shows page 1 of the renamed table, not an error for the old name. (Task 5 test `rename_resets_table_view`.)

---

## File Structure

- `src/sql/build.ts`: `columnSql` (extracted), plus the new builders.
- `src/sql/schema.ts`: `parseSqlType`.
- `src/sql/alter.ts` (new): `columnChange`, `Position`.
- `src/components/ColumnForm.tsx` (new): the Add/Edit column form.
- `src/components/StructureTab.tsx`: the new actions, dialogs and note.
- `src/components/Workspace.tsx`: `onRenamed`.
- Tests next to each file (`*.test.ts(x)`), using `src/test/fakeApi.ts` (`okResult`, etc.) as the existing tests do.

---

### Task 1: SQL builders

**Files:**
- Modify: `src/sql/build.ts`
- Test: `src/sql/build.test.ts`

**Interfaces:**
- Produces:

```ts
export function columnSql(def: ColumnDef, opts?: { primaryKey?: boolean }): string
export type Position = { kind: 'end' } | { kind: 'first' } | { kind: 'after'; column: string } | { kind: 'keep' }
export function addColumn(table: string, def: ColumnDef, pos: Position): string   // 'keep' not allowed; 'end' → no clause
export function changeColumn(table: string, old: string, def: ColumnDef, pos: Position): string // 'keep' and 'end' → no clause
export function renameColumn(table: string, from: string, to: string): string
export function setColumnDefault(table: string, def: ColumnDef): string // empty defaultText → DROP DEFAULT
export function dropColumn(table: string, column: string): string
export function renameIndex(table: string, from: string, to: string): string
export function addPrimaryKey(table: string, columns: string[]): string
export function dropPrimaryKey(table: string): string
export function renameTable(from: string, to: string): string
```

  `Position` lives in `build.ts`, and `alter.ts` re-uses it. Validation errors (an empty name, a VARCHAR without a length) throw `ValidationError` exactly as `createTable` does, with its messages.

- [ ] **Step 1: Write the failing tests.** One per builder, asserting the exact strings from Global Constraints, including:
  - `addColumn('t', {name:'c', type:'VARCHAR', length:20, notNull:true, defaultText:"it's", …}, {kind:'after', column:'b'})` returns ``ALTER TABLE `t` ADD COLUMN `c` VARCHAR(20) NOT NULL DEFAULT 'it''s' AFTER `b` `` (quote style as `toLiteral` produces);
  - a primary-key add column ending ` PRIMARY KEY`;
  - backtick names: `` dropColumn('we`ird', 'a b') `` returns ``ALTER TABLE `we``ird` DROP COLUMN `a b` ``;
  - `setColumnDefault` with an empty default returns `… ALTER COLUMN `c` DROP DEFAULT`;
  - `createTable`'s existing tests stay unchanged.
- [ ] **Step 2:** Run `npx vitest --run src/sql/build.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Extract `columnSql` from `createTable` and implement the builders.
- [ ] **Step 4:** Run the full check. Expected: clean.
- [ ] **Step 5:** Commit `feat: ALTER TABLE builders`.

### Task 2: Reading a column back, and the edit diff

**Files:**
- Modify: `src/sql/schema.ts`
- Create: `src/sql/alter.ts`, `src/sql/alter.test.ts`
- Test: `src/sql/schema.test.ts`, `src/sql/alter.test.ts`

**Interfaces:**
- Consumes: `Column` (from `schema.ts`); `ColumnDef`, `Position` and the builders (Task 1).
- Produces:

```ts
// schema.ts
export function parseSqlType(type: string): { type: SqlType; length: number | null } | null
// 'varchar(50)'→VARCHAR/50, 'int'→INT, 'bigint'→BIGINT, 'tinyint'→TINYINT, 'tinyint(1)'→BOOLEAN,
// 'double'→DOUBLE, 'text'→TEXT, 'date'→DATE, 'datetime'→DATETIME, case-insensitive; anything else → null
export function columnToDef(c: Column): ColumnDef | null
// null when parseSqlType is null; notNull = !nullable; defaultText = '' for a null default, else String(default);
// autoIncrement from Extra; primaryKey = false, unique = false (Edit hides keys)

// alter.ts
export function columnChange(table: string, before: ColumnDef, after: ColumnDef, pos: Position, order: string[]): string | null
```

- **`columnChange` rules:**
  - `order` is the table's column names in `DESCRIBE` order, used to detect a move to the same place:
    - `{kind:'first'}` for the column already first is `keep`;
    - `{kind:'after', column: x}` where `x` is already just before it is `keep`.
  - Compare `before` and `after` field by field, ignoring `primaryKey` and `unique`:
    - nothing differs and the position is `keep`: return `null`;
    - only `name` differs and the position is `keep`: `renameColumn`;
    - only `defaultText` differs and the position is `keep`: `setColumnDefault(table, after)` under `before.name`;
    - anything else: `changeColumn(table, before.name, after, pos)`.

- [ ] **Step 1: Write the failing tests:**
  - `parseSqlType` for each listed type, upper case, and `decimal(5,2)` → null;
  - `columnToDef` for an auto-increment column and a nullable column with a default;
  - `columnChange` cases:
    - rename only;
    - default only, set and cleared (`DROP DEFAULT`);
    - type change;
    - NOT NULL change;
    - move only to `first`;
    - move to the same place → `null`;
    - name plus type → `CHANGE`.
  - `unchanged_boolean_and_varchar_are_no_change` (Review Focus 3): `columnToDef` of a `tinyint(1)` and a `varchar(255)` `DESCRIBE` row, fed back as `before` and `after`, gives `null`.
  - `default_with_quote_round_trips` (Review Focus 2): a column whose `DESCRIBE` default is `it's\`; `columnToDef`, then `columnChange` with the same def, gives `null`. Changing it to `it's\x` gives the `SET DEFAULT` literal that `toLiteral` produces for `it's\x`.
- [ ] **Step 2:** Run `npx vitest --run src/sql/schema.test.ts src/sql/alter.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the full check. Expected: clean.
- [ ] **Step 5:** Commit `feat: column read-back and edit diff`.

### Task 3: ColumnForm

**Files:**
- Create: `src/components/ColumnForm.tsx`, `src/components/ColumnForm.test.tsx`
- Modify: `src/components/NewTableForm.tsx`, only if sharing the type and length inputs is simple. The spec leaves how much is shared to the builder, as long as `columnSql` is shared.

**Interfaces:**
- Consumes: `ColumnDef`, `SqlType` and `Position` (Task 1); `columnChange` (Task 2).
- Produces:

```tsx
export function ColumnForm(p: {
  mode: 'add' | 'edit'
  columns: string[]            // the table's column names, DESCRIBE order
  initial?: ColumnDef          // required in edit mode
  onSubmit(def: ColumnDef, pos: Position): void
  onCancel(): void
}): JSX.Element
```

- **Fields:** name, type (the same `TYPES` list as `NewTableForm`), length (only for VARCHAR), NOT NULL, default, AUTO_INCREMENT. In add mode also Primary key and Unique.
- **Position select:**
  - add mode: `At the end`, `First`, `After {c}` for every column;
  - edit mode: `Keep current position`, `First`, `After {c}` for every column except itself.
- The hint text is shown under Position in both modes.
- **Submit:**
  - in add mode, it is enabled when the name is non-empty;
  - in edit mode, it is disabled while `columnChange(…)` returns `null`;
  - the form builds the `ColumnDef` and calls `onSubmit`; it does not run SQL.
- The form shows a `ValidationError` from the builders inline, the way `NewTableForm` shows `built.problem`.

- [ ] **Step 1: Write the failing component tests:**
  - add mode lists the positions and calls `onSubmit` with the def and `{kind:'after', column:'b'}`;
  - edit mode starts filled in from `initial`, shows `Keep current position`, omits itself from `After`, and has submit disabled until a field changes;
  - Primary key and Unique are absent in edit mode;
  - the length input appears only for VARCHAR;
  - the hint text is present.
- [ ] **Step 2:** Run `npx vitest --run src/components/ColumnForm.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement, in the existing Tailwind style (`cardClass`, `inputClass`, `labelClass`, `checkLabelClass`, `Button`).
- [ ] **Step 4:** Run the full check. Expected: clean.
- [ ] **Step 5:** Commit `feat: column form`.

### Task 4: Structure tab: column and index actions, copied-rows note

**Files:**
- Modify: `src/components/StructureTab.tsx`
- Test: `src/components/StructureTab.test.tsx`

**Interfaces:**
- Consumes: `ColumnForm` (Task 3); the builders (Task 1); `columnToDef` (Task 2); `ConfirmDialog`; `useSession().run`.
- The `Pending` union gains these kinds, each carrying `sql`:
  - `'add-column'`, `'edit-column'`, `'drop-column'`: tone `primary`, `primary` and `danger`;
  - `'rename-index'`: `primary`;
  - `'add-primary'`: `primary`;
  - `'drop-primary'`: `danger`.

  Confirm labels: `Add`, `Save`, `Drop`, `Rename`, `Add` and `Drop`.
- **Columns table:** a last column holds `Edit` and `Drop` buttons.
  - `Edit` is disabled, with the unknown-type tooltip, when `columnToDef` returns `null`.
  - `Drop` is disabled, with the one-column tooltip, when the table has one column.
- `Add column` opens `ColumnForm` in add mode. `Edit` opens it in edit mode. Submitting builds the SQL and opens the confirm dialog.
- **Indexes table:**
  - non-PRIMARY rows get `Rename`, which opens a name field in a small dialog and then the confirm flow;
  - the PRIMARY row's `Drop` uses `dropPrimaryKey`;
  - `Add primary key` shows only when no index is named `PRIMARY`, and reuses the index form's column picker. The add-index form keeps working as before.
- **Copied-rows note:** after a successful confirm whose first result is `kind: 'ok'` with `affectedRows > 0`, show `Rebuilt the table: {N} rows copied.` above Columns, as a `Message` with tone `note`. It clears on the next confirm or reload.
- The existing reload through `schemaVersion` stays as it is.

- [ ] **Step 1: Write the failing component tests**, using the fake API as existing `StructureTab` tests do:
  - add a column at the end: the dialog shows the exact `ADD COLUMN` SQL, confirming runs it, and there is no note when the fake returns `okResult(sql, 0)`;
  - add a column `First` with the fake returning `okResult(sql, 3)`: the note reads `Rebuilt the table: 3 rows copied.`;
  - edit: renaming only shows `RENAME COLUMN`; changing the type shows `CHANGE COLUMN`;
  - `Edit` is disabled for an unknown type;
  - `Drop` column shows the danger dialog with `DROP COLUMN`, and is disabled on a one-column table;
  - rename index;
  - add primary key, shown only without PRIMARY; drop primary key;
  - names with a backtick are quoted in every statement (Review Focus 1);
  - `server_error_stays_in_dialog` (Review Focus 4): the fake returns a 1406 error for a `CHANGE`; the dialog shows the server message, stays open, and no note appears.
- [ ] **Step 2:** Run `npx vitest --run src/components/StructureTab.test.tsx`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the full check. Expected: clean, with the existing StructureTab tests still passing.
- [ ] **Step 5:** Commit `feat: edit columns, indexes and primary key in the Structure tab`.

### Task 5: Rename table, and the manual check

**Files:**
- Modify: `src/components/StructureTab.tsx`, `src/components/Workspace.tsx`
- Test: `src/components/StructureTab.test.tsx`, plus `Workspace` tests wherever view switching is tested (e.g. `src/App.test.tsx`)

**Interfaces:**
- Consumes: `renameTable` (Task 1).
- Produces:
  - `StructureTab`'s props become `{ table: string; onDropped(): void; onRenamed(table: string): void }`.
  - `Workspace` passes `onRenamed={(table) => setView({ kind: 'table', table, tab: 'structure' })}`. That is a new view object, so per-table state keyed by the view resets, just as `onCreated` does.
- **The Table area** (above `Drop table`): `Rename to` with an input and a `Rename` button, disabled while the input is empty or equal to the current name. It runs `renameTable` through the confirm dialog (tone `primary`, label `Rename`). On success it calls `onRenamed(newName)`. A 1050 stays in the dialog.

- [ ] **Step 1: Write the failing tests:**
  - rename shows `RENAME TABLE `t` TO `u`` and calls `onRenamed('u')` on success;
  - a 1050 stays in the dialog;
  - the button is disabled for an empty or same name;
  - `rename_resets_table_view` (Review Focus 5): in the app-level test harness, open table `t`, go to Browse, page forward, go to Structure, and rename to `u`. The view shows `u` on Structure, and switching to Browse requests page 1 of `u` (assert the `SELECT` sent names `` `u` `` with offset 0).
- [ ] **Step 2:** Run the new tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the full check. Expected: clean.
- [ ] **Step 5: Manual check.**
  1. In WSL, build and run a RustQL server from the RustQL branch `milestone-12-alter-table`:
     `wsl.exe -e bash -lc "cd /mnt/c/laragon/www/RustQL && cargo build --release --target-dir /tmp/rustql-target && rm -f /tmp/rqa-alter.db* && exec /tmp/rustql-target/release/rustql --serve /tmp/rqa-alter.db --port 3399 --password itpw"`
  2. Start the admin tool (`npm run dev`), connect, and create a table with 3 rows.
  3. Check each of these:
     - add a column at the end: no note;
     - add one first: `Rebuilt the table: 3 rows copied.`;
     - narrow a VARCHAR below a stored value's length: 1406 in the dialog;
     - rename a column, an index and the table;
     - drop a column.

  Report what you saw. Stop the server you started afterwards.
- [ ] **Step 6:** Commit `feat: rename table from the Structure tab`.
