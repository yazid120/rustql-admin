# RustQL Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local web tool (React frontend + small Node backend) to browse and manage a RustQL database through RustQL's MySQL protocol server.

**Architecture:** The backend is a thin, guarded gateway: it holds one `mysql2` connection per browser session and exposes five JSON routes (`session`, `connect`, `reconnect`, `disconnect`, `query`). `query` takes SQL text, splits it into statements and runs them one at a time. The frontend builds every statement itself with pure builders, so the SQL it previews is byte-for-byte the SQL it sends. Free SQL from the console travels the same route, so there is no extra trust boundary.

**Tech Stack:** Node 24 (runs the `.ts` backend directly with type stripping, no build step), `mysql2` 3.x, Vite 8 + React 19 + TypeScript ~7.1 strict, Vitest + Testing Library + jsdom, oxlint. Same versions as `c:\laragon\www\rustql-site\package.json`.

**Spec:** `docs/superpowers/specs/2026-12-29-admin-tool-design.md`

## Global Constraints

- Repo `c:\laragon\www\rustql-admin`, branch work only (never commit plan work on `main`); never modify `RustQL` or `rustql-site`. The RustQL release binary at `c:\laragon\www\RustQL\target\release\rustql` (built in WSL) may be *run* for integration tests.
- Runtime dependencies: `react`, `react-dom`, `mysql2` only. No router, UI, CSS or chart library. No `tsx`/`ts-node`: the backend runs as `node server/main.ts`, so backend code uses only erasable TypeScript (no enums, no parameter properties, no namespaces), and imports end in `.ts`.
- Talk to RustQL only with `mysql2`'s `query()` on plain SQL text. Never `execute()`. Never `mysql2`'s `?` placeholders or its `escape()`, because it writes `\r` as `\\r`, which RustQL reads as `r`. All values go through `quoteString` (Task 1).
- `mysql2` connection options: `dateStrings: true`, `supportBigNumbers: true`, `bigNumberStrings: true`, `rowsAsArray: true`, `multipleStatements: false`, `connectTimeout: 5000`.
- The backend binds `127.0.0.1` only, on port `5174` (env `PORT` overrides). Dev Vite runs on `5173` and proxies `/api` to it.
- Every API request must carry header `X-RustQL-Admin: 1`, and every POST must be `Content-Type: application/json`. `Host` must be `localhost:<port>` or `127.0.0.1:<port>` (plus `5173` in dev). If an `Origin` header is present, it must be `http://` plus an allowed host. Anything else gets 403.
- Session cookie: `rqa_sid=<32 random bytes, base64url>; HttpOnly; SameSite=Strict; Path=/`. Idle timeout is 30 minutes. The password stays in backend memory for the session only. It is never returned, logged or written anywhere.
- Look: white `#ffffff` background, text `#1f2328`, muted `#57606a`, border `#d0d7de`, accent `#b7410e`, system font stack. Logo text: `⬡ RustQL Admin`.
- Fixed copy (verbatim):
  - `Can't reach {host}:{port}. Is the RustQL server running?`
  - `Rows can be edited or deleted only in tables with a primary key.`
  - `This row no longer exists`
  - `Transaction open`
  - `Lost connection to RustQL`
  - `This commits the open transaction first.`
  - `Disconnecting rolls back the open transaction.`
  - `Your session ended after 30 minutes idle; any open transaction was rolled back.`
  - Errors render as `ERROR {code} ({sqlState}): {message}`.
  - OK results render as `{n} row affected` or `{n} rows affected`, plus ` (last insert id {id})` when the id is greater than 0.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No credentials in the repo: the integration password comes from env.

## Review Focus

1. **Awkward values:** carriage return, tab, NUL, backslash, both quote kinds, backtick and emoji in a `VARCHAR`/`TEXT` value must come back from RustQL exactly as typed after insert and after edit. Pinned by `build.it.test.ts` in Task 6.
2. **Awkward identifiers:** a table or column whose name is a reserved word, has a space, or contains a backtick must work in browse, insert, edit, delete, index and drop. Pinned by `build.test.ts` (quoting) and `build.it.test.ts` (real server, table `` `order item` `` with column `` `se`lect` ``) in Task 6.
3. **Path traversal in static serving:** `/../package.json`, `/%2e%2e/package.json` and `/assets/..%2f..%2fpackage.json` must never return a file outside `dist`. Pinned in Task 5 (`app.test.ts`).
4. **Cross-site and rebinding requests:**
   - Each of these must get 403 and never reach the database: a request missing the header, a request with `Host: evil.example:5174`, a POST sent as `text/plain`, and a request with `Origin: http://evil.example`.
   - Pinned in Task 4 (`guard.test.ts`) and Task 5.
5. **Console splitting:** semicolons inside `'…'`, `"…"`, `` `…` ``, `-- …`, `# …` and `/* … */` must not split. Input that is empty or only comments runs nothing and returns no results, not an error. Pinned in Task 2.

---

## File structure

```
package.json, vite.config.ts, vitest.setup.ts, tsconfig.json, tsconfig.app.json,
tsconfig.server.json, .gitattributes, .gitignore, index.html, README.md
shared/api.ts            API wire types shared by server and client
server/split.ts          splitStatements
server/db.ts             DbConn interface, mysql2 adapter, SqlError/LostConnection/ConnectError
server/sessions.ts       SessionStore (sessions, idle sweep, tombstones)
server/guard.ts          checkRequest
server/run.ts            runBatch
server/app.ts            createApp: routes + static files
server/main.ts           entry: env, listen, sweep timer
scripts/dev.ts           spawns backend (watch) + vite
src/main.tsx, src/App.tsx, src/api.ts, src/session.tsx
src/sql/quote.ts, src/sql/schema.ts, src/sql/values.ts, src/sql/build.ts
src/components/*.tsx     ConnectScreen, Workspace, Header, Sidebar, BrowseTab, RowForm,
                         StructureTab, NewTableForm, SqlTab, ResultView, ConfirmDialog
src/styles/global.css
src/test/fakeApi.ts      fake Api + result helpers for component tests
*.test.ts(x)             unit/component tests beside the code
*.it.test.ts             integration tests, skipped unless RUSTQL_TEST_PORT is set
```

**Integration server** (Tasks 3 and 6, also used for the final manual check). Start it in the background:

```
wsl.exe -e bash -lc "rm -f /tmp/rqa-it.db*; cd /mnt/c/laragon/www/RustQL && exec target/release/rustql --serve /tmp/rqa-it.db --port 3399 --password itpw"
```

Run the integration tests with env `RUSTQL_TEST_PORT=3399 RUSTQL_TEST_PASSWORD=itpw`. The database is named `rqa-it`. Each integration test creates tables named with a per-run prefix `it_<Date.now()>_`, so reruns never collide. Stop the server by its task id when done.

---

### Task 1: Scaffold, shared types, SQL quoting

**Files:**
- Create: the project via `npm create vite@latest . -- --template react-ts` (into the existing repo, keeping `docs/`), then edit the config files listed in the file structure.
- Create: `shared/api.ts`, `src/sql/quote.ts`, `tsconfig.server.json`
- Test: `src/sql/quote.test.ts`

**Interfaces:**
- Produces, in `shared/api.ts`:

```ts
export type Cell = string | number | null
export type RowsResult = { sql: string; kind: 'rows'; columns: string[]; rows: Cell[][] }
export type OkResult = { sql: string; kind: 'ok'; affectedRows: number; insertId: number }
export type StatementResult = RowsResult | OkResult
export interface SqlFailure { sql: string; code: number; sqlState: string; message: string }
export interface QueryResponse { results: StatementResult[]; error: SqlFailure | null; inTransaction: boolean }
export interface SessionInfo { database: string; server: string; inTransaction: boolean }
export interface ConnectRequest { host: string; port: number; user: string; password: string }
export type ApiErrorKind = 'none' | 'expired' | 'lost' | 'connect' | 'forbidden' | 'bad-request'
export interface ApiErrorBody { error: { kind: ApiErrorKind; message: string } }
```

- Produces, in `src/sql/quote.ts`: `quoteIdent(name: string): string` and `quoteString(s: string): string`.

- [ ] **Step 1: Scaffold.**
  - Run `git switch -c admin-tool`.
  - Run the Vite template, then `npm i mysql2` and `npm i -D vitest jsdom @testing-library/react @testing-library/jest-dom @testing-library/user-event @types/node`.
  - Remove the template's demo content (`App.css`, assets, counter).
  - Copy the site's strictness flags into `tsconfig.app.json`, with `include: ["src", "shared"]` and `types: ["vite/client", "@testing-library/jest-dom/vitest"]`.
  - Add `tsconfig.server.json`: options as the site's `tsconfig.node.json`, `include: ["server", "shared", "scripts", "vite.config.ts", "vitest.setup.ts"]`. Reference both from `tsconfig.json`.
  - `vite.config.ts`: `server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:5174' } }` and `test: { environment: 'jsdom', setupFiles: ['./vitest.setup.ts'], globals: false }`.
  - `vitest.setup.ts`: as in the site (jest-dom, `cleanup` after each test).
  - `package.json`:
    - `"engines": { "node": ">=24" }`
    - scripts: `dev: node scripts/dev.ts` (the file arrives in Task 5), `build: tsc -b && vite build`, `start: node server/main.ts`, `test: vitest`, `lint: oxlint`.
  - `.gitattributes`: `* text=auto eol=lf`.
  - `.gitignore`: the template's entries plus `.superpowers/`.
  - `index.html` title: `RustQL Admin`.

- [ ] **Step 2: Write the failing test** `src/sql/quote.test.ts`:

```ts
expect(quoteIdent('users')).toBe('`users`')
expect(quoteIdent('se`lect')).toBe('`se``lect`')
expect(quoteIdent('order item')).toBe('`order item`')
expect(quoteString("it's")).toBe("'it''s'")
expect(quoteString('a\\b')).toBe("'a\\\\b'")
expect(quoteString('nul\0x')).toBe("'nul\\0x'")
expect(quoteString('cr\r\nlf\ttab')).toBe("'cr\r\nlf\ttab'") // raw: RustQL has no \r escape
expect(quoteString('"`😀')).toBe("'\"`😀'")
```

- [ ] **Step 3: Run** `npx vitest --run src/sql/quote.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** `quote.ts`.
  - `quoteIdent` wraps the name in backticks and doubles any backtick inside it.
  - `quoteString` makes exactly three replacements, in one pass: `\` becomes `\\`, `'` becomes `''`, and NUL becomes `\0`. Everything else stays raw.
- [ ] **Step 5: Run** `npx vitest --run`, `npm run build` and `npm run lint`. Expected: tests pass, build succeeds, lint is clean.
- [ ] **Step 6: Commit** with message `chore: scaffold, shared api types, sql quoting`.

### Task 2: Statement splitter

**Files:** Create `server/split.ts`; Test `server/split.test.ts` (first line `// @vitest-environment node`).

**Interfaces:** Produces `splitStatements(sql: string): string[]`: trimmed statements without their terminating `;`, with empty or comment-only pieces dropped.

- [ ] **Step 1: Write the failing tests:**

```ts
expect(splitStatements('SELECT 1; SELECT 2')).toEqual(['SELECT 1', 'SELECT 2'])
expect(splitStatements("SELECT 'a;b'; SELECT \"c;d\"")).toEqual(["SELECT 'a;b'", 'SELECT "c;d"'])
expect(splitStatements("SELECT 'it''s;', 'x\\';y'")).toEqual(["SELECT 'it''s;', 'x\\';y'"])
expect(splitStatements('SELECT `a;b` FROM t')).toEqual(['SELECT `a;b` FROM t'])
expect(splitStatements('SELECT 1 -- c;\n; SELECT 2')).toEqual(['SELECT 1 -- c;', 'SELECT 2'])
expect(splitStatements('SELECT 1 # c;\n')).toEqual(['SELECT 1 # c;'])
expect(splitStatements('/* a; */ SELECT 1')).toEqual(['/* a; */ SELECT 1'])
expect(splitStatements('')).toEqual([])
expect(splitStatements('  ;; -- only\n /* x */ ;')).toEqual([])
expect(splitStatements('SELECT 1')).toEqual(['SELECT 1'])
```

- [ ] **Step 2: Run** `npx vitest --run server/split.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it as a single-pass scanner.** Its states are normal, `'`-string, `"`-string, backtick, line comment and block comment.
  - Inside `'` and `"` strings, a backslash escapes the next character, and a doubled quote is part of the string.
  - Backtick identifiers end only at a backtick that isn't doubled.
  - `--` starts a comment only when followed by whitespace or end of input. `#` always starts a comment.
  - A piece counts as empty if it has no characters outside comments and whitespace.
  - Comments stay in the statement text.
- [ ] **Step 4: Run** the tests again. Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(server): statement splitter`.

### Task 3: mysql2 adapter

**Files:** Create `server/db.ts`; Test `server/db.it.test.ts` (node environment; `describe.skipIf(!process.env.RUSTQL_TEST_PORT)`).

**Interfaces:**
- Consumes: `ConnectRequest`, `Cell` (Task 1).
- Produces:

```ts
export type RawResult =
  | { kind: 'rows'; columns: string[]; rows: Cell[][] }
  | { kind: 'ok'; affectedRows: number; insertId: number }
export interface DbConn {
  query(sql: string): Promise<RawResult>   // rejects SqlError | LostConnection
  inTransaction(): boolean
  onLost(cb: () => void): void
  close(): Promise<void>
}
export class SqlError extends Error { code: number; sqlState: string }
export class LostConnection extends Error {}
export class ConnectError extends Error {}  // message is the verbatim "Can't reach …" copy
export function connectMysql(c: ConnectRequest): Promise<{ conn: DbConn; database: string }>
```

- [ ] **Step 1: Start the integration server** (see the file structure section) in the background.
- [ ] **Step 2: Write the failing integration tests:**
  - `connects and selects the single database`: `database === 'rqa-it'`.
  - `returns rows as arrays in column order`: `SELECT 1 AS a, 'x' AS a` gives `{kind:'rows', columns:['a','a'], rows:[[1,'x']]}`.
  - `round-trips bigint and dates as strings`:
    - Create a table with `BIGINT`, `DATE` and `DATETIME` columns.
    - Insert `9223372036854775807`, `'2026-12-29'` and `'2026-12-29 10:11:12'`.
    - Read back `['9223372036854775807','2026-12-29','2026-12-29 10:11:12']`.
  - `reports ok results`: an insert into an `AUTO_INCREMENT` table gives `{kind:'ok', affectedRows:1, insertId:1}`.
  - `maps SQL errors`: `SELECT * FROM nope` rejects with `SqlError`, `code 1146`, `sqlState '42S02'`.
  - `tracks the transaction flag after result sets`: `inTransaction()` is false at first, true after `BEGIN` followed by `SELECT 1`, and false after `COMMIT`.
  - `wrong password`: rejects with `SqlError` code `1045`.
  - `unreachable server`: port `1` rejects with `ConnectError`, message `Can't reach 127.0.0.1:1. Is the RustQL server running?`.
- [ ] **Step 3: Run** `RUSTQL_TEST_PORT=3399 RUSTQL_TEST_PASSWORD=itpw npx vitest --run server/db.it.test.ts`. Expected: FAIL (module not found). Without the env, the suite reports as skipped.
- [ ] **Step 4: Implement `db.ts`.**
  - Use `mysql2`'s callback `createConnection` with the Global Constraints options, wrapped in promises.
  - After connecting, run `SHOW DATABASES`, take the first value, and run `` USE `name` `` through `quoteIdent` (import `../src/sql/quote.ts`).
  - `inTransaction` reads `(connection.serverStatus & 1) !== 0`. `serverStatus` is undocumented but is set by both OK and EOF packets (`mysql2/lib/commands/query.js`), and the test pins it.
  - Map errors:
    - `errno` together with `sqlState` becomes `SqlError`.
    - `fatal`, or code `PROTOCOL_CONNECTION_LOST`, becomes `LostConnection`, and fires the `onLost` callbacks.
    - `ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT` and `EHOSTUNREACH` during connect become `ConnectError`.
  - `insertId` and `affectedRows` go through `Number()`. A field-less result is `ok`.
- [ ] **Step 5: Run** the integration tests. Expected: 8 passed. Then run `npx vitest --run` without the env. Expected: all unit tests pass and the db suite is skipped.
- [ ] **Step 6: Commit** with message `feat(server): mysql2 adapter for RustQL`.

### Task 4: Sessions and request guard

**Files:** Create `server/sessions.ts`, `server/guard.ts`; Test `server/sessions.test.ts`, `server/guard.test.ts` (node environment).

**Interfaces:**
- Consumes: `DbConn`, `ConnectRequest`.
- Produces:

```ts
export interface Session { id: string; conn: DbConn; creds: ConnectRequest; database: string; server: string; lastUsed: number; lost: boolean }
export type Connector = (c: ConnectRequest) => Promise<{ conn: DbConn; database: string }>
export class SessionStore {
  constructor(opts: { connect: Connector; now?: () => number; idleMs?: number }) // idleMs default 1_800_000
  create(creds: ConnectRequest): Promise<Session>          // server = `${host}:${port}`
  lookup(id: string | undefined): Session | 'expired' | 'none'  // touches lastUsed
  reconnect(s: Session): Promise<void>                      // new conn from s.creds, lost = false
  close(id: string): Promise<void>                          // closes conn, forgets session (no tombstone)
  sweep(): Promise<void>                                    // idle > idleMs: close, tombstone id
}
export function checkRequest(
  req: { method: string; url: string; headers: Record<string, string | string[] | undefined> },
  allowedHosts: string[],
): { status: 403; message: string } | null
```

- [ ] **Step 1: Write the failing tests.** Use a fake `DbConn` that records `close()` calls, and a fake clock.

  **sessions:**
  - `create` returns a 43-character base64url id, and `lookup(id)` returns the session.
  - `lookup(undefined)` and `lookup('zzz')` return `'none'`.
  - After `now` advances by 30 min + 1 ms, `sweep()` closes the connection and `lookup(id)` returns `'expired'`.
  - After `now` advances by 29 min, a `lookup` and then another 29 min, the session survives the sweep (`lookup` touches it).
  - `close(id)` closes the connection, and `lookup` then returns `'none'`.
  - When the connection's `onLost` fires, the session gets `lost === true`.
  - `reconnect` calls the connector again with the same creds and clears `lost`.
  - When the connector rejects, `create` rejects with the same error and stores nothing.

  **guard** (allowed `['localhost:5174','127.0.0.1:5174']`):
  - A GET of `/api/session` with the header and an allowed host passes.
  - These each get 403:
    - the same request without the header
    - `Host: evil.example:5174`
    - `Origin: http://evil.example`
    - a POST with `content-type: text/plain`
  - A POST with `application/json; charset=utf-8` passes.
  - A GET of `/` with an allowed host and no header passes, because static files need no header.
  - A GET of `/` with a bad host gets 403.

- [ ] **Step 2: Run** `npx vitest --run server/sessions.test.ts server/guard.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement both files.**
  - Ids come from `crypto.randomBytes(32).toString('base64url')`.
  - Tombstones are a `Set` capped at 1000 entries, dropping the oldest first.
- [ ] **Step 4: Run** the tests again. Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(server): session store and request guard`.

### Task 5: HTTP app, batch runner, entry points

**Files:**
- Create `server/run.ts`, `server/app.ts`, `server/main.ts`, `scripts/dev.ts`.
- Test `server/run.test.ts` and `server/app.test.ts` (node environment, real `http.createServer(createApp(...))` on port 0, `fetch`).

**Interfaces:**
- Consumes: `splitStatements`, `SessionStore`, `checkRequest`, `DbConn`/`SqlError`/`LostConnection`/`ConnectError`, the types in `shared/api.ts`.
- Produces:
  - `runBatch(conn: DbConn, sql: string): Promise<{ results: StatementResult[]; error: SqlFailure | null }>`
  - `createApp(opts: { store: SessionStore; allowedHosts: string[]; staticDir: string | null }): (req, res) => void`
  - Routes (all JSON, all behind `checkRequest`):

| Route | Success | Failure |
|---|---|---|
| `GET /api/session` | 200 `SessionInfo` | 401 `{error:{kind:'none'\|'expired'}}` |
| `POST /api/connect` body `ConnectRequest` | 200 `SessionInfo` + `Set-Cookie` | 400 `connect` (message is the `ConnectError` text, or `ERROR {code} ({state}): {msg}` for a `SqlError`); 400 `bad-request` for an invalid body |
| `POST /api/reconnect` | 200 `SessionInfo` | 401 as above; 400 `connect` |
| `POST /api/disconnect` | 204, cookie cleared (`Max-Age=0`) | 204 even without a session |
| `POST /api/query` body `{sql: string}` | 200 `QueryResponse` | 401; 503 `{kind:'lost', message:'Lost connection to RustQL'}`; 400 `bad-request`; 413 for a body over 1 MiB |
| anything blocked by the guard | | 403 `{kind:'forbidden'}` |

- [ ] **Step 1: Write the failing `run.test.ts`** (fake `DbConn` scripted by SQL):
  - `'SELECT 1; SELECT 2'` gives two results, each carrying its own `sql`, and `error: null`.
  - `'SELECT 1; SELECT * FROM nope; SELECT 3'` gives one result plus `error {sql:'SELECT * FROM nope', code:1146, ...}`, and the third statement is never sent.
  - `''` gives `{results: [], error: null}`, and nothing is sent.
  - A `LostConnection` from the connection rejects `runBatch` with `LostConnection`.
- [ ] **Step 2: Write the failing `app.test.ts`.** It uses a `SessionStore` whose connector returns a fake connection, and a temporary `staticDir` holding `index.html` and `assets/app.js`. Helper `api(path, init)` adds the header, JSON content type, `Host` and the cookie.
  - The flow works end to end: `connect` gives 200 `{database:'demo', server:'127.0.0.1:3307', inTransaction:false}` and a cookie containing `HttpOnly`, `SameSite=Strict` and `Path=/`; `session` then gives 200; `query` gives 200 with results; `disconnect` gives 204; and `session` then gives 401 `none`.
  - The connect response body never contains the password string.
  - A `ConnectError` from the connector gives 400 `{error:{kind:'connect', message:"Can't reach 127.0.0.1:3307. Is the RustQL server running?"}}`.
  - `query` while the fake fires lost gives 503 `lost`. `reconnect` then gives 200, and `query` works again.
  - `query` with a body `{sql: 5}` gives 400 `bad-request`.
  - `inTransaction` in a `QueryResponse` mirrors `conn.inTransaction()` after the batch.
  - These each get 403, and the fake connection receives no query: a request without the header, `Host: evil.example:5174`, and a `text/plain` POST.
  - Static files: `GET /` and `GET /some/deep/link` serve `index.html` (`text/html`); `GET /assets/app.js` is served as `text/javascript`.
  - Traversal: `/../package.json`, `/%2e%2e/package.json` and `/assets/..%2f..%2fpackage.json` never return the contents of a file outside `staticDir`. Assert the body is not the sentinel text written to `staticDir/../package.json`.
  - With `staticDir: null`, non-API paths give 404.
- [ ] **Step 3: Run** `npx vitest --run server/run.test.ts server/app.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement `run.ts`, then `app.ts`.**
  - Use `node:http` with a small route table.
  - Read the body with a 1 MiB cap.
  - Static paths are URL-decoded, resolved against `staticDir`, and refused unless the resolved path starts with `staticDir + sep`. Anything not found falls back to `index.html`.
  - Content types: `.html`, `.js`, `.css`, `.svg`, `.ico`, `.json`.
  - API responses send `Cache-Control: no-store`.
- [ ] **Step 5: Implement `main.ts`.**
  - `PORT` defaults to `5174`.
  - `ADMIN_DEV=1` adds `localhost:5173` and `127.0.0.1:5173` to the allowed hosts and sets `staticDir: null`.
  - Otherwise `staticDir` is `dist`. If `dist/index.html` is missing, print `Run npm run build first.` and exit 1.
  - Listen on `127.0.0.1`.
  - Print `RustQL Admin: http://localhost:{port}`, or `http://localhost:5173` in dev.
  - Run `store.sweep()` every 60 s, with the timer `unref()`'d.
- [ ] **Step 6: Implement `scripts/dev.ts`.**
  - Spawn `process.execPath` twice, with no shell: once with `['--watch', 'server/main.ts']` and env `ADMIN_DEV=1`, and once with `['node_modules/vite/bin/vite.js']`.
  - Use `stdio: 'inherit'`.
  - Kill both when either exits or on SIGINT.
- [ ] **Step 7: Run** `npx vitest --run`. Expected: all pass. Then run `npm run build` and `npm run lint`. Expected: build succeeds and lint is clean.
- [ ] **Step 8: Commit** with message `feat(server): http api, batch runner, dev and start scripts`.

### Task 6: Schema parsing, value conversion, SQL builders

**Files:**
- Create `src/sql/schema.ts`, `src/sql/values.ts`, `src/sql/build.ts`.
- Test `src/sql/schema.test.ts`, `src/sql/values.test.ts`, `src/sql/build.test.ts`, and `src/sql/build.it.test.ts` (node environment, skipped without env; uses `connectMysql` from Task 3).

**Interfaces:**
- Consumes: `quoteIdent`, `quoteString`, `RowsResult`, `Cell`.
- Produces:

```ts
// schema.ts
export type InputKind = 'int' | 'double' | 'bool' | 'varchar' | 'text' | 'date' | 'datetime'
export interface Column { name: string; type: string; kind: InputKind; maxLength: number | null; nullable: boolean; key: string; default: Cell; autoIncrement: boolean }
export interface IndexInfo { name: string; unique: boolean; columns: string[] }
export function parseDescribe(r: RowsResult): Column[]
export function parseIndexes(r: RowsResult): IndexInfo[]
export function primaryKey(indexes: IndexInfo[]): string[]        // columns of 'PRIMARY', [] if none
// values.ts
export type FieldValue = { null: true } | { null: false; text: string }
export class ValidationError extends Error {}
export function toLiteral(col: Pick<Column, 'name' | 'kind' | 'maxLength' | 'nullable'>, v: FieldValue): string
export function cellToField(col: Column, c: Cell): FieldValue
// build.ts
export type Sort = { column: string; dir: 'ASC' | 'DESC' } | null
export function selectPage(table: string, sort: Sort, page: number, pageSize: number): string
export function countAll(tables: string[]): string
export function insertRow(table: string, literals: Record<string, string>): string
export function updateRow(table: string, pk: Record<string, string>, set: Record<string, string>): string
export function deleteRow(table: string, pk: Record<string, string>): string
export function countByPk(table: string, pk: Record<string, string>): string
export function createIndex(table: string, name: string, columns: string[], unique: boolean): string
export function dropIndex(table: string, name: string): string
export function dropTable(table: string): string
export type SqlType = 'INT' | 'BIGINT' | 'TINYINT' | 'BOOLEAN' | 'DOUBLE' | 'VARCHAR' | 'TEXT' | 'DATE' | 'DATETIME'
export interface ColumnDef { name: string; type: SqlType; length: number | null; notNull: boolean; defaultText: string; autoIncrement: boolean; primaryKey: boolean; unique: boolean }
export function createTable(name: string, cols: ColumnDef[]): string   // throws ValidationError
```

The `Record` arguments of the builders hold *literals* already produced by `toLiteral`. Builders emit columns in the record's insertion order.

- [ ] **Step 1: Write the failing `schema.test.ts`.** Fixtures copy the spike output (spec §4).
  - Type mapping:

    | `DESCRIBE` type | kind |
    |---|---|
    | `int`, `bigint`, `tinyint` | `int` |
    | `tinyint(1)` | `bool` |
    | `double` | `double` |
    | `varchar(20)` | `varchar` with `maxLength 20` |
    | `text` | `text` |
    | `date` | `date` |
    | `datetime` | `datetime` |
    | an unknown type | `text` |

  - Flags: `Null: 'NO'` gives `nullable false`. `Extra: 'auto_increment'` gives `autoIncrement true`.
  - `parseIndexes` groups rows by `Key_name`, orders the columns by `Seq_in_index` (a string), and treats `Non_unique: '0'` as `unique true`. Given rows (`ab`, seq 2, `b`), (`ab`, seq 1, `a`), the result is `columns ['a','b']`.
  - `primaryKey` returns `['id']`, or `[]` when there's no `PRIMARY` index.
- [ ] **Step 2: Write the failing `values.test.ts`.**
  - `int`:
    - `'42'` gives `42` and `'-7'` gives `-7`.
    - `'4.2'` and `'abc'` throw `ValidationError` with the message `age must be a whole number`.
  - `double`:
    - `'1.5'`, `'-.5'` and `'1e3'` are emitted unquoted.
    - `'x'` throws `price must be a number`.
  - `bool`: `'1'` gives `1` and `'0'` gives `0`.
  - `varchar(3)`:
    - `'abcd'` throws `code is longer than 3 characters`.
    - `'😀😀😀'` is accepted, because the length counts code points.
  - Quoting: `text` with `"it's"` gives `'it''s'`, and `date` with `'2026-12-29'` gives `'2026-12-29'`.
  - `datetime`:
    - `'2026-12-29T10:11'` gives `'2026-12-29 10:11:00'`.
    - `'2026-12-29 10:11:12'` stays as it is.
    - `'tomorrow'` throws `at must be a date and time`.
  - `date` with `'29/12/2026'` throws `on must be a date`.
  - NULL: `{null:true}` gives `NULL`, but on a non-nullable column it throws `name cannot be NULL`.
  - `cellToField`:
    - `null` gives `{null:true}`.
    - A datetime `'2026-12-29 10:11:12'` gives the text `'2026-12-29T10:11:12'`.
    - A bool `1` gives `'1'`.
    - A bigint string stays the same string.
- [ ] **Step 3: Write the failing `build.test.ts`:**

```ts
expect(selectPage('users', null, 0, 50)).toBe('SELECT * FROM `users` LIMIT 50 OFFSET 0')
expect(selectPage('users', { column: 'name', dir: 'DESC' }, 2, 50)).toBe('SELECT * FROM `users` ORDER BY `name` DESC LIMIT 50 OFFSET 100')
expect(countAll(['a', 'b'])).toBe('SELECT COUNT(*) FROM `a`; SELECT COUNT(*) FROM `b`')
expect(countAll([])).toBe('')
expect(insertRow('t', { name: "'x'", age: '3' })).toBe("INSERT INTO `t` (`name`, `age`) VALUES ('x', 3)")
expect(updateRow('t', { id: '4', k: "'a'" }, { name: "'zed'" })).toBe("UPDATE `t` SET `name` = 'zed' WHERE `id` = 4 AND `k` = 'a'")
expect(deleteRow('order item', { 'se`lect': '1' })).toBe('DELETE FROM `order item` WHERE `se``lect` = 1')
expect(countByPk('t', { id: '4' })).toBe('SELECT COUNT(*) FROM `t` WHERE `id` = 4')
expect(createIndex('t', 'idx_ab', ['a', 'b'], true)).toBe('CREATE UNIQUE INDEX `idx_ab` ON `t` (`a`, `b`)')
expect(dropIndex('t', 'idx_ab')).toBe('DROP INDEX `idx_ab` ON `t`')
expect(dropTable('t')).toBe('DROP TABLE `t`')
expect(createTable('users', [
  { name: 'id', type: 'INT', length: null, notNull: true, defaultText: '', autoIncrement: true, primaryKey: true, unique: false },
  { name: 'email', type: 'VARCHAR', length: 80, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: true },
  { name: 'age', type: 'INT', length: null, notNull: false, defaultText: '18', autoIncrement: false, primaryKey: false, unique: false },
])).toBe('CREATE TABLE `users` (\n  `id` INT NOT NULL AUTO_INCREMENT,\n  `email` VARCHAR(80) UNIQUE,\n  `age` INT DEFAULT 18,\n  PRIMARY KEY (`id`)\n)')
```

  Also these cases:
  - A composite primary key gives `PRIMARY KEY (\`a\`, \`b\`)`.
  - `VARCHAR` without a length throws `email needs a length`.
  - No columns throws `Add at least one column`.
  - An empty table name throws `Name the table`.
  - A duplicate column name throws `Column a appears twice`.
  - A text default goes through `toLiteral`, so `defaultText: "it's"` on `VARCHAR` gives `DEFAULT 'it''s'`.
- [ ] **Step 4: Write the failing `build.it.test.ts`** (needs the integration server from Task 3):
  - `awkward values round-trip`:
    - Create the table with `createTable` (`id INT` PK auto-increment, `v TEXT`).
    - Insert ``"a\r\nb\tc\0d\\e'f\"g`h😀"`` via `insertRow` and `toLiteral`.
    - Select it back exactly.
    - Change it with `updateRow` to `"x\\'y\r"` and select that back exactly.
  - `awkward identifiers`:
    - Create the table `` `${prefix}order item` `` with the PK column `` se`lect `` (`INT`) and a column `` `from` `` (`VARCHAR(10)`).
    - Insert a row, then `selectPage` it.
    - Create an index, `parseIndexes` on `SHOW INDEX FROM` gives it, then drop it.
    - `deleteRow` gives `affectedRows 1`.
    - `dropTable`, then `SHOW TABLES` no longer lists it.
  - `parseDescribe on a real table`: kinds, `maxLength` and `autoIncrement` match the definition the table was created with.
- [ ] **Step 5: Run** `npx vitest --run src/sql`. Expected: the unit tests FAIL. Then run with the integration env. Expected: the integration tests FAIL as well.
- [ ] **Step 6: Implement** `schema.ts`, `values.ts` and `build.ts`. Read `DESCRIBE`/`SHOW INDEX` values by column name (index into `columns`), not by position.
- [ ] **Step 7: Run** the unit tests and the integration tests. Expected: all pass. If the real server rejects a construct (for example `UNIQUE` combined with another column option), change the builder, record a ruling, and update the unit expectation.
- [ ] **Step 8: Commit** with message `feat: schema parsing, value conversion, sql builders`.

### Task 7: Client API, session context, connect screen, workspace shell

**Files:**
- Create `src/api.ts`, `src/session.tsx`, `src/App.tsx`, `src/main.tsx`.
- Create `src/components/ConnectScreen.tsx`, `Workspace.tsx`, `Header.tsx`, `Sidebar.tsx`, `ConfirmDialog.tsx`.
- Create `src/styles/global.css` and `src/test/fakeApi.ts`.
- Test `src/App.test.tsx` and `src/api.test.ts`.

**Interfaces:**
- Consumes: the types in `shared/api.ts`, plus `countAll` and `quoteIdent`.
- Produces:

```ts
// api.ts
export interface Api { session(): Promise<SessionInfo>; connect(r: ConnectRequest): Promise<SessionInfo>; reconnect(): Promise<SessionInfo>; disconnect(): Promise<void>; query(sql: string): Promise<QueryResponse> }
export class ApiError extends Error { kind: ApiErrorKind }
export function httpApi(): Api      // fetch('/api/…', { headers: {'X-RustQL-Admin':'1','Content-Type':'application/json'}, credentials: 'same-origin' })
// session.tsx
export interface SessionValue {
  info: SessionInfo; inTransaction: boolean
  run(sql: string): Promise<QueryResponse>   // updates inTransaction; bumps schemaVersion when any executed statement matches /^\s*(CREATE|DROP)\b/i; on ApiError 'lost' sets lost; on 'none'|'expired' returns app to connect screen; rethrows
  schemaVersion: number
}
export function useSession(): SessionValue
export type View = { kind: 'table'; table: string; tab: 'browse' | 'structure' | 'sql' } | { kind: 'new-table' } | { kind: 'sql' }
// ConfirmDialog.tsx
export function ConfirmDialog(p: { title: string; sql: string; warning?: string; confirmLabel: string; onConfirm(): void; onCancel(): void }): JSX.Element  // role="dialog", aria-modal, focus on cancel, Escape cancels
// test/fakeApi.ts
export function fakeApi(h: Partial<{ session: Api['session']; connect: Api['connect']; reconnect: Api['reconnect']; query: (sql: string) => QueryResponse | Promise<QueryResponse> }>): Api & { sent: string[] }
export function rowsResult(sql: string, columns: string[], rows: Cell[][]): RowsResult
export function okResult(sql: string, affectedRows: number, insertId?: number): OkResult
export function response(results: StatementResult[], opts?: { error?: SqlFailure; inTransaction?: boolean }): QueryResponse
```

`App` takes `{ api: Api }`. `main.tsx` passes `httpApi()`.

- [ ] **Step 1: Write the failing `api.test.ts`** (stub `fetch`):
  - Every call sends `X-RustQL-Admin: 1`.
  - `query('SELECT 1')` POSTs `{"sql":"SELECT 1"}`.
  - A 503 body `{error:{kind:'lost',message:'Lost connection to RustQL'}}` rejects with `ApiError` `kind 'lost'`.
  - A 401 `expired` rejects with `kind 'expired'`.
  - `disconnect` resolves on 204.
- [ ] **Step 2: Write the failing `App.test.tsx`:**
  - **Connect screen:** `session` rejecting with `none` shows the connect screen, with `127.0.0.1`, `3307`, `root` and an empty password. Submitting calls `connect({host:'127.0.0.1', port:3307, user:'root', password:''})`, and the header then shows `demo @ 127.0.0.1:3307`.
  - **Connect error:** a rejected connect shows its message (`Can't reach 127.0.0.1:3307. Is the RustQL server running?`) on the connect screen.
  - **Expired:** an initial `session` rejecting with `expired` shows `Your session ended after 30 minutes idle; any open transaction was rolled back.`
  - **Sidebar:**
    - It sends `SHOW TABLES`, then `countAll` of the returned names.
    - It lists `users 12` and `orders 340`.
    - It shows `+ New table` and `SQL console`.
    - Refresh sends `SHOW TABLES` again.
    - With no tables it shows `No tables yet`.
  - **Transaction badge:**
    - It appears after any `QueryResponse` with `inTransaction: true`.
    - Commit sends `COMMIT`, and the badge goes away when the response reports false.
    - Rollback sends `ROLLBACK`.
  - **Disconnect:** with the badge shown, Disconnect opens the confirm dialog with `Disconnecting rolls back the open transaction.`. Confirming calls `disconnect` and shows the connect screen. Without a transaction there's no dialog.
  - **Lost:** a query rejecting with `lost` shows the banner `Lost connection to RustQL` and a `Reconnect` button. Reconnect calls `api.reconnect`, and the banner goes away.
  - **Opening a table:** clicking a table opens the `browse` view with tabs `Browse`, `Structure` and `SQL`. Assert the active tab only: BrowseTab content arrives in Task 8, so render a placeholder for the tab body until then.
- [ ] **Step 3: Run** `npx vitest --run src/App.test.tsx src/api.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the files.
  - Layout: a header bar, a 240 px sidebar and a main pane. Below 720 px the sidebar stacks above the main pane.
  - The sidebar re-queries whenever `schemaVersion` changes.
- [ ] **Step 5: Run** `npx vitest --run`, `npm run build` and `npm run lint`. Expected: all pass, build succeeds and lint is clean.
- [ ] **Step 6: Commit** with message `feat: connect screen, session handling, workspace shell`.

### Task 8: Browse tab and row forms

**Files:** Create `src/components/BrowseTab.tsx`, `src/components/RowForm.tsx`; Modify `Workspace.tsx` (mount BrowseTab for `tab: 'browse'`); Test `src/components/BrowseTab.test.tsx`.

**Interfaces:**
- Consumes: `useSession`, `ConfirmDialog`, `parseDescribe`, `parseIndexes`, `primaryKey`, `toLiteral`, `cellToField`, `ValidationError`, `selectPage`, `countAll`, `insertRow`, `updateRow`, `deleteRow`, `countByPk`.
- Produces:
  - `BrowseTab(p: { table: string }): JSX.Element`
  - `RowForm(p: { table: string; columns: Column[]; mode: 'insert' | 'edit'; initial?: Cell[]; pk: string[]; onDone(): void; onCancel(): void }): JSX.Element`
  - The page size is the constant `PAGE_SIZE = 50`.

- [ ] **Step 1: Write the failing tests.** A fake query routes `DESCRIBE`, `SHOW INDEX`, `SELECT COUNT(*)` and `SELECT *`. The fixture is the table `users(id INT PK auto_increment, name VARCHAR(20) NULL, big BIGINT NULL)` with 340 rows reported.
  - **First load:**
    - It sends `` DESCRIBE `users` ``, `` SHOW INDEX FROM `users` ``, `` SELECT COUNT(*) FROM `users` `` and `` SELECT * FROM `users` ORDER BY `id` ASC LIMIT 50 OFFSET 0 `` (default sort is the first PK column).
    - It shows `rows 1-50 of 340`.
    - A `null` cell renders as an element with class `null` and text `NULL`, while the string `'NULL'` renders as plain text.
    - The bigint `'9223372036854775807'` renders unchanged.
  - **Sorting:** clicking the `name` header sends `ORDER BY \`name\` ASC`, and clicking it again sends `DESC`.
  - **Pagination:** Next sends `OFFSET 50` and shows `rows 51-100 of 340`. Page buttons show the first, the last, and the current page ±2.
  - **No primary key:** for a table without a PK, the note `Rows can be edited or deleted only in tables with a primary key.` appears, with no Edit or Delete buttons. `Insert row` is still present.
  - **Edit:**
    - Edit row 1 and change `name` to `zed`.
    - The preview reads `` UPDATE `users` SET `name` = 'zed' WHERE `id` = 1 ``.
    - Run sends exactly that statement, and the page then reloads.
  - **Edit with no change:** Save sends nothing and the form closes.
  - **Edit on a vanished row:**
    - When the update returns 0 and `countByPk` returns `0`, the tool shows `This row no longer exists` and reloads.
    - When the update returns 0 and the count is `1`, it treats the save as done, with no error.
  - **Delete:**
    - Delete opens a dialog showing `` DELETE FROM `users` WHERE `id` = 1 ``, and Confirm sends it.
    - When the delete returns 0 rows, the tool shows `This row no longer exists`.
  - **Delete emptying a page:** deleting the only row on the last page (page 7 of 7, 301 rows becoming 300) loads page 6.
  - **Insert:**
    - The form has no field required for `id`; it's empty with the hint `auto`.
    - Typing `4.2` in `id` shows `id must be a whole number` and sends nothing.
    - A valid insert sends `` INSERT INTO `users` (`name`) VALUES ('ann') ``, omitting the empty auto-increment `id`.
    - If every field is empty, the form shows `Fill in at least one column`.
  - **NULL checkbox:** a nullable column has a `NULL` checkbox. Checking it gives `NULL` in the preview and disables the input.
  - **SQL errors:** a failure from any statement shows `ERROR 1062 (23000): …` near the form, and the form stays open.
- [ ] **Step 2: Run** `npx vitest --run src/components/BrowseTab.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** both components.
  - Input per kind:

    | kind | input |
    |---|---|
    | `int` | `type=number step=1` |
    | `double` | `type=number step=any` |
    | `varchar` | `type=text maxLength` |
    | `text` | textarea |
    | `date` | `type=date` |
    | `datetime` | `type=datetime-local step=1` |
    | `bool` | checkbox |

  - Edit compares each field's text with `cellToField(initial)` to find the changed columns.
  - The PK literals come from the *initial* values.
  - Long text cells are CSS-truncated (`max-width: 24ch`, ellipsis), with the full value in `title`.
- [ ] **Step 4: Run** `npx vitest --run`. Expected: all pass.
- [ ] **Step 5: Commit** with message `feat: browse tab with insert, edit and delete`.

### Task 9: Structure tab

**Files:** Create `src/components/StructureTab.tsx`; Modify `Workspace.tsx`; Test `src/components/StructureTab.test.tsx`.

**Interfaces:**
- Consumes: `useSession`, `ConfirmDialog`, `parseDescribe`, `parseIndexes`, `createIndex`, `dropIndex`, `dropTable`.
- Produces: `StructureTab(p: { table: string; onDropped(): void }): JSX.Element`. `Workspace` passes an `onDropped` that switches to `{kind:'sql'}`.

- [ ] **Step 1: Write the failing tests:**
  - **Columns table:** it shows the `DESCRIBE` columns `Field`, `Type`, `Null`, `Key`, `Default` and `Extra` as returned, with `NULL` defaults rendered in the null style.
  - **Indexes table:** index `ab` lists its columns as `a, b`, and shows `unique` or `non-unique`. `PRIMARY` has no Drop button.
  - **Add index:**
    - The form fields are the name, the columns (picked in order, shown as removable chips) and a unique checkbox.
    - Submitting opens a confirm dialog with `` CREATE UNIQUE INDEX `idx_ab` ON `users` (`a`, `b`) ``. Confirming sends it and reloads the structure.
    - An empty name or no columns disables Add.
  - **Drop index:** the confirm dialog shows `` DROP INDEX `idx_ab` ON `users` ``, and confirming sends it.
  - **Drop table:** the confirm dialog shows `` DROP TABLE `users` ``. Confirming sends it and calls `onDropped`.
  - **Transaction warning:** while `inTransaction` is true, all three dialogs show `This commits the open transaction first.`
  - **SQL error:** on a failure, the error renders inside the open dialog, and the dialog stays open.
- [ ] **Step 2: Run** `npx vitest --run src/components/StructureTab.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** `StructureTab.tsx`.
- [ ] **Step 4: Run** `npx vitest --run`. Expected: all pass.
- [ ] **Step 5: Commit** with message `feat: structure tab with index and table management`.

### Task 10: New table form

**Files:** Create `src/components/NewTableForm.tsx`; Modify `Workspace.tsx`; Test `src/components/NewTableForm.test.tsx`.

**Interfaces:**
- Consumes: `useSession`, `createTable`, `ColumnDef`, `SqlType`, `ValidationError`.
- Produces: `NewTableForm(p: { onCreated(table: string): void }): JSX.Element`. `Workspace` opens `{kind:'table', table, tab:'structure'}` on creation.

- [ ] **Step 1: Write the failing tests:**
  - **Starting state:** the form starts with one column row: `id`, `INT`, not null, auto increment, primary key.
  - **Live preview:**
    - Typing the table name `users` and adding the row `email` / `VARCHAR` / length `80` / unique updates the live preview to the exact `createTable` output from Task 6.
    - Changing the type to `VARCHAR` shows the length input. Other types hide it.
  - **Removing a column:** removing a row updates the preview.
  - **Validation:** an invalid definition shows the `ValidationError` message in place of the preview, and `Create` is disabled.
  - **Create:**
    - `Create` sends the previewed SQL. On success it calls `onCreated('users')`, and the sidebar refresh follows from the `CREATE` statement bumping the schema.
    - A SQL failure shows `ERROR …`, and the form keeps its values.
- [ ] **Step 2: Run** `npx vitest --run src/components/NewTableForm.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** `NewTableForm.tsx`.
- [ ] **Step 4: Run** `npx vitest --run`. Expected: all pass.
- [ ] **Step 5: Commit** with message `feat: new table form with live sql preview`.

### Task 11: SQL tab and result view

**Files:** Create `src/components/SqlTab.tsx`, `src/components/ResultView.tsx`; Modify `Workspace.tsx` (mount for both `{kind:'sql'}` and the table `sql` tab); Test `src/components/SqlTab.test.tsx`.

**Interfaces:**
- Consumes: `useSession`, `QueryResponse`, `quoteIdent`.
- Produces:
  - `SqlTab(p: { table?: string }): JSX.Element`. With a table, an empty editor is prefilled with `` SELECT * FROM `t` LIMIT 50 ``.
  - `ResultView(p: { response: QueryResponse }): JSX.Element`.
  - `formatOk(r: OkResult): string`, exported from `ResultView.tsx` and following the copy rule.

- [ ] **Step 1: Write the failing tests:**
  - **Running:** Run and Ctrl+Enter in the textarea both send the text as typed.
  - **Results in order:**
    - Two `rows` results render as two tables, each headed by its statement's SQL.
    - An `ok` result renders `formatOk`: `1 row affected (last insert id 7)` and `3 rows affected` (with `insertId 0`, no id part).
    - A failure renders after the earlier results as `ERROR 1146 (42S02): Table 'nope' doesn't exist`.
  - **Duplicate column names:** `SELECT 1 AS a, 2 AS a` renders two `a` headers.
  - **Explain:**
    - With `SELECT * FROM t;  ` in the editor, Explain sends `EXPLAIN SELECT * FROM t` (trailing semicolon and space removed).
    - A result whose only column is `EXPLAIN` renders the rows joined by newlines in a `<pre>`.
  - **Empty input:** Run with empty input sends nothing.
  - **Schema refresh:** running `CREATE TABLE x (id INT)` makes the sidebar send `SHOW TABLES` again (via the `schemaVersion` bump in `run`).
- [ ] **Step 2: Run** `npx vitest --run src/components/SqlTab.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** both components. The editor is a monospace `<textarea>` 10 rows tall. Result tables scroll horizontally.
- [ ] **Step 4: Run** `npx vitest --run`, `npm run build` and `npm run lint`. Expected: all pass, build succeeds and lint is clean.
- [ ] **Step 5: Commit** with message `feat: sql console with results and explain`.

### Task 12: README and end-to-end check

**Files:** Create `README.md`; Modify anything the check finds broken, each change with a test first.

- [ ] **Step 1: Write `README.md`** with these sections:
  - **What it is:** one paragraph.
  - **Requirements:** Node 24, plus a running RustQL server, with the `--serve` command from the RustQL README.
  - **Usage:** `npm install`, then `npm run dev`, or `npm run build` followed by `npm start`.
  - **Features list.**
  - **Limits** (the engine's, from spec §4): no ALTER TABLE, a single database, no users.
  - **Security notes:** localhost only, the header/Host/Origin checks, and the password kept in memory only.
  - **Tests:** `npm test`, plus the integration env and the WSL server command.
- [ ] **Step 2: End-to-end check against the integration server.**
  - Run `npm run build`, then start `npm start` in the background.
  - With `fetch` from a node one-liner, send `X-RustQL-Admin: 1` and `Host: localhost:5174`, then check:
    - `POST /api/connect` (port 3399, password from env) gives 200 with `database: 'rqa-it'`.
    - With the returned cookie, `POST /api/query` with `SHOW TABLES; SELECT 1` gives 200 with 2 results.
    - `GET /` gives 200 HTML.
    - Without the header, `POST /api/query` gives 403.
  - Stop the server.
- [ ] **Step 3: Run** `npx vitest --run`, then the integration suites with env, then `npm run build` and `npm run lint`. Expected: all green.
- [ ] **Step 4: Commit** with message `docs: readme and usage`.
