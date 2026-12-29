# RustQL Admin: database management

## Intent

The user wants RustQL Admin to manage databases, not only the tables of
one:

- display all available databases;
- create databases;
- drop databases;
- rename databases (if the engine supports it);
- display database size;
- show database creation information;
- browse database metadata;
- switch between databases.

RustQL is gaining several databases per server in its milestone 8 (design:
`docs/superpowers/specs/2026-12-29-milestone-8-databases-design.md` in the
RustQL repo). This document covers only the admin tool's side, built after
the engine side exists. Everything here is ordinary SQL sent to RustQL; the
tool never touches database files itself.

## Goals

- See every database with its size, table count, creation time and format.
- Create, drop and rename databases from the UI, with the SQL shown before
  it runs, as the New table form does today.
- Switch the working database from the sidebar; Browse, Structure, New
  table and SQL then work in it.
- A per-database page with its creation statement and a metadata summary
  of its tables.

## Non-goals

- Anything the engine does not support (cross-database queries, users and
  grants, character sets, copying a database, export/import).
- Supporting older RustQL servers without the milestone 8 statements:
  against one, the database screens show the server's error.

## Engine statements used

`SHOW DATABASES`, `SHOW DATABASE STATUS`, `SHOW CREATE DATABASE name`,
`CREATE DATABASE name`, `DROP DATABASE name`, `RENAME DATABASE a TO b`,
`USE name`, `SELECT DATABASE()`, plus the existing `SHOW TABLES`,
`DESCRIBE`, `SHOW INDEX` and `COUNT(*)` queries.

Engine rules the UI must respect:
- Switching database is refused while a transaction is open.
- Dropping or renaming a database another connection is using fails with
  ERROR 1105.
- A connection may have no current database (`DATABASE()` is NULL) when
  the server was started with `--datadir`, or after dropping its own
  current database.

## Design

### Session and backend

- After login the backend no longer picks the first database and runs
  `USE`. It asks `SELECT DATABASE()` and keeps the answer, which may be
  none. `SessionInfo.database` becomes `string | null`.
- After every `/api/query` call the backend runs `SELECT DATABASE()` and
  returns the current database with the result, so a `USE`, `DROP
  DATABASE` or `RENAME DATABASE` typed in the SQL tab is reflected
  everywhere. (One extra local round trip per call; simpler and more
  reliable than parsing the SQL.)
- Reconnect (`/api/reconnect`) runs `USE` for the remembered database. If
  that cannot be selected (for example ERROR 1049, it was dropped
  meanwhile), the session continues in the database the new connection
  reports, which is the server's starting database (none under
  `--datadir`).
- No new backend routes: create, drop, rename and switch are SQL built by
  the frontend's pure builders and sent through `/api/query`, keeping the
  rule that the preview is exactly what is sent.

### SQL builders (frontend)

`createDatabase(name)`, `dropDatabase(name)`, `renameDatabase(from, to)`,
`useDatabase(name)`, all with backtick quoting through the existing
`quoteIdent`. Name validation in the forms follows the engine's rule (1 to
64 characters from `A-Z a-z 0-9 _ $`), with the engine's own error shown
if it still refuses.

### Sidebar

- At the top, a database picker (a select listing `SHOW DATABASES`), with
  "No database" shown when there is none. Choosing one sends `USE`; the
  table list, counts and open tab reload for the new database.
- While a transaction is open, the picker is disabled with the note
  "Commit or roll back to switch database."
- Below the picker, a **Databases** link opens the overview page.
- With no current database, the table list is replaced by "Choose a
  database" and the New table button is hidden.

### Databases overview page

- A table from `SHOW DATABASE STATUS`: Database, Tables, Size (data plus
  log, shown as B / KB / MB with the exact byte count in a tooltip),
  Created (local time; "unknown" when NULL), Format, and per-row actions:
  **Use**, **Rename**, **Drop**. The current database is marked.
- A **New database** button opens a small form: name field, live SQL
  preview, Run. On success the list reloads; the tool does not switch to
  the new database.
- **Drop** opens the confirm dialog with the SQL, and requires typing the
  database's name to enable the button (stronger than table drop, because
  it removes every table). On success the list reloads; if it was the
  current database, the session now has none.
- **Rename** opens a form with the new name and the SQL preview. On
  success the list reloads and, if it was the current database, the
  sidebar follows the new name.
- A refused drop or rename (in use by another connection) shows the
  engine's message in the dialog, as other dialogs show errors today.

### Database page

- Clicking a database name (in the overview or the sidebar heading) opens
  its page:
  - the `SHOW CREATE DATABASE` statement in a code block;
  - the status values from `SHOW DATABASE STATUS LIKE '<name>'`;
  - a metadata table of its tables: name, row count, column count, index
    count, primary key columns.
- The metadata table needs the database to be current (the engine has no
  cross-database queries). For the current database it loads at once; for
  another database it shows a **Switch to this database** button instead
  (disabled with the same note during a transaction).

### Header

- Shows `<database> @ <server>`, or `no database @ <server>`.

## Testing

- Unit tests for the builders and name validation.
- Component tests with the fake API for the picker (switch, disabled
  during a transaction), the overview (sizes, NULL creation time, actions),
  the typed-name drop confirmation, rename following the current database,
  and the no-database state.
- Integration tests against a live RustQL started with `--datadir` on a
  temporary folder: create, switch, drop, rename, the in-use refusal from a
  second connection, and the backend's database tracking after a `USE`
  typed in the SQL tab.

## Left to the builder

- Exact layout and styling within the existing look.
- How the per-table metadata queries are batched.
- Size formatting details.

## Calls I made (not discussed with the user)

- The backend re-reads `DATABASE()` after every query instead of parsing
  SQL.
- Drop requires typing the database name.
- Creating a database does not switch to it.
- No support for pre-milestone-8 servers beyond showing their error.
