// @vitest-environment node
import { createServer, request } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { UsersResponse } from '../shared/api.ts'
import { connectMysql, SqlError } from './db.ts'
import type { DbConn } from './db.ts'
import { createApp } from './app.ts'
import { SessionStore } from './sessions.ts'
import { alterPassword, createUser, dropUser, grantChanges, parseGrants, renameUser, showGrants } from '../src/sql/users.ts'
import type { AccountName, Grant } from '../src/sql/users.ts'

const port = Number(process.env.RUSTQL_TEST_PORT)
const password = process.env.RUSTQL_TEST_PASSWORD ?? ''
const base = { host: '127.0.0.1', port, user: 'root', password }
const none = { privs: [], grantOption: false }

function rand(): string {
  return `rqa_it_${Math.random().toString(36).slice(2, 10)}`
}

describe.skipIf(!process.env.RUSTQL_TEST_PORT)('users and privileges', () => {
  const opened: DbConn[] = []
  const names = new Set<string>()
  let server: Server
  let store: SessionStore
  let appPort = 0

  beforeAll(async () => {
    store = new SessionStore({ connect: connectMysql })
    server = createServer()
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    appPort = (server.address() as AddressInfo).port
    server.on('request', createApp({ store, allowedHosts: [`127.0.0.1:${appPort}`], staticDir: null }))
  })
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
  })

  async function open(creds = base) {
    const r = await connectMysql(creds)
    opened.push(r.conn)
    return r
  }
  async function admin(): Promise<DbConn> {
    return (await open()).conn
  }
  // Creates an account (host %) as root; it is dropped in afterEach.
  async function make(user = rand(), pw = 'pw1'): Promise<AccountName> {
    const acct = { user, host: '%' }
    names.add(user)
    await (await admin()).query(createUser(acct, pw))
    return acct
  }
  async function grantsOf(conn: DbConn, a: AccountName): Promise<Grant[]> {
    const r = await conn.query(showGrants(a))
    if (r.kind !== 'rows') throw new Error('expected rows')
    const p = parseGrants(r.rows.map((row) => String(row[0])))
    expect(p.unknown).toEqual([])
    return p.grants
  }
  async function code(p: Promise<unknown>): Promise<number | null> {
    try {
      await p
      return null
    } catch (e) {
      if (e instanceof SqlError) return e.code
      throw e
    }
  }
  // GET /api/users with the cookie of a session store entry.
  async function usersFor(creds: typeof base): Promise<UsersResponse> {
    const s = await store.create(creds)
    try {
      return await new Promise<UsersResponse>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: appPort,
            path: '/api/users',
            headers: { Host: `127.0.0.1:${appPort}`, 'X-RustQL-Admin': '1', Cookie: `rqa_sid=${s.id}` },
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as UsersResponse)
              } catch (e) {
                reject(e)
              }
            })
          },
        )
        req.on('error', reject)
        req.end()
      })
    } finally {
      await store.close(s.id)
    }
  }

  afterEach(async () => {
    for (const c of opened.splice(0)) await c.close().catch(() => {})
    const { conn } = await connectMysql(base, 'mysql')
    try {
      const r = await conn.query('SELECT User, Host FROM user')
      if (r.kind === 'rows') {
        for (const row of r.rows) {
          const user = String(row[0])
          if (names.has(user) || user.startsWith('rqa_it_')) {
            await conn.query(dropUser({ user, host: String(row[1]) })).catch(() => {})
          }
        }
      }
    } finally {
      names.clear()
      await conn.close()
    }
  })

  it("session reports root's account", async () => {
    const r = await open()
    expect(r.account).toEqual({ user: 'root', host: '%' })
  })

  it('users route lists root and a new account', async () => {
    const a = await make()
    const res = await usersFor(base)
    expect('users' in res).toBe(true)
    if (!('users' in res)) return
    expect(res.users).toContainEqual({ user: 'root', host: '%' })
    expect(res.users).toContainEqual(a)
  })

  it('grant at each level, then the account is refused elsewhere', async () => {
    const pw = "it's\\"
    const a = await make(rand(), pw)
    const root = await admin()
    await root.query('CREATE TABLE IF NOT EXISTS rqa_it_t (id INT PRIMARY KEY)')
    try {
      const level = { kind: 'database' as const, db: 'it' }
      const tbl = { kind: 'table' as const, db: 'it', table: 'rqa_it_t' }
      const glob = { kind: 'global' as const }
      for (const [lv, p] of [[level, 'SELECT'], [tbl, 'INSERT'], [glob, 'RELOAD']] as const) {
        for (const sql of grantChanges(a, lv, none, { privs: [p], grantOption: false })) await root.query(sql)
      }
      const grants = await grantsOf(root, a)
      expect(grants).toContainEqual({ level, privs: ['SELECT'], grantOption: false })
      expect(grants).toContainEqual({ level: tbl, privs: ['INSERT'], grantOption: false })
      expect(grants).toContainEqual({ level: glob, privs: ['RELOAD'], grantOption: false })

      const { conn } = await open({ ...base, user: a.user, password: pw })
      const sel = await conn.query('SELECT * FROM rqa_it_t')
      expect(sel.kind).toBe('rows')
      expect(await code(conn.query('DELETE FROM rqa_it_t'))).toBe(1142)
    } finally {
      await root.query('DROP TABLE IF EXISTS rqa_it_t').catch(() => {})
    }
  })

  it('masked echo', async () => {
    const secret = "it's\\"
    const user = rand()
    names.add(user)
    const acct = { user, host: '%' }
    const s = await store.create(base)
    try {
      const post = (sql: string) =>
        new Promise<{ results: { sql: string }[]; error: { sql: string } | null }>((resolve, reject) => {
          const req = request(
            {
              host: '127.0.0.1',
              port: appPort,
              path: '/api/query',
              method: 'POST',
              headers: {
                Host: `127.0.0.1:${appPort}`,
                'X-RustQL-Admin': '1',
                'Content-Type': 'application/json',
                Cookie: `rqa_sid=${s.id}`,
              },
            },
            (rs) => {
              const chunks: Buffer[] = []
              rs.on('data', (c: Buffer) => chunks.push(c))
              rs.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))))
            },
          )
          req.on('error', reject)
          req.end(JSON.stringify({ sql }))
        })
      const leaks = (r: { results: { sql: string }[]; error: { sql: string } | null }) =>
        [...r.results.map((x) => x.sql), ...(r.error ? [r.error.sql] : [])].filter(
          (q) => q.includes("it's") || q.includes("it\\'s") || q.includes('\\\\'),
        )
      const created = await post(createUser(acct, secret))
      expect(created.error).toBeNull()
      expect(created.results[0].sql).toContain("'•••'")
      expect(leaks(created)).toEqual([])
      const changed = await post(alterPassword(acct, secret))
      expect(changed.error).toBeNull()
      expect(leaks(changed)).toEqual([])
      // A failing statement is masked too (1396: no such account).
      const bad = await post(alterPassword({ user: rand(), host: '%' }, secret))
      expect(bad.error).not.toBeNull()
      expect(bad.error?.sql).toContain("'•••'")
      expect(leaks(bad)).toEqual([])
      // MySQL 5.x style GRANT ... IDENTIFIED BY is a syntax error here; neither the sql nor the message may show the secret.
      const word = 'sec' + Math.random().toString(36).slice(2, 8)
      const old = await post(`GRANT ALL ON *.* TO '${user}'@'%' IDENTIFIED BY '${word}'`)
      expect(old.error).toMatchObject({ code: 1064 })
      expect(JSON.stringify(old)).not.toContain(word)
      expect((old.error as { message?: string }).message).toContain('•••')
      // The real password reached the engine.
      const ok = await open({ ...base, user, password: secret })
      expect(ok.account.user).toBe(user)
    } finally {
      await store.close(s.id)
    }
  })

  it('revoke, rename, change password', async () => {
    const a = await make(rand(), 'old')
    const root = await admin()
    const lv = { kind: 'database' as const, db: 'it' }
    for (const sql of grantChanges(a, lv, none, { privs: ['SELECT'], grantOption: false })) await root.query(sql)
    try {
      await root.query('CREATE TABLE IF NOT EXISTS rqa_it_t2 (id INT PRIMARY KEY)')
      const after = await open({ ...base, user: a.user, password: 'old' })
      expect(after.database).toBe('it')
      for (const sql of grantChanges(a, lv, { privs: ['SELECT'], grantOption: false }, none)) await root.query(sql)
      expect(await code(after.conn.query('SELECT * FROM rqa_it_t2'))).toBe(1142)

      for (const sql of grantChanges(a, lv, none, { privs: ['SELECT'], grantOption: false })) await root.query(sql)
      const to = { user: rand(), host: '%' }
      names.add(to.user)
      await root.query(renameUser(a, to))
      expect(await grantsOf(root, to)).toContainEqual({ level: lv, privs: ['SELECT'], grantOption: false })

      await root.query(alterPassword(to, 'new'))
      const ok = await open({ ...base, user: to.user, password: 'new' })
      expect(ok.account.user).toBe(to.user)
      await expect(connectMysql({ ...base, user: to.user, password: 'old' })).rejects.toBeInstanceOf(SqlError)
    } finally {
      await root.query('DROP TABLE IF EXISTS rqa_it_t2').catch(() => {})
    }
  })

  it('odd user names', async () => {
    const root = await admin()
    for (const user of ['a b', "o'neil", 'x@y']) {
      const a = { user, host: '%' }
      await root.query(dropUser(a)).catch(() => {})
      names.add(user)
      await root.query(createUser(a, 'pw'))
      const res = await usersFor(base)
      if (!('users' in res)) throw new Error('users route refused')
      expect(res.users).toContainEqual(a)
      expect(await grantsOf(root, a)).toEqual([{ level: { kind: 'global' }, privs: [], grantOption: false }])
      await root.query(dropUser(a))
      names.delete(user)
    }
  })

  it('users route refused without privileges on mysql', async () => {
    const a = await make(rand(), 'pw1')
    const res = await usersFor({ ...base, user: a.user, password: 'pw1' })
    expect(res).toMatchObject({ error: { code: 1044 } })
  })
})
