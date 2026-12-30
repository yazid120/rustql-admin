# RustQL Admin: design

Date: 2026-12-29
Status: draft, awaiting approval
Repo: `rustql-admin` (new, separate from `RustQL` and `rustql-site`)

## 1. Intent

A small, local web tool for looking at and managing a RustQL database, in the spirit of phpMyAdmin but much smaller. You start a RustQL server on your machine, open the admin tool at `localhost`, and you can browse tables and rows, see a table's structure and indexes, insert, edit and delete rows, create and drop tables and indexes, and run any SQL with readable results and `EXPLAIN` plans.

Why: today the only ways in are the `rustql` shell and the `mysql` client. A visual tool makes the engine easier to demo, easier to poke at while developing it, and shows that RustQL's MySQL-compatible server works with a real client application.

## 2. Goals, non-goals, anti-goals

Goals:

- Runs locally with one command, against a RustQL server already running (default `127.0.0.1:3307`).
- Browse: table list, paginated rows, sort by a column.
- Manage data: insert, edit, delete rows through forms built from the table's columns.
- Manage schema: create table (form), drop table, create and drop index.
- Run SQL: free-form editor, multiple statements, result tables, MySQL error codes, an EXPLAIN button.
- Works only through RustQL's existing MySQL protocol server. No change to the RustQL repo.

Non-goals (left out because the engine does not support them yet, see §4):

- `ALTER TABLE` (edit or add a column, rename a table).
- More than one database, `CREATE DATABASE`.
- Users, privileges, server variables, status pages.
- Import or export (SQL dumps, CSV). A later addition, not this version.
- Being hosted publicly. This is a local tool only; the public, try-it-in-the-browser idea is the separate WASM playground.

Anti-goals (would make it a failure even if it works):

- An edit or delete that touches rows other than the one the user clicked.
- A web page the user happens to visit being able to drive the tool and change their database.
- The password being written to disk or browser storage.
- Feature creep toward full phpMyAdmin.

## 3. Constraints

- Separate repo `rustql-admin`; never modifies `RustQL` or `rustql-site`.
- TypeScript throughout. Frontend: Vite + React + TypeScript, the same stack as `rustql-site`. Backend: Node (24, already installed) + TypeScript.
- Small dependency set: `mysql2` for the backend. No UI or chart libraries; styled with Tailwind CSS at build time (since 2026-12-30, see `2026-12-30-tailwind-restyle-design.md`) in the site's clean light look (white background, dark text, rust-orange `#b7410e` accent).
- Talks to RustQL only over its MySQL protocol, as plain text queries through `mysql2`'s `query()`, with values escaped by the tool itself (see §7). Never `execute()`, because RustQL has no server-side prepared statements (`COM_STMT_*`).
- Backend listens on `127.0.0.1` only.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No credentials in the repo.

## 4. What RustQL offers (checked at commit 411358b)

What the tool can rely on:

- Login with `mysql_native_password`, `COM_QUERY`, `COM_PING`, `COM_INIT_DB`; multi-statement queries return one result per statement, and an error stops the batch there.
- `SHOW TABLES`; `SHOW DATABASES` (one database); `USE db`.
- `DESCRIBE t` returns `Field, Type, Null, Key, Default, Extra`.
- `SHOW INDEX FROM t` returns MySQL's columns (`Non_unique`, `Key_name`, `Seq_in_index`, `Column_name`, `Null`, ...).
- `SELECT ... WHERE ... ORDER BY ... LIMIT n OFFSET m`, `COUNT(*)`.
- `INSERT`, `UPDATE`, `DELETE`, `BEGIN`/`COMMIT`/`ROLLBACK`.
- `CREATE TABLE [IF NOT EXISTS]` with columns `name TYPE [NOT NULL] [DEFAULT expr] [AUTO_INCREMENT] [PRIMARY KEY] [UNIQUE]`, plus table-level `PRIMARY KEY (a, b)` and index clauses. `DROP TABLE [IF EXISTS]`.
- `CREATE [UNIQUE] INDEX name ON t (cols)`, `DROP INDEX name ON t`.
- `EXPLAIN` and `EXPLAIN ANALYZE` on `SELECT`, which return a plan tree as text.
- Types: `TINYINT`, `BOOLEAN`, `INT`, `BIGINT`, `DOUBLE`, `VARCHAR(n)`, `TEXT`, `DATE`, `DATETIME`.
- Backtick-quoted identifiers (`` ` `` doubled inside), string escapes `''` and `\'`.
- Errors carry MySQL codes and SQLSTATEs (for example `1146 (42S02)`).

Verified against a live RustQL server with `mysql2` 3.27 (spike, 2026-12-29). These all worked:

- login with a password, and `ping`
- `SHOW DATABASES`, `SHOW TABLES`, `DESCRIBE` and `SHOW INDEX`
- `?`-escaped values containing quotes, backticks and backslashes
- the `BIGINT` maximum and dates, which round-trip exactly with the options in §7
- `EXPLAIN`: one column named `EXPLAIN`, one row per plan line
- multi-statement batches
- the in-transaction bit of the server status: `serverStatus` is 3 after `BEGIN` and 2 after `COMMIT`

Findings the design relies on:

- The database name is the database file's name without extension (`demo.db` is `demo`), and there is exactly one. Connecting with a wrong name fails with `1049`.
- An `UPDATE` that changes no value reports 0 affected rows (RustQL counts changed rows, not matched rows).
- When a statement in the middle of a batch fails, `mysql2` returns only the error; the results before it are lost.
- `COUNT(*)` and other `BIGINT` results arrive as strings.

What it cannot do: `ALTER TABLE`, `information_schema`, `SHOW CREATE TABLE`, `SHOW VARIABLES`/`STATUS`, TLS, other users, `KILL`, subqueries, `UNION`, functions other than the five aggregates.

## 5. Approaches considered

1. **TypeScript web app plus a small Node backend using `mysql2` (chosen).** The backend speaks MySQL to RustQL and serves a JSON API to the React frontend. Needs no engine change, uses the stack you already have from the site, and it exercises RustQL's server the way a real application would.
2. **An HTTP admin endpoint built into the RustQL server.** One less process to run, but it means writing an HTTP server in std-only Rust inside the engine repo, and mixing a UI into the learning DBMS. Rejected: it touches the engine and grows its surface.
3. **PHP, like phpMyAdmin under Laragon.** `mysqli` already works against RustQL. Rejected: you chose TypeScript for the frontend, and a PHP app would share nothing with the site.

Decision: you chose a **local** tool (option 1). A public hosted demo was ruled out: it needs a hosted RustQL server, sandboxing and resets, and it overlaps with the planned browser playground.

## 6. What you'd see and do

### Starting it

```
# RustQL server running already (WSL): cargo run --release -p rustql-cli -- --serve demo.db
npm install
npm run dev      # development: Vite on :5173, API on :5174, Vite proxies /api
npm start        # built: one Node process serves the app and the API on :5174
```

The terminal prints the URL to open.

### Connect screen

Fields: host (`127.0.0.1`), port (`3307`), user (`root`), password (empty). There is no database field: after login the backend reads the single database from `SHOW DATABASES` and selects it, and the header shows its name. The "Connect" button shows RustQL's own error text on failure (wrong password, server not running: "Can't reach 127.0.0.1:3307. Is the RustQL server running?").

### Main screen

```
+--------------------------------------------------------------+
| ⬡ RustQL Admin    demo @ 127.0.0.1:3307           Disconnect |
+--------------+-----------------------------------------------+
| Tables       |  users                                        |
|  users    12 |  [Browse] [Structure] [SQL]                   |
|  orders  340 |  +-----------------------------------------+  |
|  items    40 |  | id | name  | age |              actions |  |
|              |  | 1  | ann   | 31  |        Edit   Delete |  |
| + New table  |  | 2  | bob   | NULL|        Edit   Delete |  |
|              |  +-----------------------------------------+  |
| SQL console  |  [+ Insert row]     rows 1-50 of 340  < 1 2 > |
+--------------+-----------------------------------------------+
```

- **Sidebar:** tables from `SHOW TABLES` with a row count beside each (`SELECT COUNT(*)`), "New table", and "SQL console" (the SQL tab without a table selected). A "Refresh" control reloads the list.
- **Browse tab:** 50 rows a page, with previous/next and page numbers. Click a column header to sort (`ORDER BY col ASC/DESC`). `NULL` is shown distinct from the string `"NULL"` (greyed italic). Long text is truncated in the cell, full value on hover and in the edit form.
- **Insert / Edit row:** a form built from `DESCRIBE`: one field per column with an input for its type (number for integer types, number with decimals for `DOUBLE`, text with max length for `VARCHAR(n)`, textarea for `TEXT`, date and date-time inputs, a checkbox for `BOOLEAN`/`TINYINT(1)`). A "NULL" checkbox for nullable columns. `AUTO_INCREMENT` columns may be left empty on insert. The form shows the SQL it will run before you confirm.
- **Delete row:** asks to confirm, shows the `DELETE` statement.
- **Structure tab:** columns table (straight from `DESCRIBE`), indexes table (grouped from `SHOW INDEX`, multi-column indexes listed in order), "Add index" form (name, columns in order, unique), "Drop" on each non-primary index, and "Drop table" at the bottom.
- **New table form:** table name; rows of column definitions (name, type, length for `VARCHAR`, not null, default, auto increment, primary key, unique) with add/remove row; a live preview of the `CREATE TABLE` statement; "Create".
- **SQL tab:** a textarea (Ctrl+Enter runs), "Run" and "Explain" buttons. The backend splits the text into statements (semicolons inside quotes, backticks and comments do not split) and runs them one at a time, stopping at the first error, so the results before an error are kept. Each statement's result is shown in order: a result table, or "N rows affected (last insert id M)", or the error as `ERROR 1146 (42S02): Table 'demo.nope' doesn't exist`. Explain shows the plan tree in monospace. After DDL the sidebar refreshes.

## 7. Rules that matter

- **Row identity.** Edit and delete are offered only on tables with a primary key, and address the row with `WHERE` on every primary key column, using the values as loaded. A table without a primary key is browsable and insertable, with a note: "Rows can be edited or deleted only in tables with a primary key." An edit sends only the columns the user changed; saving with nothing changed runs no query. RustQL reports 0 affected rows for an update that changes no value, so a 0 result is followed by a `SELECT` on the primary key:

- If the row is gone (or its key changed), the user is told "This row no longer exists" and the page reloads.
- Otherwise the save counts as done.

A delete that affects 0 rows gives the same message. Concurrent edits to non-key columns by another session are not detected (last write wins), as in phpMyAdmin.
- **Quoting.** Every identifier the tool puts into SQL is backtick-quoted with embedded backticks doubled; every value goes through the tool's own string escaper, which follows RustQL's lexer: `\` becomes `\\`, `'` becomes `''`, NUL becomes `\0`, and everything else (including carriage returns) is left raw. Not `mysql2`'s escaping: it writes a carriage return as `\r`, which RustQL reads as the letter `r` (found while planning, 2026-12-29). The frontend builds every statement, so the SQL a form previews is exactly the SQL that runs. Free SQL in the SQL tab is sent as typed.
- **Confirmation.** Drop table, drop index and delete row always ask, naming the object.
- **Values.** The backend asks `mysql2` for `dateStrings: true` and `supportBigNumbers` + `bigNumberStrings`, so dates are never shifted by time zone and `BIGINT` values never lose precision.
- **Sessions and password.** Connecting opens one `mysql2` connection held by the backend for that browser session, identified by a random session id in an `HttpOnly`, `SameSite=Strict` cookie. The password is kept only in the backend process memory for the life of the session, so "Reconnect" after a lost connection is one click. It is never sent back to the browser, put in browser storage, logged, or written to disk. Disconnect, or 30 minutes idle, closes the connection and forgets the password.
- **Transactions.** The session behaves like one `mysql` client session: a `BEGIN` typed in the SQL tab stays open, and later form edits, deletes and counts run inside it. While the server status says a transaction is open:
  - The header shows a "Transaction open" badge with Commit and Rollback buttons.
  - Drop table, Create index and Drop index warn that they commit the open transaction first.
  - Disconnect warns that it rolls the transaction back. An idle close also rolls it back, and the reconnect message says so.
- **Other websites cannot drive it.** The backend binds `127.0.0.1`, rejects requests whose `Host` header is not `localhost` or `127.0.0.1` with its port (stops DNS rebinding), and requires every API request to be JSON with a custom header (for example `X-RustQL-Admin: 1`), which a cross-site form or image cannot send.
- **Errors.** Every RustQL error reaches the screen with its code and message; network loss to RustQL shows "Lost connection to RustQL" with a Reconnect button.

## 8. Calls made after the builder check

These were settled without you; check them while reading:

- Edit conflicts: only a vanished row is detected, not another session's change to non-key columns (§7).
- Statement splitting happens in the backend, so a failing batch still shows the earlier results (§6).
- One connection per session, behaving like a `mysql` session, with a "Transaction open" badge and warnings (§7).
- The password stays in backend memory for the session so Reconnect works (§7).
- No database field on the connect screen, because a RustQL server has exactly one database (§6).

## 9. Left to the builder

- API shape (routes, JSON payloads), file layout, component breakdown.
- Whether the backend uses `node:http` or a tiny router, as long as dependencies stay minimal.
- How sorting interacts with pagination on large tables (plain `ORDER BY ... LIMIT ... OFFSET` is fine for this version).
- Test strategy details. Expected: unit tests for SQL building and quoting, API tests against a fake database interface, component tests with Vitest + Testing Library as in the site, plus an integration suite run against a real RustQL server when one is reachable (skipped otherwise).
- Exact styling within the site's look.
