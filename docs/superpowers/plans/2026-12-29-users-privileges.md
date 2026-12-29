# RustQL Admin: users and privileges. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Users page and a per-user page in RustQL Admin: list accounts, create, rename, change passwords, drop, and view and edit each account's grants, against RustQL milestone 9.

**Architecture:** The backend learns who is logged in (`CURRENT_USER()`), gains one read-only route `GET /api/users` that reads `mysql.user` over a short-lived second connection opened on the `mysql` database, and masks passwords in the SQL it echoes. Everything else is frontend: pure builders and a `SHOW GRANTS` parser in `src/sql/users.ts`, then two pages sending SQL through `/api/query`.

**Tech Stack:** As the existing tool: Vite + React 19 + TypeScript frontend, Node 24 backend (`node server/main.ts`), `mysql2`, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-29-users-privileges-design.md` (engine side: `c:\laragon\www\RustQL\docs\superpowers\specs\2026-12-29-milestone-9-users-design.md`).

**Prerequisite:** RustQL milestone 9 built in WSL (branch `milestone-9-users`). Unit and component tests don't need it; Task 6's integration tests do.

## Global Constraints

- Every constraint in `docs/superpowers/plans/2026-12-29-admin-tool.md` → Global Constraints still binds (runtime dependencies, `query()` only, own `quoteString`/`quoteIdent`, guard, cookie, look, fixed copy, error and OK rendering, commit trailer, no credentials).
- Branch `users`. Never modify the RustQL repo.
- Accounts: user 1-32 characters, not empty; host `%` or `localhost` (a select, default `%`).
- Privileges, in this display and statement order: `SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX` at every level; `CREATE USER, RELOAD, SUPER` at global only; `GRANT OPTION` at every level (shown last).
- `SHOW GRANTS` lines (milestone 9's fixed format): ``GRANT {privs|USAGE|ALL PRIVILEGES} ON {*.*|`db`.*|`db`.`t`} TO `user`@`host`[ WITH GRANT OPTION]``, privs joined by `, `.
- Passwords: previews show `'•••'` in place of the password literal; the SQL sent carries the real one; the backend masks the literal after `IDENTIFIED BY` and after `SET PASSWORD … =` in every echoed `sql` field (results and errors).
- New fixed copy (verbatim):
  - `Users`, `New user`, `Change password`, `Passwords don't match.`
  - `This drops the account {user}@{host} and all its privileges.`
  - `Type {user}@{host} to confirm`
  - `This is the account you are logged in as.`
  - `none` (Privileges summary when only `USAGE`), `system` (Databases tag)
  - `Your account changed; log in again.`
  - `This commits the open transaction first.` (existing copy, reused)
  - `Privileges granted on {name} stay with the old name.`
  - `User must be 1-32 characters.`
- Header: `{accountUser}@{accountHost} · {database or 'no database'} @ {server}`.
- Test commands: `npx vitest --run` (unit and component); integration: `RUSTQL_TEST_PORT=<port> RUSTQL_TEST_PASSWORD=<pw> npx vitest --run`. Before each commit: `npx vitest --run`, `npm run build`, `npm run lint`, all clean.

## Review Focus

1. A password containing a quote or backslash (`it's\`): the statement sent logs in afterwards with exactly that password, and no echoed SQL shows it. (Task 1 and Task 6 tests.)
2. A user name with odd characters (`a b`, `o'neil`, `x@y`): created, listed, its page opens, its grants edit, the header shows it (split at the last `@`). (Task 2 and Task 6 tests.)
3. Logged in as an account without `CREATE USER` or privileges on `mysql`: the Users page shows the engine's 1044 rather than a blank list, and nothing else in the tool breaks. (Task 4 and Task 6 tests.)
4. The grants editor at table level for a database other than the current one: the table picker lists that database's tables (`SHOW TABLES FROM`), and Apply grants on `` `db`.`t` `` without switching database. (Task 5 test.)
5. Changing your own password from the forms: you're logged out with `Your account changed; log in again.` and can log in with the new password. (Task 4 and Task 6 tests.)

---

### Task 1: Backend: who is logged in, the users route, password masking

**Files:**
- Modify: `shared/api.ts`, `server/db.ts`, `server/sessions.ts`, `server/app.ts`, `src/api.ts`, `src/test/fakeApi.ts`
- Create: `server/mask.ts`, `server/mask.test.ts`
- Test: `server/app.test.ts`, `server/sessions.test.ts`

**Interfaces:**
- Produces:
  - `SessionInfo` gains `user: string` (login user), `accountUser: string`, `accountHost: string`.
  - `connectMysql(c: ConnectRequest, database?: string)`: passes `database` to mysql2 when given; also runs `SELECT CURRENT_USER()` and returns `{ conn, database, account: { user: string; host: string } }` (split at the last `@`). The `Connector` type follows.
  - `SessionStore.create` and `reconnect` store `account` on the session (refreshed at every reconnect).
  - `GET /api/users` → `{ users: { user: string; host: string }[] } | { error: SqlFailure }` (status 200 either way; guarded like the other routes; 401 without a session). It opens `connectMysql(s.creds, 'mysql')`, runs `SELECT User, Host FROM user ORDER BY User, Host`, closes the connection in a `finally`. A `SqlError` at connect or query → `{ error }` with `sql` set to the statement (or `''` at connect). A non-SQL connect failure → the existing `connect` error shape.
  - `maskPasswords(sql: string): string` (`server/mask.ts`): replaces the string literal (single- or double-quoted, honouring doubled quotes and backslash escapes) that follows `IDENTIFIED BY` or `SET PASSWORD [FOR acct] =` (keywords case-insensitive, any whitespace) with `'•••'`. Applied in `/api/query` to every `results[].sql` and `error.sql`.
  - `Api.users(): Promise<{ users: { user: string; host: string }[] } | { error: SqlFailure }>` in `src/api.ts`; `fakeApi` gets a settable users answer.

- [ ] **Step 1: Tests**
  - `mask.test.ts`:

```ts
expect(maskPasswords("CREATE USER 'a'@'%' IDENTIFIED BY 'pw'")).toBe("CREATE USER 'a'@'%' IDENTIFIED BY '•••'")
expect(maskPasswords("alter user a identified   by 'it''s\\\\'")).toBe("alter user a identified   by '•••'")
expect(maskPasswords('SET PASSWORD = "x"')).toBe("SET PASSWORD = '•••'")
expect(maskPasswords("SET PASSWORD FOR 'a'@'localhost' = 'x'; SELECT 'IDENTIFIED BY'")).toBe("SET PASSWORD FOR 'a'@'localhost' = '•••'; SELECT 'IDENTIFIED BY'")
expect(maskPasswords('SELECT 1')).toBe('SELECT 1')
```
  - `app.test.ts`: `session reports the account` (fake connector account `{ user: 'ana', host: '%' }` → `GET /api/session` has `user`, `accountUser: 'ana'`, `accountHost: '%'`); `users route lists accounts` (fake second connection answers rows `[['ana','%'],['root','%']]` → `{ users: [{user:'ana',host:'%'},{user:'root',host:'%'}] }`, and the fake connector saw database `'mysql'` and the connection was closed); `users route returns a refusal` (fake connect throws `SqlError` 1044 → `{ error: { code: 1044, … } }`, status 200); `query echoes masked passwords` (batch `ALTER USER a IDENTIFIED BY 'pw'` → `results[0].sql` contains `'•••'`, not `pw`; same for a failing statement's `error.sql`).
  - `sessions.test.ts`: `reconnect refreshes the account` (second connect returns `bo@localhost` → session account updated).
- [ ] **Step 2: Run, expect failure.** `npx vitest --run server`
- [ ] **Step 3: Implement.** Existing integration tests keep passing (`db.it.test.ts` may assert the account is `root@%`).
- [ ] **Step 4: Run** → PASS; pre-commit set.
- [ ] **Step 5: Commit** `feat(server): logged-in account, users route, masked passwords`

---

### Task 2: Builders, grant parsing and the grants diff

**Files:**
- Create: `src/sql/users.ts`, `src/sql/users.test.ts`

**Interfaces:**
- Produces (`src/sql/users.ts`):
  - `type Host = '%' | 'localhost'`; `interface AccountName { user: string; host: string }`
  - `type GrantLevel = { kind: 'global' } | { kind: 'database'; db: string } | { kind: 'table'; db: string; table: string }`
  - `type Priv = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'CREATE' | 'DROP' | 'ALTER' | 'INDEX' | 'CREATE USER' | 'RELOAD' | 'SUPER'`
  - `privsFor(level: GrantLevel): Priv[]` (order of Global Constraints)
  - `validUser(user: string): boolean` (1-32 characters)
  - `accountSql(a: AccountName): string` → `quoteString(user)@quoteString(host)`
  - `levelSql(l: GrantLevel): string` → `*.*`, `` `db`.* ``, `` `db`.`t` `` (via `quoteIdent`)
  - `createUser(a, password, opts?: { mask?: boolean }): string` → `CREATE USER {acct} IDENTIFIED BY {pw}`; `mask` puts `'•••'` in place of the literal. `alterPassword(a, password, opts?)` → `ALTER USER {acct} IDENTIFIED BY {pw}`. `dropUser(a)` → `DROP USER {acct}`; `renameUser(from, to)` → `RENAME USER {a} TO {b}`; `showGrants(a)` → `SHOW GRANTS FOR {acct}`.
  - `interface Grant { level: GrantLevel; privs: Priv[]; grantOption: boolean }`
  - `parseGrants(lines: string[]): { grants: Grant[]; unknown: string[] }` — `ALL PRIVILEGES` expands with `privsFor(level)`; `USAGE` → `[]`; a line it can't read goes to `unknown`.
  - `summarize(grants: Grant[]): string` → `global` when the global level has any privilege or grant option, then `db.*` and `db.table` levels in order, joined by `, `; `none` when nothing.
  - `grantChanges(account: AccountName, level: GrantLevel, before: { privs: Priv[]; grantOption: boolean }, after: { privs: Priv[]; grantOption: boolean }): string[]` → at most two statements, `REVOKE` first: `REVOKE {removed privs[, GRANT OPTION]} ON {level} FROM {acct}`, then `GRANT {added privs} ON {level} TO {acct}[ WITH GRANT OPTION]`; adding only the option → `GRANT USAGE ON {level} TO {acct} WITH GRANT OPTION`; removing only the option → `REVOKE GRANT OPTION ON {level} FROM {acct}`; lists in `privsFor` order; no change → `[]`.

- [ ] **Step 1: Tests**

```ts
const ana = { user: 'ana', host: '%' }
expect(accountSql({ user: "o'neil", host: 'localhost' })).toBe("'o''neil'@'localhost'")
expect(levelSql({ kind: 'table', db: 'shop', table: 'or`ders' })).toBe('`shop`.`or``ders`')
expect(createUser(ana, "it's")).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY 'it''s'")
expect(createUser(ana, 'pw', { mask: true })).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY '•••'")
expect(createUser(ana, '')).toBe("CREATE USER 'ana'@'%' IDENTIFIED BY ''")
expect(renameUser(ana, { user: 'bo', host: 'localhost' })).toBe("RENAME USER 'ana'@'%' TO 'bo'@'localhost'")
expect(validUser('')).toBe(false); expect(validUser('a'.repeat(32))).toBe(true); expect(validUser('a'.repeat(33))).toBe(false)
expect(parseGrants([
  'GRANT USAGE ON *.* TO `ana`@`%`',
  'GRANT SELECT, INSERT ON `shop`.* TO `ana`@`%` WITH GRANT OPTION',
  'GRANT ALL PRIVILEGES ON `shop`.`orders` TO `ana`@`%`',
  'GRANT PROXY ON whatever',
])).toEqual({ grants: [
  { level: { kind: 'global' }, privs: [], grantOption: false },
  { level: { kind: 'database', db: 'shop' }, privs: ['SELECT', 'INSERT'], grantOption: true },
  { level: { kind: 'table', db: 'shop', table: 'orders' }, privs: ['SELECT','INSERT','UPDATE','DELETE','CREATE','DROP','ALTER','INDEX'], grantOption: false },
], unknown: ['GRANT PROXY ON whatever'] })
expect(parseGrants(['GRANT ALL PRIVILEGES ON *.* TO `root`@`%` WITH GRANT OPTION']).grants[0].privs).toEqual(privsFor({ kind: 'global' }))
expect(summarize(parseGrants(['GRANT USAGE ON *.* TO `a`@`%`', 'GRANT SELECT ON `shop`.* TO `a`@`%`']).grants)).toBe('shop.*')
expect(summarize([{ level: { kind: 'global' }, privs: [], grantOption: false }])).toBe('none')
const db = { kind: 'database', db: 'shop' } as const
expect(grantChanges(ana, db, { privs: ['SELECT', 'INSERT'], grantOption: false }, { privs: ['SELECT', 'DELETE'], grantOption: true }))
  .toEqual(["REVOKE INSERT ON `shop`.* FROM 'ana'@'%'", "GRANT DELETE ON `shop`.* TO 'ana'@'%' WITH GRANT OPTION"])
expect(grantChanges(ana, db, { privs: [], grantOption: false }, { privs: [], grantOption: true })).toEqual(["GRANT USAGE ON `shop`.* TO 'ana'@'%' WITH GRANT OPTION"])
expect(grantChanges(ana, db, { privs: ['SELECT'], grantOption: true }, { privs: ['SELECT'], grantOption: false })).toEqual(["REVOKE GRANT OPTION ON `shop`.* FROM 'ana'@'%'"])
expect(grantChanges(ana, db, { privs: ['SELECT'], grantOption: false }, { privs: ['SELECT'], grantOption: false })).toEqual([])
```
  Also a `parseGrants` case for a user name containing a backtick or `@` (``GRANT USAGE ON *.* TO `x@y`@`%` ``) reading level and privileges correctly.
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: account builders, SHOW GRANTS parsing and the grants diff`

---

### Task 3: Navigation, header, logout reason, Databases page touches

**Files:**
- Modify: `src/session.tsx` (views, `EndReason`), `src/components/Header.tsx`, `src/components/Sidebar.tsx`, `src/components/Workspace.tsx` (placeholders for the two new views), `src/components/ConnectScreen.tsx`, `src/App.tsx`, `src/components/DatabasesPage.tsx`
- Test: `src/components/Sidebar.test.tsx`, `src/App.test.tsx`, `src/components/DatabasesPage.test.tsx`, a Header test where headers are tested today

**Interfaces:**
- Consumes: Task 1's `SessionInfo` fields.
- Produces:
  - `View` gains `{ kind: 'users' }` and `{ kind: 'user'; user: string; host: string }`; Workspace renders placeholders until Tasks 4-5.
  - `EndReason` gains `'account-changed'`; `SessionValue` gains `endSession(reason: EndReason): Promise<void>` (disconnects, then reports the reason); the connect screen shows `Your account changed; log in again.` for it.
  - Header: `{accountUser}@{accountHost} · {database ?? 'no database'} @ {server}`.
  - Sidebar: a `Users` button next to `Databases` opening `{ kind: 'users' }`.
  - DatabasesPage: the row whose name is `mysql` (case-insensitive) shows a `system` tag and no Rename/Drop buttons; the Rename dialog shows `Privileges granted on {name} stay with the old name.`

- [ ] **Step 1: Tests:** `header shows the account` (`ana@% · shop @ 127.0.0.1:3307`); `users button opens the users view`; `account-changed ends with the message` (calling `endSession('account-changed')` shows the connect screen with the text); `mysql row is marked system` (no Rename/Drop in that row); `rename dialog mentions privileges`.
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: users navigation, account in the header, mysql marked system`

---

### Task 4: Users page

**Files:**
- Create: `src/components/UsersPage.tsx`, `src/components/UsersPage.test.tsx`, `src/components/AccountDialogs.tsx` (New user, Rename, Change password, Drop; reused by Task 5)
- Modify: `src/components/Workspace.tsx`, `src/components/ConfirmDialog.tsx` only if a needed prop is missing
- Test: `src/components/UsersPage.test.tsx`

**Interfaces:**
- Consumes: Tasks 1-3 (`Api.users`, builders, `endSession`, `inTransaction`, `run`).
- Produces:
  - `UsersPage(p: { onOpen: (v: View) => void })`: calls `api.users()`; on `{ error }` shows it with the existing failure rendering (`ERROR {code} ({sqlState}): {message}`) in a `role="alert"` paragraph and no table; else a table User, Host, Privileges. Privileges per row: after the list, one `SHOW GRANTS FOR` per account through `run`, `summarize(parseGrants(lines).grants)`; a refused one shows `—` with the error text in the cell's `title`. Clicking a user name opens `{ kind: 'user', user, host }`.
  - `AccountDialogs.tsx` exports `NewUserDialog`, `RenameUserDialog`, `PasswordDialog`, `DropUserDialog`, each taking the account (where relevant), `onDone(changedSelf: boolean)` and `onCancel`, built like the Databases dialogs:
    - inputs validated (`User must be 1-32 characters.`, `Passwords don't match.`) before anything is sent; Host is a select (`%`, `localhost`);
    - a live preview (passwords masked via `{ mask: true }`), the real statement sent on Run;
    - `This commits the open transaction first.` while a transaction is open;
    - engine errors shown in the dialog;
    - Drop: text `This drops the account {user}@{host} and all its privileges.`, a box labelled `Type {user}@{host} to confirm` enabling Drop only on an exact match, plus `This is the account you are logged in as.` when it is the session's account.
  - After success: list reloads; New user opens the new user's page; when the change was to the session's own account (rename, password, drop), `endSession('account-changed')`.

- [ ] **Step 1: Tests:** `lists users with privilege summaries` (fake users `ana@%`, `root@%`; fake `SHOW GRANTS` answers → `shop.*` and `global`); `users refusal shows the engine error` (`{ error: 1044 … }` → `ERROR 1044 (42000): Access denied for user 'ana'@'localhost' to database 'mysql'`, no table); `refused summary shows a dash`; `new user validates and previews masked` (empty user → message, nothing sent; mismatched passwords → message; valid → preview `CREATE USER 'bo'@'%' IDENTIFIED BY '•••'`, Run sends `CREATE USER 'bo'@'%' IDENTIFIED BY 'pw1'`, then the user page view opens); `drop needs the typed name` (Drop disabled until `ana@%` typed exactly; sends `DROP USER 'ana'@'%'`); `dropping yourself warns and logs out` (session account `ana@%` → the extra line shows; after Run, `endSession('account-changed')` called); `password change for yourself logs out`; `open transaction shows the commit note`.
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: users page with create, rename, password and drop`

---

### Task 5: User page and grants editor

**Files:**
- Create: `src/components/UserPage.tsx`, `src/components/UserPage.test.tsx`, `src/components/GrantsEditor.tsx`
- Modify: `src/components/Workspace.tsx`
- Test: `src/components/UserPage.test.tsx`

**Interfaces:**
- Consumes: Tasks 1-4.
- Produces:
  - `UserPage(p: { user: string; host: string; onOpen: (v: View) => void })`: heading `{user}@{host}`; `SHOW GRANTS FOR` lines in a `<pre>` (unknown lines included); buttons Rename, Change password, Drop using Task 4's dialogs (after a rename the page follows the new name; after a drop it opens `{ kind: 'users' }`).
  - `GrantsEditor(p: { account: AccountName; grants: Grant[]; onApplied: () => void })`:
    - Level select `Global` / `Database` / `Table`; Database shows a database picker (`SHOW DATABASES`); Table shows the database picker and a table picker filled by `SHOW TABLES FROM {quoteIdent(db)}`.
    - Checkboxes for `privsFor(level)` plus `GRANT OPTION`, pre-ticked from the grant at exactly that level (none → all unticked); an `All` checkbox ticking/unticking every privilege (not the option).
    - Preview of `grantChanges(...)` joined with `;\n`; Apply disabled when it's empty; Apply runs the statements as one batch; on error the error shows; either way `onApplied()` reloads the grants (and the editor re-ticks from them).
    - `This commits the open transaction first.` while a transaction is open.

- [ ] **Step 1: Tests:** `shows the grants lines`; `editor pre-ticks from the grant at the level` (database `shop` → SELECT, INSERT, GRANT OPTION ticked); `apply sends revoke then grant` (untick INSERT, tick DELETE → batch `REVOKE INSERT ON \`shop\`.* FROM 'ana'@'%';\nGRANT DELETE ON \`shop\`.* TO 'ana'@'%' WITH GRANT OPTION` — matching `grantChanges`); `nothing to apply disables apply`; `table level in another database` (Review Focus 4: current database `blog`; pick `shop`, fake `SHOW TABLES FROM \`shop\`` → `orders`; tick SELECT → preview `GRANT SELECT ON \`shop\`.\`orders\` TO 'ana'@'%'`; no `USE` sent); `global level offers global privileges` (CREATE USER, RELOAD, SUPER boxes present only at Global); `failed apply shows the error and reloads`.
- [ ] **Step 2: Run, expect failure. Step 3: Implement. Step 4: Run → PASS; pre-commit set.**
- [ ] **Step 5: Commit** `feat: user page with grants editor`

---

### Task 6: Integration tests against RustQL milestone 9, README

**Files:**
- Create: `server/users.it.test.ts`
- Modify: `README.md`

- [ ] **Step 1: Start a test server** in WSL with the milestone 9 binary: `rm -rf /tmp/rqa-it && mkdir -p /tmp/rqa-it; target/release/rustql --serve /tmp/rqa-it/it.db --port 3399 --password itpw` (the `--target-dir` release binary; the folder emptied first so root's password is `itpw` and no accounts exist).
- [ ] **Step 2: Tests** (`describe.skipIf(!process.env.RUSTQL_TEST_PORT)`), through `connectMysql`, `runBatch`, `SessionStore` and the app like the existing `*.it.test.ts`; every account a test creates is named `rqa_it_<random>` and dropped in `afterEach`, also when the test fails:
  - `session reports root's account` (`root`, `%`).
  - `users route lists root and a new account`.
  - `grant at each level, then the account is refused elsewhere`: create the account with password `it's\` (Review Focus 1); grant `SELECT` on `it.*`, `INSERT` on a table, `RELOAD` globally; `SHOW GRANTS FOR` parses with `parseGrants` into those three levels; log in as the account (second `connectMysql` with that password) → `SELECT` works, `DELETE` is `SqlError` 1142.
  - `masked echo`: the batch creating the account returns `sql` without the password.
  - `revoke, rename, change password`: after `grantChanges` revoking `SELECT`, the account's `SELECT` is 1142; `RENAME USER` keeps its grants; `ALTER USER` → logs in with the new password, not the old.
  - `odd user names` (Review Focus 2): `a b` and `o'neil` and `x@y` create, list via `/api/users`, `SHOW GRANTS FOR` parses, drop.
  - `users route refused without privileges on mysql` (Review Focus 3): a session logged in as a fresh account → `/api/users` gives `{ error: { code: 1044 } }`.
- [ ] **Step 3: Run** `RUSTQL_TEST_PORT=3399 RUSTQL_TEST_PASSWORD=itpw npx vitest --run` → every file passes (old and new). Stop the server.
- [ ] **Step 4: README**: a "Users and privileges" section: the Users page and user page, what the grants editor sends, masking, that changing your own account logs you out, and that it needs RustQL milestone 9 (which creates `mysql.db` in the data folder; `--password` resets root).
- [ ] **Step 5: Pre-commit set; commit** `test: users and privileges against a live RustQL; docs: users`
