# RustQL Admin

A small local web admin tool for RustQL: browse tables, edit rows, manage indexes and tables, and run SQL, all through RustQL's MySQL protocol server. It is a React frontend served by a thin Node backend that holds one `mysql2` connection per browser session. It is meant for a developer's own machine, not for shared hosting.

## Requirements

- Node 24 or newer.
- A running RustQL server, started from the RustQL repo:

  ```
  cargo run --release -p rustql-cli -- --serve demo.db
  ```

  It listens on `127.0.0.1:3307` by default; `--port N` and `--password PW` are available. The database name is the db file's name without its extension (`demo.db` gives `demo`).

On Windows, RustQL builds and runs in WSL on this setup; WSL forwards `127.0.0.1` ports to Windows, so the admin tool, running natively, reaches it at `127.0.0.1:3307`.

## Usage

```
npm install
npm run dev            # backend on 5174 plus Vite on 5173; open http://localhost:5173
```

or a production-style run:

```
npm run build
npm start              # open http://localhost:5174
```

Set `PORT` to change the backend port. Fill in host, port, user and password on the connect screen; the single database is selected automatically.

Styles use Tailwind CSS; the theme colours are in `src/styles/global.css` and the shared pieces in `src/components/ui.tsx`.

## Features

- Table list with row counts, refresh, and a SQL console entry.
- Browse: 50 rows per page, page numbers, click a header to sort, `NULL` shown distinct from the text "NULL".
- Insert, edit and delete rows (tables with a primary key) through a form built from `DESCRIBE`, with the exact SQL previewed before it runs.
- Structure: columns, indexes (including multi-column), add and drop index, drop table.
- New table form with a live `CREATE TABLE` preview.
- SQL tab: multi-statement scripts (Ctrl+Enter), per-statement results, `Explain` plan view.
- Transaction awareness: an open transaction is flagged, and disconnecting rolls it back.

## Databases

Needs RustQL milestone 8 or newer: start the server with `--datadir <folder>` (a folder of databases) or with a `.db` file (one starting database).

- The sidebar picker switches the current database; the header shows `{user}@{host} · {database} @ {server}`, or `no database` in place of the database when none is selected. Typing `USE other` in the SQL tab is followed by the picker, table list and header.
- The Databases overview lists every database with its size, creation time and tables, and creates, renames and drops them. Each database has its own page with its creation statement and a summary of its tables.
- Names are 1 to 64 characters from `A-Z a-z 0-9 _ $`.
- Dropping needs the database's name typed to confirm. The engine refuses to drop a database another connection is using.
- Switching database is refused while a transaction is open (commit or roll back first); the picker and the switch button are disabled meanwhile.

## Users and privileges

Needs RustQL milestone 9 or newer (it creates `mysql.db` in the data folder; starting the server with `--password` resets root's password).

- The Users page lists the accounts in `mysql.user` (read over a short second connection opened on the `mysql` database) and creates, renames, changes passwords and drops them. Accounts are `user@host`: the user is 1 to 32 characters, the host is `%` or `localhost`.
- Each account has its own page showing its `SHOW GRANTS`. The grants editor works at global, database and table level and sends only the difference as `GRANT` / `REVOKE` statements, with the exact SQL previewed before it runs.
- Passwords are masked in previews and in every SQL string the backend echoes back (after `IDENTIFIED BY` and after `SET PASSWORD ... =`); the statement actually sent carries the real one.
- Changing or renaming the account you are logged in as logs you out (`Your account changed; log in again.`); log in again with the new name or password.
- An account without privileges on `mysql` or without `CREATE USER` gets the engine's refusal instead of a list (error 1044 when listing users); creating a user without `CREATE USER` is refused with error 1227.

## Limits

These come from the engine, not the tool:

- No `ALTER TABLE`: columns cannot be changed after creation.

## Security notes

- The backend binds `127.0.0.1` only (port `5174`).
- Every API request needs the header `X-RustQL-Admin: 1`; POSTs must be `application/json`; `Host` must be `localhost` or `127.0.0.1` on the right port; a present `Origin` must match. Anything else gets 403, which blocks cross-site and DNS-rebinding requests.
- The session cookie is `HttpOnly` and `SameSite=Strict`, with a 30 minute idle timeout.
- The connection from the backend to RustQL is plain TCP with no TLS, so use it with a RustQL on localhost only.
- The password is kept in backend memory for the session only; it is never returned, logged or written to disk.

## Tests

```
npx vitest --run      # unit and component tests, single run (npm test starts watch mode)
npm run lint
```

Integration tests (`server/*.it.test.ts`) are skipped unless a RustQL server is reachable through these variables:

```
RUSTQL_TEST_PORT=3399 RUSTQL_TEST_PASSWORD=<password> npx vitest --run
```

That form is bash/WSL syntax. In PowerShell:

```
$env:RUSTQL_TEST_PORT='3399'; $env:RUSTQL_TEST_PASSWORD='<password>'; npx vitest --run
```

Start a throwaway server for them (from WSL, in the RustQL checkout):

```
rm -rf /tmp/rqa-it && mkdir -p /tmp/rqa-it; target/release/rustql --serve /tmp/rqa-it/it.db --port 3399 --password <password>
```
