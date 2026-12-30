// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { ConnectError, LostConnection, SqlError, type DbConn, type RawResult } from './db.ts'
import { SessionStore } from './sessions.ts'

const SENTINEL = 'SENTINEL-OUTSIDE-STATIC-DIR'
const PASSWORD = 'hunter2-secret'
const creds = { host: '127.0.0.1', port: 3307, user: 'root', password: PASSWORD }

let server: Server
let port: number
let base: string
let work: string
let queries: string[]
let inTx: boolean
let failConnect: Error | null
let lostCbs: Array<() => void>
let breakQueries: boolean
let dbAnswer: string | null
let probeOpensTx = false
let connectDbs: Array<string | undefined>
let usersClosed: number
let usersRows: string[][]

function fakeConn(): DbConn {
  return {
    query: async (sql: string): Promise<RawResult> => {
      queries.push(sql)
      if (breakQueries) throw new LostConnection()
      if (sql === 'COMMIT' || sql === 'ROLLBACK') inTx = false
      if (sql === 'SELECT DATABASE()') {
        if (probeOpensTx) inTx = true
        return { kind: 'rows', columns: ['DATABASE()'], rows: [[dbAnswer]] }
      }
      if (sql.includes('GRANT ALL') && sql.includes('IDENTIFIED')) {
        const rest = sql.slice(sql.indexOf('IDENTIFIED'))
        throw new SqlError(1064, '42000', `You have an error in your SQL syntax near '${rest}' at line 1`)
      }
      if (sql.includes('nope') || (sql.includes('pw') && sql.includes('BAD'))) throw new SqlError(1146, '42S02', 'no such table')
      return { kind: 'rows', columns: ['n'], rows: [[1]] }
    },
    inTransaction: () => inTx,
    onLost: (cb) => { lostCbs.push(cb) },
    close: async () => {},
  }
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'rqa-app-'))
  work = join(base, 'dist')
  mkdirSync(join(work, 'assets'), { recursive: true })
  writeFileSync(join(work, 'index.html'), '<html>app shell</html>')
  writeFileSync(join(work, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(base, 'package.json'), SENTINEL)

  const store = new SessionStore({
    connect: async (_c, database) => {
      connectDbs.push(database)
      if (failConnect) throw failConnect
      if (database === 'mysql') {
        const conn = fakeConn()
        conn.query = async (sql: string): Promise<RawResult> => {
          queries.push(sql)
          return { kind: 'rows', columns: ['User', 'Host'], rows: usersRows }
        }
        conn.close = async () => { usersClosed++ }
        return { conn, database: 'mysql', account: { user: 'ana', host: '%' } }
      }
      return { conn: fakeConn(), database: 'demo', account: { user: 'ana', host: '%' } }
    },
  })
  server = createServer()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
  // allowedHosts needs the real port, known only after listen.
  server.on('request', createApp({ store, allowedHosts: [`localhost:${port}`, `127.0.0.1:${port}`], staticDir: work }))
})

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()))
  rmSync(base, { recursive: true, force: true })
})

beforeEach(() => {
  queries = []
  inTx = false
  failConnect = null
  lostCbs = []
  breakQueries = false
  dbAnswer = 'demo'
  probeOpensTx = false
  connectDbs = []
  usersClosed = 0
  usersRows = [['ana', '%'], ['root', '%']]
})

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; text: string; json: () => any }

function raw(
  path: string,
  o: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { Host: `localhost:${port}`, ...o.headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) })
        })
      },
    )
    req.on('error', reject)
    req.end(o.body)
  })
}

let cookie = ''
function api(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const method = init.method ?? (init.body === undefined ? 'GET' : 'POST')
  return raw(path, {
    method,
    headers: {
      'X-RustQL-Admin': '1',
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

async function connect() {
  const r = await api('/api/connect', { body: creds })
  cookie = String(r.headers['set-cookie']).split(';')[0]
  return r
}

describe('api flow', () => {
  beforeEach(() => { cookie = '' })

  it('connects, queries, disconnects', async () => {
    const c = await connect()
    expect(c.status).toBe(200)
    expect(c.json()).toEqual({
      database: 'demo',
      server: '127.0.0.1:3307',
      inTransaction: false,
      user: 'root',
      accountUser: 'ana',
      accountHost: '%',
    })
    const sc = String(c.headers['set-cookie'])
    expect(sc).toContain('HttpOnly')
    expect(sc).toContain('SameSite=Strict')
    expect(sc).toContain('Path=/')
    expect(c.text).not.toContain(PASSWORD)

    expect((await api('/api/session')).status).toBe(200)
    const q = await api('/api/query', { body: { sql: 'SELECT 1; SELECT 2' } })
    expect(q.status).toBe(200)
    expect(q.json().results).toHaveLength(2)
    expect(q.headers['cache-control']).toBe('no-store')

    const d = await api('/api/disconnect', { method: 'POST', body: {} })
    expect(d.status).toBe(204)
    expect(String(d.headers['set-cookie'])).toContain('Max-Age=0')
    const s = await api('/api/session')
    expect(s.status).toBe(401)
    expect(s.json().error.kind).toBe('none')
  })

  it('query response carries the current database', async () => {
    await connect()
    dbAnswer = 'shop'
    const q = await api('/api/query', { body: { sql: 'USE shop' } })
    expect(q.json().database).toBe('shop')
    expect((await api('/api/session')).json().database).toBe('shop')
  })

  it('failed batch still reports the database', async () => {
    await connect()
    dbAnswer = 'shop'
    const q = await api('/api/query', { body: { sql: 'SELECT * FROM nope' } })
    expect(q.json().error).not.toBeNull()
    expect(q.json().database).toBe('shop')
  })

  it('null database round-trips', async () => {
    await connect()
    dbAnswer = null
    const q = await api('/api/query', { body: { sql: 'DROP DATABASE demo' } })
    expect(q.json().database).toBeNull()
    expect((await api('/api/session')).json().database).toBeNull()
  })

  it('disconnect works without a session', async () => {
    expect((await api('/api/disconnect', { method: 'POST', body: {} })).status).toBe(204)
  })

  it('maps ConnectError to 400 connect', async () => {
    failConnect = new ConnectError("Can't reach 127.0.0.1:3307. Is the RustQL server running?")
    const r = await api('/api/connect', { body: creds })
    expect(r.status).toBe(400)
    expect(r.json()).toEqual({
      error: { kind: 'connect', message: "Can't reach 127.0.0.1:3307. Is the RustQL server running?" },
    })
  })

  it('maps SqlError on connect to the ERROR format', async () => {
    failConnect = new SqlError(1045, '28000', 'Access denied')
    const r = await api('/api/connect', { body: creds })
    expect(r.json().error.message).toBe('ERROR 1045 (28000): Access denied')
  })

  it('rejects an invalid connect body', async () => {
    const r = await api('/api/connect', { body: { host: 'x' } })
    expect(r.status).toBe(400)
    expect(r.json().error.kind).toBe('bad-request')
  })

  it('returns 503 lost until reconnect, without touching the connection', async () => {
    await connect()
    for (const cb of lostCbs) cb()
    queries = []
    const q = await api('/api/query', { body: { sql: 'SELECT 1' } })
    expect(q.status).toBe(503)
    expect(q.json()).toEqual({ error: { kind: 'lost', message: 'Lost connection to RustQL' } })
    expect(queries).toEqual([])

    expect((await api('/api/reconnect', { body: {} })).status).toBe(200)
    expect((await api('/api/query', { body: { sql: 'SELECT 1' } })).status).toBe(200)
  })

  it('returns 503 when the connection drops mid-batch', async () => {
    await connect()
    breakQueries = true
    expect((await api('/api/query', { body: { sql: 'SELECT 1' } })).status).toBe(503)
    breakQueries = false
    expect((await api('/api/query', { body: { sql: 'SELECT 1' } })).status).toBe(503)
  })

  it('reconnect without a session is 401', async () => {
    expect((await api('/api/reconnect', { body: {} })).status).toBe(401)
  })

  it('rejects a non-string sql', async () => {
    await connect()
    const r = await api('/api/query', { body: { sql: 5 } })
    expect(r.status).toBe(400)
    expect(r.json().error.kind).toBe('bad-request')
  })

  it('rejects a body over 1 MiB with 413', async () => {
    await connect()
    const r = await api('/api/query', { body: { sql: 'x'.repeat(1024 * 1024 + 10) } })
    expect(r.status).toBe(413)
    expect(queries).toEqual([])
  })

  it('mirrors inTransaction after the batch', async () => {
    await connect()
    inTx = true
    expect((await api('/api/query', { body: { sql: 'BEGIN' } })).json().inTransaction).toBe(true)
    inTx = false
    expect((await api('/api/query', { body: { sql: 'ROLLBACK' } })).json().inTransaction).toBe(false)
  })

  it('rolls back a transaction that only the database check opened', async () => {
    await connect()
    probeOpensTx = true
    const r = await api('/api/query', { body: { sql: 'COMMIT' } })
    expect(r.json().inTransaction).toBe(false)
    expect(queries).toEqual(['COMMIT', 'SELECT DATABASE()', 'ROLLBACK'])
  })

  it('leaves a user transaction alone', async () => {
    await connect()
    probeOpensTx = true
    inTx = true
    const r = await api('/api/query', { body: { sql: 'SELECT 1' } })
    expect(r.json().inTransaction).toBe(true)
    expect(queries).not.toContain('ROLLBACK')
  })

  it('reports a SQL failure in the body, not the status', async () => {
    await connect()
    const r = await api('/api/query', { body: { sql: 'SELECT * FROM nope' } })
    expect(r.status).toBe(200)
    expect(r.json().error.code).toBe(1146)
  })

  it('session reports the account', async () => {
    await connect()
    const j = (await api('/api/session')).json()
    expect(j.user).toBe('root')
    expect(j.accountUser).toBe('ana')
    expect(j.accountHost).toBe('%')
  })

  it('users route lists accounts', async () => {
    await connect()
    connectDbs = []
    queries = []
    const r = await api('/api/users')
    expect(r.status).toBe(200)
    expect(r.json()).toEqual({ users: [{ user: 'ana', host: '%' }, { user: 'root', host: '%' }] })
    expect(connectDbs).toEqual(['mysql'])
    expect(queries).toEqual(['SELECT User, Host FROM user ORDER BY User, Host'])
    expect(usersClosed).toBe(1)
  })

  it('users route returns a refusal', async () => {
    await connect()
    failConnect = new SqlError(1044, '42000', 'Access denied')
    const r = await api('/api/users')
    expect(r.status).toBe(200)
    expect(r.json()).toEqual({ error: { sql: '', code: 1044, sqlState: '42000', message: 'Access denied' } })
  })

  it('users route needs a session', async () => {
    cookie = ''
    expect((await api('/api/users')).status).toBe(401)
  })

  it('query echoes masked passwords', async () => {
    await connect()
    const ok = await api('/api/query', { body: { sql: "ALTER USER a IDENTIFIED BY 'pw'" } })
    expect(ok.json().results[0].sql).toContain("'•••'")
    expect(ok.text).not.toContain('pw')
    const bad = await api('/api/query', { body: { sql: "BAD ALTER USER a IDENTIFIED BY 'pw'" } })
    expect(bad.json().error.sql).toContain("'•••'")
    expect(bad.text).not.toContain("'pw'")
  })

  it('a failing statement message does not show the password either', async () => {
    await connect()
    const r = await api('/api/query', { body: { sql: "GRANT ALL ON *.* TO 'ana'@'%' IDENTIFIED BY 'sec''ret'" } })
    const e = r.json().error
    expect(e.code).toBe(1064)
    expect(e.message).toContain('•••')
    expect(r.text).not.toContain('sec')
  })

  it('404s unknown API routes', async () => {
    expect((await api('/api/nothing')).status).toBe(404)
  })
})

describe('guard', () => {
  beforeEach(async () => { cookie = ''; await connect(); queries = [] })

  it('blocks a request without the header', async () => {
    const r = await raw('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ sql: 'SELECT 1' }),
    })
    expect(r.status).toBe(403)
    expect(r.json().error.kind).toBe('forbidden')
    expect(queries).toEqual([])
  })

  it('blocks a foreign Host', async () => {
    const r = await api('/api/query', { body: { sql: 'SELECT 1' }, headers: { Host: 'evil.example:5174' } })
    expect(r.status).toBe(403)
    expect(queries).toEqual([])
  })

  it('blocks text/plain POSTs', async () => {
    const r = await api('/api/query', {
      body: { sql: 'SELECT 1' },
      headers: { 'Content-Type': 'text/plain' },
    })
    expect(r.status).toBe(403)
    expect(queries).toEqual([])
  })

  it('blocks a foreign Origin', async () => {
    const r = await api('/api/query', { body: { sql: 'SELECT 1' }, headers: { Origin: 'http://evil.example' } })
    expect(r.status).toBe(403)
    expect(queries).toEqual([])
  })

  it('treats a differently-cased /API path as static, in guard and router alike', async () => {
    // /API/query is not an API path for either guard or router: it is a static fallback.
    const r = await raw('/API/query', { headers: {} })
    expect(r.status).toBe(200)
    expect(r.text).toContain('app shell')
    expect(queries).toEqual([])
  })
})

describe('static files', () => {
  it('serves index.html at / and deep links', async () => {
    for (const p of ['/', '/some/deep/link']) {
      const r = await raw(p)
      expect(r.status).toBe(200)
      expect(String(r.headers['content-type'])).toContain('text/html')
      expect(r.text).toContain('app shell')
    }
  })

  it('serves assets with the right type', async () => {
    const r = await raw('/assets/app.js')
    expect(r.status).toBe(200)
    expect(String(r.headers['content-type'])).toContain('text/javascript')
  })

  it.each(['/../package.json', '/%2e%2e/package.json', '/assets/..%2f..%2fpackage.json', '/assets/../../package.json', '/%00'])(
    'never serves files outside staticDir: %s',
    async (p) => {
      const r = await raw(p)
      expect(r.text).not.toContain(SENTINEL)
    },
  )

  it('returns 404 for non-API paths when staticDir is null', async () => {
    const store = new SessionStore({ connect: async () => ({ conn: fakeConn(), database: 'demo', account: { user: 'ana', host: '%' } }) })
    const s = createServer(createApp({ store, allowedHosts: ['localhost:1'], staticDir: null }))
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    const p = (s.address() as AddressInfo).port
    const status = await new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port: p, path: '/', headers: { Host: 'localhost:1' } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      }).on('error', reject).end()
    })
    await new Promise<void>((r) => s.close(() => r()))
    expect(status).toBe(404)
  })
})
