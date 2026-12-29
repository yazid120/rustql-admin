# Users and privileges

## Intent

RustQL Admin gets a Users & privileges page, like phpMyAdmin's "User
accounts" tab: list the server's accounts, create, rename and drop them,
change passwords, and see and edit what each account may do.

It builds on RustQL milestone 9 (user accounts and privileges, design in
the RustQL repo: `docs/superpowers/specs/2026-12-29-milestone-9-users-design.md`),
which stores accounts in a `mysql` database and enforces privileges with
MySQL's statements and errors. Why: the admin tool covers the engine's
features, and RustQL is a learning and portfolio project.

## Goals

- A **Users** page: every account with its host and a summary of where it
  holds privileges; New user, Drop (typed confirmation), Rename, Change
  password.
- A **User** page per account: its `SHOW GRANTS` lines and a grants editor
  (level, then privilege checkboxes) that applies `GRANT`/`REVOKE`.
- Logging in as any account (the login form already has a User box) and
  seeing who you are in the header.
- Every statement previewed before it is sent, as everywhere else in the
  tool.

## Non-goals

- Anything milestone 9 doesn't do: column privileges, roles, host
  patterns beyond `%` and `localhost`, password policies.
- Editing the grant tables directly (they're ordinary tables; the SQL tab
  can do it, followed by `FLUSH PRIVILEGES`).
- Working against RustQL before milestone 9 (the page shows the engine's
  error there).

## Anti-goals

- Hiding the engine's refusals: an account without the right privilege
  sees MySQL's error (1142, 1044, 1227) where it happens, not a blank page.
- Sending SQL that differs from the preview, with one exception:
  passwords show as `'•••'` in previews of `CREATE USER … IDENTIFIED BY`
  and `ALTER USER … IDENTIFIED BY` (the text sent carries the real one).

## Approaches

- **Read users through the SQL tab's connection** with `USE mysql`, then
  back: breaks if a transaction is open, and moves the current database
  everywhere for a moment. Rejected.
- **Read users through a second, short-lived connection opened on the
  `mysql` database (chosen):** RustQL has no qualified names
  (`mysql.user`), so this is the only clean read. The backend already
  holds the login details for reconnects. One small read-only route.
- **A non-MySQL statement in the engine to list users:** would work but
  breaks MySQL parity. Rejected.

## Design

### Backend

- New route `GET /api/users` (session-guarded like the others): opens a
  connection with the session's credentials and database `mysql`, runs
  `SELECT User, Host FROM user ORDER BY User, Host`, closes it, and returns
  `{ users: { user: string; host: string }[] }`. Engine errors (1044 when
  the account has no privilege on `mysql`, 1142 without `SELECT` on
  `user`) come back in the usual error shape and render as usual.
- `SessionInfo` gains `user: string` (the login user), and `accountUser`
  and `accountHost` (from `SELECT CURRENT_USER()` at connect and at every
  reconnect, split at the last `@`, e.g. `ana` and `%`).
- Everything that changes accounts or grants is SQL built by the frontend
  and sent through `/api/query`, as now.

### SQL builders (frontend, pure, tested)

- `accountSql(user, host)`: `'user'@'host'` through the existing
  `quoteString`.
- `createUser(user, host, password)`, `dropUser(user, host)`,
  `renameUser(from, to)`, `alterPassword(user, host, password)`.
- `grant(privs, level, account, withGrantOption)`, `revoke(privs, level,
  account)`, `showGrants(account)`.
- `level`: `{ kind: 'global' } | { kind: 'database'; db } | { kind:
  'table'; db; table }` → `*.*`, `` `db`.* ``, `` `db`.`table` `` via
  `quoteIdent`.
- Validation in forms: user 1-32 characters, not empty; host `%` or
  `localhost` (a select, default `%`); password may be empty but the form
  asks to type it twice and refuses a mismatch with
  `Passwords don't match.`

### Parsing `SHOW GRANTS`

`parseGrants(rows)` turns the lines into `{ level, privs: string[],
grantOption: boolean }[]`, relying on milestone 9's fixed format:
`GRANT {privs|USAGE|ALL PRIVILEGES} ON {*.*|`db`.*|`db`.`t`} TO …[ WITH
GRANT OPTION]`. `ALL PRIVILEGES` expands to the level's full list; `USAGE`
is an empty list. Unknown lines are shown raw and left out of the editor.

### Navigation

- Sidebar: a **Users** button next to **Databases** opens `{ kind:
  'users' }`. Rows on the Users page open `{ kind: 'user'; user; host }`;
  the sidebar doesn't list users.
- Header: `{accountUser}@{accountHost} · {database or 'no database'} @ {server}`, e.g.
  `ana@% · shop @ 127.0.0.1:3307`.

### Users page

- Table: User, Host, Privileges (a summary from each account's `SHOW
  GRANTS`: `global` if it holds any global privilege, then the database
  and table levels, e.g. `global, shop.*, shop.orders`; `none` if only
  `USAGE`). One `SHOW GRANTS FOR` per account, loaded after the list.
  If `SHOW GRANTS FOR` is refused, the cell shows `—` with the error in
  its `title`.
- **New user**: User, Host, Password, Confirm password, live preview of
  `CREATE USER …` (password masked), Run. Afterwards the list reloads and the new user's
  page opens.
- **Rename**: new user and host, preview of `RENAME USER …`.
- **Change password**: Password, Confirm, preview of `ALTER USER … IDENTIFIED
  BY …` (password masked in the preview, see Anti-goals).
- **Drop**: a dialog with `This drops the account {user}@{host} and all
  its privileges.`, a box labelled `Type {user}@{host} to confirm`, and
  when it's the logged-in account, also
  `This is the account you are logged in as.`
- Refusals (1227 without `CREATE USER`, 1396) show in the form or dialog
  with the existing error rendering.

### User page

- Heading `{user}@{host}`, its `SHOW GRANTS` lines in a `<pre>`.
- **Grants editor**:
  - Level: Global, Database (a picker of `SHOW DATABASES`), or Table
    (database picker, then a table picker filled by `SHOW TABLES FROM
    db`).
  - Checkboxes for the privileges valid at that level (global adds
    `CREATE USER`, `RELOAD`, `SUPER`), plus `GRANT OPTION`, pre-ticked
    from the parsed grants at exactly that level; an "All" toggle.
  - Apply sends one statement batch: a `GRANT` for newly ticked
    privileges (with `WITH GRANT OPTION` if newly ticked), a `REVOKE` for
    unticked ones, previewed live; nothing to send disables Apply. After
    it runs, the grants reload.
- Buttons for Rename, Change password and Drop as on the Users page.

### Databases page

- `mysql` shows a `system` tag; its Rename and Drop are not offered (the
  engine refuses them with 3552 anyway).

### Rules settled after review (my calls)

- **`/api/users` errors**: a SQL refusal comes back as 200 with `{ error:
  SqlFailure }`, the same shape as `/api/query`, and renders the same way.
  `connectMysql` gains an optional database argument.
- **Passwords never echo back**: the backend replaces the string literal
  after `IDENTIFIED BY` and in `SET PASSWORD … = '…'` with `'•••'` in the
  SQL it returns with results and errors (this covers the SQL tab too).
- **Changing your own account from the forms** (password, rename, drop):
  after it succeeds, the tool disconnects and shows the login screen with
  `Your account changed; log in again.` Done from the SQL tab instead, the
  stored login goes stale and a later reconnect shows the engine's 1045 as
  usual.
- **Open transaction**: every account form, dialog and Apply shows
  `This commits the open transaction first.` (as Drop database does)
  instead of being disabled; the engine commits implicitly.
- **Grants editor statements**: `REVOKE` first, then `GRANT`, in one batch
  that stops at the first error; the error shows and the grants reload
  either way. Lists are always explicit (no `ALL PRIVILEGES` sent).
  Ticking only `GRANT OPTION` sends `GRANT USAGE ON … WITH GRANT OPTION`;
  unticking it sends `REVOKE GRANT OPTION ON … FROM …`.
- **Rename database** (existing dialog) gains a line: `Privileges granted
  on {name} stay with the old name.` (milestone 9 leaves grants on the old
  name.)

### Fixed copy (verbatim)

- `Users`, `New user`, `Change password`, `Passwords don't match.`
- `This drops the account {user}@{host} and all its privileges.`
- `Type {user}@{host} to confirm`
- `This is the account you are logged in as.`
- `none` (Privileges summary when only `USAGE`), `system` (Databases tag)
- `Your account changed; log in again.`
- `This commits the open transaction first.` (existing copy, reused)
- `Privileges granted on {name} stay with the old name.`

## Testing

- Unit: builders (quoting, levels, `WITH GRANT OPTION`), `parseGrants`
  (all line forms, `ALL PRIVILEGES`, `USAGE`, grant option, unknown
  lines), the GRANT/REVOKE diff, form validation.
- Component (fake API): Users list and summaries, New/Rename/Password/Drop
  dialogs with previews and errors, the grants editor at each level,
  header account, `mysql` tag on the Databases page.
- Integration against a live milestone 9 server: create a user, grant at
  each level, log in as it (second session) and see a refused statement's
  1142, revoke, rename, change password and log in with the new one, drop;
  `/api/users` refused for an account without privileges on `mysql`.
- README: a Users section, and that it needs RustQL milestone 9.

## Left to the builder

Layout and styling within the existing look, component split, and how
the summary requests are batched.
