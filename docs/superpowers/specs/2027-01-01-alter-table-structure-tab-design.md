# Structure tab: editing tables

## Intent

RustQL Admin's Structure tab shows a table's columns and lets you add or
drop indexes, or drop the table. It cannot change a column, because the
engine could not. RustQL milestone 12 adds `ALTER TABLE` and
`RENAME TABLE`; its design is in the RustQL repo at
`docs/superpowers/specs/2027-01-01-milestone-12-alter-table-design.md`.
This change makes the Structure tab a table editor, like phpMyAdmin's
Structure page.

Why: the admin tool covers the engine's features, and editing a table's
structure without losing its rows is the most common admin task after
browsing data.

## Goals

- **Columns:**
  - add a column at the end, first, or after a chosen column;
  - edit a column: name, type, length, NULL, default, AUTO_INCREMENT,
    position;
  - drop a column.
- **Indexes:**
  - the existing add and drop;
  - rename an index;
  - add a primary key when the table has none, and drop the primary key.
- **Table:** rename it. The open view follows the new name.
- Every change is shown as its SQL in the existing confirm dialog before
  it runs, as index changes are today. The dialog shows the
  open-transaction warning and the server's error text.
- After a change that copied the table, the note shows how many rows were
  copied, so the user sees the difference between instant and copy
  changes.

## Non-goals

- Several changes batched into one `ALTER`. Each dialog runs one change.
- Choosing `ALGORITHM` or `LOCK`. The server picks.
- Showing the algorithm a change will use before it runs. It would have to
  mirror the engine's rules in the browser and could drift. The hint and
  the copied-rows note cover the learning goal instead.
- Drag-and-drop column reordering. Position is a field of the edit form.
- `SHOW CREATE TABLE`. The engine does not have it.

## Anti-goals

- **A dialog that runs something other than what it shows.** The SQL in
  the dialog is exactly what is sent.
- **Losing a change silently.** A server refusal (1846, 1062, 1138, 1264,
  and so on) stays in the dialog with the server's message, and the table
  is unchanged.

## What the user sees

```
Columns                                              [ Add column ]
┌────────┬─────────────┬──────┬─────┬─────────┬────────────────┬──────────────┐
│ Field  │ Type        │ Null │ Key │ Default │ Extra          │              │
├────────┼─────────────┼──────┼─────┼─────────┼────────────────┼──────────────┤
│ id     │ int         │ NO   │ PRI │ NULL    │ auto_increment │ Edit  Drop   │
│ name   │ varchar(50) │ YES  │     │ NULL    │                │ Edit  Drop   │
└────────┴─────────────┴──────┴─────┴─────────┴────────────────┴──────────────┘

Indexes
┌─────────┬─────────┬────────────┬──────────────────┐
│ PRIMARY │ id      │ unique     │            Drop  │
│ by_name │ name    │ non-unique │  Rename    Drop  │
└─────────┴─────────┴────────────┴──────────────────┘
[ index form as today ]   [ Add primary key ] (only when the table has none)

Table
  Rename to [ __________ ] [ Rename ]
  [ Drop table ]
```

### Add column

- "Add column" opens a form using the same column fields as the New table
  form: name, type, length, NOT NULL, default, AUTO_INCREMENT, primary key,
  unique.
- It adds a **Position** select: "At the end" (the default), "First", or
  "After <column>".
- Under the Position select is one line of hint text: "Adding at the end
  is instant. Anywhere else rewrites every row." It is always shown and
  never claims to predict the outcome.
- Submitting opens the confirm dialog with
  `ALTER TABLE t ADD COLUMN … [FIRST | AFTER c]`.

### Edit column

- "Edit" opens the same form, filled in from `DESCRIBE`.
- Submitting builds the **smallest statement** that expresses the
  difference:
  - only the name changed: `RENAME COLUMN a TO b`;
  - only the default changed: `ALTER COLUMN a SET DEFAULT …` or
    `DROP DEFAULT`;
  - anything else: `CHANGE COLUMN a <full new definition> [FIRST | AFTER c]`.
- If nothing changed, the submit button is disabled.

### Drop column

- "Drop" opens the danger confirm dialog with `ALTER TABLE t DROP COLUMN c`.
- The button is disabled on a table's only column, with a tooltip saying
  "A table needs at least one column".

### Indexes

- **Rename** opens a small dialog with a name field, and then
  `ALTER TABLE t RENAME INDEX a TO b`.
- **Drop** on the PRIMARY row runs `ALTER TABLE t DROP PRIMARY KEY`, with a
  danger dialog.
- **Add primary key** reuses the index form's column picker and runs
  `ALTER TABLE t ADD PRIMARY KEY (…)`. It shows only when the table has no
  PRIMARY index.

### Rename table

- A name field and a button run `RENAME TABLE t TO new` through the
  confirm dialog.
- On success, the open table view switches to the new name, and the
  sidebar reloads (through the existing schema-version bump).

### Copied rows

- When the server returns a nonzero affected-row count for an `ALTER`, a
  note appears above the columns: "Rebuilt the table: N rows copied."
- An instant or in-place change returns 0, so no note appears.
- The note clears on the next change or reload.

## Design

- **SQL builders** in `src/sql/build.ts`:
  `addColumn`, `changeColumn`, `renameColumn`, `setColumnDefault`,
  `dropColumn`, `renameIndex`, `addPrimaryKey`, `dropPrimaryKey` and
  `renameTable`.
  - All identifiers are quoted with `quoteIdent`, and defaults go through
    `toLiteral`, as in `createTable`.
  - The column-definition text is pulled out of `createTable` into a
    shared `columnSql(def)`, so the forms and `CREATE TABLE` cannot drift.
  - A column built with `primaryKey` emits `PRIMARY KEY` inline in
    `ALTER … ADD COLUMN`.
- **Edit-diff logic** lives in a pure function `columnChange(table, before,
  after, position)` that returns the SQL. It gets its own unit tests.
- **Reading a column back into the form.** `DESCRIBE`'s type text is
  parsed back into `SqlType` plus length: `varchar(50)`, `int`, `bigint`,
  `tinyint`, `tinyint(1)` as BOOLEAN, `double`, `text`, `date`,
  `datetime`. This sits next to `kindOf` in `src/sql/schema.ts`. An
  unknown type disables Edit for that column, with a tooltip.
- **Components:**
  - `ColumnForm` (shared by Add and Edit, extracted from `NewTableForm`'s
    row editor where practical);
  - `StructureTab` gains the new buttons and dialogs, and keeps the
    existing `Pending` and `ConfirmDialog` pattern.
  - Rename table calls a new `onRenamed(newName)` prop. `Workspace`
    handles it the way `onCreated` switches the view.
- **Affected rows.** The admin API already returns the affected-row count
  for statements (the same result used after row edits). The tab reads it
  from the `ALTER` result.

## Testing

- **Vitest unit tests** for every builder, including quoting of awkward
  names and defaults. `columnChange` is tested for each branch: rename
  only, default only, type change, move only, nothing changed.
- **Component tests** (Testing Library, as the existing `StructureTab`
  tests do):
  - add at the end, first, and after a column, asserting the SQL shown;
  - edit with each diff kind;
  - drop disabled on the last column;
  - rename index;
  - add and drop primary key;
  - rename table calls `onRenamed`;
  - a server error stays in the dialog;
  - the copied-rows note appears for a nonzero count and not for 0.
- **Lint and type check** run in WSL, as before.
- **Manual check** against a RustQL server built from the milestone-12
  branch: add a column at the end (no note), add one first ("N rows
  copied"), then narrow a `VARCHAR` with a long value present (the error
  stays in the dialog).

## Calls made after review

These are my calls, settled after the builder check.

1. **Keys in the Edit form.** Edit hides the primary key and unique
   checkboxes. Keys are managed only in the Indexes section. Add keeps
   both checkboxes, since a new column has no existing key.
   AUTO_INCREMENT stays editable, and the server's 1075 is shown if the
   column is not the primary key.
2. **Defaults.** The engine stores `DEFAULT NULL` exactly like no default,
   and `DESCRIBE` shows NULL for both. So they are the same state.
   - A `null` default reads back as an empty default field.
   - Emptying a non-empty default field is `DROP DEFAULT`.
   - Typed text, including the word `NULL`, goes through `toLiteral` as in
     `createTable`.
3. **Type round trip.** A new `parseSqlType(type)` sits next to `kindOf`
   and returns `{ type: SqlType, length }` or `null` for an unknown type.
   `kindOf` stays as it is.
   - `SqlType` already tells INT, BIGINT and TINYINT apart, and
     `tinyint(1)` is BOOLEAN.
   - `columnChange` compares two `ColumnDef` values (the one read back and
     the one in the form), never SQL text, so spelling differences cannot
     look like changes.
4. **Transaction warning.** `ALTER` and `RENAME TABLE` are DDL and commit
   an open transaction first, as the engine spec says, so the existing
   `TX_WARNING` is true for every new action. After a failed `ALTER`, the
   earlier transaction has already been committed. The session's
   transaction flag refreshes as it does after other DDL.
5. **Copied-rows note.** No note appears for a COPY of an empty table. 0
   rows copied is accurate, and the manual check uses a non-empty table.
6. **Rename table.** `onRenamed` reopens the table under its new name on
   the Structure tab. Other per-table view state resets, as when a table
   is opened fresh. A name that already exists is left to the server's
   1050, shown in the dialog.
7. **Position when editing.**
   - The Edit form's Position select defaults to "Keep current position"
     and emits no clause.
   - The other choices are "First" and "After <column>" for every other
     column.
   - Choosing the place the column already is (from `DESCRIBE` order)
     counts as unchanged.
8. **Changing the primary key** takes two steps, drop then add, in two
   dialogs. An `AUTO_INCREMENT` key cannot be dropped (the server's 1075),
   and that error stays in the dialog. The UI does not block it in
   advance.

## Left to the builder

- Layout details within the existing Tailwind style.
- Whether Add and Edit open in a dialog or inline.
- How much of `NewTableForm`'s row editor is shared, rather than
  duplicated, as long as `columnSql` is shared.

## Depends on

RustQL milestone 12 merged or running locally. Against an older server,
the new actions fail with the server's parse error, shown in the dialog.
