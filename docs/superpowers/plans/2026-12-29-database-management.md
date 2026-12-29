# RustQL Admin: database management. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** List, create, drop, rename and switch RustQL databases from RustQL Admin, with each database's size, creation time, creation statement and a metadata summary of its tables.

**Architecture:** The backend stops choosing a database at login and instead tracks `SELECT DATABASE()` after login, after every query and after a reconnect, returning it with each response. Everything else is frontend: new pure SQL builders, a database picker in the sidebar, a Databases overview page and a per-database page, all sending SQL through the existing `/api/query`.

**Tech Stack:** As the existing tool: Vite + React 19 + TypeScript frontend, Node 24 backend (`node server/main.ts`), `mysql2`, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-29-database-management-design.md` (engine side: `c:\laragon\www\RustQL\docs\superpowers\specs\2026-12-29-milestone-8-databases-design.md`).

**Prerequisite:** RustQL milestone 8 is built (branch `milestone-8-databases`, release binary `c:\laragon\www\RustQL\target\release\rustql` built in WSL). Unit and component tests do not need it; Task 6's integration tests do.

## Global Constraints

- Every constraint in `docs/superpowers/plans/2026-12-29-admin-tool.md` → Global Constraints still binds (runtime dependencies, `query()` only, own `quoteString`/`quoteIdent`, guard, cookie, look, fixed copy, error and OK rendering, commit trailer, no credentials).
- Branch `databases`. Never modify the RustQL repo.
- Database names: 1 to 64 characters from `A-Z a-z 0-9 _ $` (`/^[A-Za-z0-9_$]{1,64}$/`). The form shows `Use 1-64 letters, digits, _ or $.` for anything else and does not send it.
- New fixed copy (verbatim):
  - `No database` (picker option when none is selected)
  - `Choose a database` (sidebar body when none is selected)
  - `Commit or roll back to switch database.`
  - `no database` (header, in place of the name: `no database @ {server}`)
  - `Switch to this database`
  - `unknown` (Created column when NULL)
  - `Type {name} to confirm` (drop dialog label)
  - `This drops every table in {name}.` (drop dialog text)
- Sizes: `formatBytes(n)`: below 1024 → `{n} B`; below 1024² → `{x} KB`; else `{x} MB`; `x` has one decimal (`1.5 KB`, `12.0 MB`). The exact byte count goes in the cell's `title`.
- `Created` shows the server's UTC DATETIME converted to local time with `toLocaleString()`.
- Test commands: `npx vitest --run` (unit and component); integration: `RUSTQL_TEST_PORT=<port> RUSTQL_TEST_PASSWORD=<pw> npx vitest --run`. Before each commit: `npx vitest --run`, `npm run build`, `npm run lint`, all clean.

## Review Focus

1. A `USE other` typed in the SQL tab: the sidebar picker, table list, header and open view follow `other` with no reload. (Task 3 test.)
2. Dropping the current database from the overview: the session has no database, the sidebar shows `Choose a database`, the open table view closes, and nothing queries the dropped database afterwards. (Task 4 test.)
3. Switching database while a transaction is open: the picker is disabled with the note, and the database page's switch button too; a `USE` typed in the SQL tab shows the engine's 1105. (Task 3 and Task 5 tests.)
4. A name with backticks or odd case reaching a builder: never, because forms validate first; the builders still quote with `quoteIdent`. (Task 2 test.)
5. Reconnect after the remembered database was dropped by another client: the session continues in the database the new connection reports (the server's starting database) instead of failing. (Task 1 test.)

---

### Task 1: Backend tracks the current database

**Files:**
- Modify: `shared/api.ts`, `server/db.ts`, `server/sessions.ts`, `server/app.ts`, `src/test/fakeApi.ts`
- Test: `server/app.test.ts`, `server/sessions.test.ts`, `server/db.it.test.ts`

**Interfaces:**
- Produces:
  - `SessionInfo.database: string | null`
  - `QueryResponse.database: string | null`
  - `connectMysql(c) -> Promise<{ conn: DbConn; database: string | null }>`: after login runs `SELECT DATABASE()` (no `SHOW DATABASES`, no `USE`).
  - `currentDatabase(conn: DbConn) -> Promise<string | null>` exported from `server/db.ts`.
  - `SessionStore.reconnect(s)`: after connecting, if `s.database` is not null runs `` USE `name` `` (via `quoteIdent`); on `SqlError` with code 1049 sets `s.database = null` and continues; otherwise keeps the name. The `Connector` type returns `database: string | null`.
  - `/api/query`: after `runBatch` (whether or not the batch failed), runs `currentDatabase(s.conn)`, stores it in `s.database`, and returns it in `QueryResponse.database`. A `LostConnection` there is handled like one in `runBatch`.

- [ ] **Step 1: Tests**
  - `app.test.ts`: `query response carries the current database` (fake conn answers `SELECT DATABASE()` with `[['shop']]` → `res.database === 'shop'`, and `GET /api/session` afterwards reports `shop`); `failed batch still reports the database`; `null database round-trips` (fake answers `[[null]]`).
  - `sessions.test.ts`: `reconnect re-selects the remembered database` (fake connector records SQL: `` USE `shop` ``); `reconnect after the database was dropped continues with none` (USE answers SqlError 1049 → `s.database === null`, no throw); `reconnect with no database sends no USE`.
  - `db.it.test.ts`: update the connect test: `database` equals the starting database's name (the server is started with a `.db` file, see Task 6).
- [ ] **Step 2: Run, expect failure.** `npx vitest --run server`
- [ ] **Step 3: Implement.** Update `fakeApi.ts` so component tests can set the database returned per query.
- [ ] **Step 4: Run** → PASS; pre-commit set.
- [ ] **Step 5: Commit** `feat(server): track the current database`

---

### Task 2: Builders, validation, status parsing

**Files:**
- Modify: `src/sql/build.ts`, `src/sql/build.test.ts`
- Create: `src/sql/databases.ts`, `src/sql/databases.test.ts`

**Interfaces:**
- Produces (in `src/sql/build.ts`): `createDatabase(name: string): string`, `dropDatabase(name: string): string`, `renameDatabase(from: string, to: string): string`, `useDatabase(name: string): string`.
- Produces (in `src/sql/databases.ts`):
  - `validDatabaseName(name: string): boolean`
  - `formatBytes(n: number): string`
  - `interface DatabaseStatus { name: string; tables: number; dataLength: number; logLength: number; totalLength: number; created: string | null; format: number }`
  - `parseDatabaseStatus(r: RowsResult): DatabaseStatus[]`: by column name (`Database`, `Tables`, `Data_length`, `Log_length`, `Total_length`, `Create_time`, `Format`); BIGINTs arrive as strings and become numbers.
  - `createdLocal(utc: string | null): string`: `unknown` for null; else the UTC `YYYY-MM-DD HH:MM:SS` parsed as UTC and shown with `toLocaleString()`.

- [ ] **Step 1: Tests**

```ts
expect(createDatabase('shop')).toBe('CREATE DATABASE `shop`')
expect(dropDatabase('shop')).toBe('DROP DATABASE `shop`')
expect(renameDatabase('a', 'b')).toBe('RENAME DATABASE `a` TO `b`')
expect(useDatabase('Shop')).toBe('USE `Shop`')
expect(useDatabase('we`ird')).toBe('USE `we``ird`')
expect(validDatabaseName('a$_9')).toBe(true)
expect(validDatabaseName('a'.repeat(64))).toBe(true)
for (const bad of ['', 'a-b', 'a b', 'a'.repeat(65), 'x.y', 'é']) expect(validDatabaseName(bad)).toBe(false)
expect(formatBytes(0)).toBe('0 B')
expect(formatBytes(1023)).toBe('1023 B')
expect(formatBytes(1536)).toBe('1.5 KB')
expect(formatBytes(12 * 1024 * 1024)).toBe('12.0 MB')
expect(parseDatabaseStatus({ sql: '', kind: 'rows',
  columns: ['Database', 'Tables', 'Data_length', 'Log_length', 'Total_length', 'Create_time', 'Format'],
  rows: [['shop', '2', '16384', '4096', '20480', null, 5]] }))
  .toEqual([{ name: 'shop', tables: 2, dataLength: 16384, logLength: 4096, totalLength: 20480, created: null, format: 5 }])
expect(createdLocal(null)).toBe('unknown')
expect(createdLocal('2026-12-29 10:00:00')).toBe(new Date(Date.UTC(2026, 11, 29, 10)).toLocaleString())
```
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: database sql builders, name validation and status parsing`

---

### Task 3: Session follows the database; header and sidebar picker

**Files:**
- Modify: `src/session.tsx`, `src/components/Header.tsx`, `src/components/Sidebar.tsx`, `src/components/Workspace.tsx`, `src/styles/global.css`
- Test: `src/components/Sidebar.test.tsx` (new), `src/session.test.tsx` (new, or in an existing workspace test)

**Interfaces:**
- Consumes: `QueryResponse.database`, `SessionInfo.database` (Task 1); `useDatabase` (Task 2).
- Produces:
  - `SessionValue.database: string | null`: starts from `info.database`; updated from every `QueryResponse.database` and after reconnect. When it changes, `schemaVersion` bumps.
  - `SessionValue.switchDatabase(name: string): Promise<SqlFailure | null>`: runs `useDatabase(name)`; returns the failure if any.
  - `View` gains `{ kind: 'databases' }` and `{ kind: 'database'; name: string }`.
  - `Workspace`: when `database` changes, a `table` or `new-table` view is closed (set to `null`); `databases`, `database` and `sql` views stay.
  - Sidebar: a `<select aria-label="Database">` listing `SHOW DATABASES` (reloaded on `schemaVersion` change and on Refresh), with a first option `No database` shown only when `database` is null. Choosing an entry calls `switchDatabase`; a failure shows under the picker as `ERROR {code} ({sqlState}): {message}`. Disabled while `inTransaction`, with `Commit or roll back to switch database.` beside it. Below it a **Databases** button opening `{ kind: 'databases' }`. With `database` null: the table list is replaced by `Choose a database`, no table or count queries run, and the New table button is hidden.
  - Header: `{database} @ {server}`, or `no database @ {server}`.
  - `SCHEMA_CHANGE` also matches `RENAME` (so a rename typed in the SQL tab reloads lists).

- [ ] **Step 1: Tests** (fake API):
  - `picker lists databases and marks the current one`
  - `choosing a database sends USE and reloads tables` (fake records `` USE `other` ``, then `SHOW TABLES`; response database `other`)
  - `USE typed in the SQL tab moves the picker and closes the table view` (render Workspace with a table view open; run `USE other` through the SQL tab; fake returns database `other`; picker value `other`, main pane shows the empty-state text)
  - `picker is disabled during a transaction` (note text present)
  - `no database shows Choose a database and runs no table queries`
  - `header shows no database`
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: follow the current database; sidebar database picker`

---

### Task 4: Databases overview with create, rename and drop

**Files:**
- Create: `src/components/DatabasesPage.tsx`, `src/components/DatabasesPage.test.tsx`
- Modify: `src/components/Workspace.tsx`, `src/components/ConfirmDialog.tsx` (optional typed-confirmation prop), `src/styles/global.css`

**Interfaces:**
- Consumes: `parseDatabaseStatus`, `formatBytes`, `createdLocal`, `validDatabaseName`, builders (Task 2); `switchDatabase`, `database`, `inTransaction`, `schemaVersion` (Task 3); `ConfirmDialog` with its `error` prop (existing).
- Produces:
  - `DatabasesPage(p: { onOpen(name: string): void })`: runs `SHOW DATABASE STATUS`; table columns Database (a button calling `onOpen`), Tables, Size (`formatBytes(totalLength)`, `title` = exact bytes), Created (`createdLocal`), Format, Actions (**Use**, **Rename**, **Drop**). The current database's row has `aria-current="true"` and a `current` label. **Use** is disabled during a transaction (with the Task 3 note) and on the current row.
  - **New database**: a form with a name field, a live `<pre>` preview of `createDatabase(name)` once the name is valid, the validation message otherwise, and **Run**. Success reloads the list; it does not switch.
  - **Rename**: same form shape with the new name, preview `renameDatabase(from, to)`. Success reloads; the session's `database` follows through `QueryResponse.database`.
  - **Drop**: `ConfirmDialog` with the SQL, the text `This drops every table in {name}.`, `This commits the open transaction first.` when `inTransaction`, and an input labelled `Type {name} to confirm`; the confirm button is enabled only when the input equals the name exactly. A failure (for example the in-use 1105) shows in the dialog through its `error` prop. Success reloads.
  - `ConfirmDialog` gains `confirmText?: string`: when set, renders the typed-confirmation input and gates the button.

- [ ] **Step 1: Tests:**
  - `lists databases with size, created and format` (`20480` → `20.0 KB` with title `20480 bytes`; null created → `unknown`)
  - `marks the current database`
  - `new database previews and runs CREATE DATABASE` (invalid name shows the message and no preview; valid → `CREATE DATABASE \`orders\`` sent; list reloads)
  - `rename previews and runs RENAME DATABASE`
  - `drop needs the typed name` (button disabled until exact match; `Shop` ≠ `shop`)
  - `dropping the current database leaves no database` (fake returns database null after the drop; Workspace shows `Choose a database`; no `SHOW TABLES` sent afterwards)
  - `refused drop shows the engine error in the dialog` (`ERROR 1105 (HY000): Database 'shop' is in use by another connection`)
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: databases overview with create, rename and drop`

---

### Task 5: Database page

**Files:**
- Create: `src/components/DatabasePage.tsx`, `src/components/DatabasePage.test.tsx`
- Modify: `src/components/Workspace.tsx`, `src/components/Sidebar.tsx` (the current database's name above the table list opens its page)

**Interfaces:**
- Consumes: Task 2 helpers; `switchDatabase`, `database`, `inTransaction` (Task 3); existing `parseDescribe`/`parseIndexes` (or their actual names in `src/sql/schema.ts`) and `countAll`.
- Produces: `DatabasePage(p: { name: string })`:
  - `SHOW CREATE DATABASE` + quoted name → the `Create Database` value in a `<pre>`.
  - `SHOW DATABASE STATUS LIKE '<name>'` (name through `quoteString`) → the row whose `Database` equals `name` case-insensitively (a valid name can contain `_`, which LIKE treats as a wildcard, so `a_b` may also match `axb`; picking the exact row avoids relying on LIKE escapes) → Tables, Size, Created, Format as a definition list.
  - When `name` equals the current database (case-insensitively): a table with one row per table: Table, Rows (`countAll`), Columns (`DESCRIBE` row count), Indexes (distinct `Key_name` count from `SHOW INDEX`), Primary key (the `PRIMARY` columns in `Seq_in_index` order, joined with `, `; empty when none).
  - Otherwise: a **Switch to this database** button calling `switchDatabase(name)`, disabled during a transaction with `Commit or roll back to switch database.`; after switching the metadata table loads.

- [ ] **Step 1: Tests:**
  - `shows the create statement and status`
  - `picks the exact row when LIKE matches more` (name `a_b`; fake returns rows `axb` and `a_b` → the status shown is `a_b`'s)
  - `current database shows table metadata` (two tables; counts, column count, index count, primary key `id, part`)
  - `other database offers a switch button, disabled during a transaction`
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: database page with creation statement and table metadata`

---

### Task 6: Integration tests against RustQL milestone 8, README

**Files:**
- Create: `server/databases.it.test.ts`
- Modify: `README.md`

- [ ] **Step 1: Start a test server** in WSL with the milestone 8 binary on the starting-database form, so existing integration tests keep their database: `target/release/rustql --serve /tmp/rqa-it/it.db --port 3399 --password itpw` (folder emptied first).
- [ ] **Step 2: Tests** (`describe.skipIf(!process.env.RUSTQL_TEST_PORT)`), through `connectMysql` and `runBatch` like `db.it.test.ts`; every database a test creates is named `rqa_it_<random>` and dropped in `afterEach`, also when the test fails:
  - `connect reports the starting database` (`it`)
  - `create, use, query, drop` (the session's `currentDatabase` follows the `USE`)
  - `status row parses` (`parseDatabaseStatus` on the live result: one row per database, the new one with `tables` 1 after a `CREATE TABLE`, `format` 5)
  - `drop refused while a second connection is in the database` (second `connectMysql`, `USE` there; drop → SqlError 1105 with the in-use message; close the second; drop succeeds)
  - `rename follows the current database`
  - `reconnect after the database was dropped continues in the server's starting database` (through `SessionStore` with the real connector)
  - `SHOW CREATE DATABASE matches the builder's quoting` (create `` `rqa_it_$x` ``; the statement names it in backticks)
- [ ] **Step 3: Run** `RUSTQL_TEST_PORT=3399 RUSTQL_TEST_PASSWORD=itpw npx vitest --run` → every file passes (old and new). Stop the server.
- [ ] **Step 4: README**: a "Databases" section: the picker, the overview, create/rename/drop rules (typed-name drop, in-use refusal, no switching during a transaction), and that it needs RustQL milestone 8 (start with `--datadir` or a `.db` file).
- [ ] **Step 5: Pre-commit set; commit** `test: database management against a live RustQL; docs: databases`
