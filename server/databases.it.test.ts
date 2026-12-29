// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { connectMysql, currentDatabase, probeDatabase, SqlError } from './db.ts'
import type { DbConn } from './db.ts'
import { runBatch } from './run.ts'
import { SessionStore } from './sessions.ts'
import { createDatabase, dropDatabase, renameDatabase, selectDatabaseSql } from '../src/sql/build.ts'
import { parseDatabaseStatus } from '../src/sql/databases.ts'
import { quoteIdent } from '../src/sql/quote.ts'

const port = Number(process.env.RUSTQL_TEST_PORT)
const password = process.env.RUSTQL_TEST_PASSWORD ?? ''
const base = { host: '127.0.0.1', port, user: 'root', password }

function rand(): string {
  return `rqa_it_${Math.random().toString(36).slice(2, 10)}`
}

describe.skipIf(!process.env.RUSTQL_TEST_PORT)('database management', () => {
  const opened: DbConn[] = []
  const created = new Set<string>()

  async function open() {
    const r = await connectMysql(base)
    opened.push(r.conn)
    return r
  }
  async function make(name = rand()): Promise<string> {
    created.add(name)
    const { conn } = await open()
    await conn.query(createDatabase(name))
    await conn.close()
    return name
  }

  afterEach(async () => {
    for (const c of opened.splice(0)) await c.close().catch(() => {})
    const { conn } = await connectMysql(base)
    try {
      for (const name of created) {
        await conn.query(dropDatabase(name)).catch(() => {})
      }
      // Renamed databases are not in `created` under their new name.
      const r = await conn.query('SHOW DATABASES')
      if (r.kind === 'rows') {
        for (const row of r.rows) {
          const n = String(row[0])
          if (n.startsWith('rqa_it_')) await conn.query(dropDatabase(n)).catch(() => {})
        }
      }
    } finally {
      created.clear()
      await conn.close()
    }
  })

  it('connect reports the starting database', async () => {
    const { database } = await open()
    expect(database).toBe('it')
  })

  it('create, use, query, drop', async () => {
    const name = await make()
    const { conn } = await open()
    const r = await runBatch(
      conn,
      `${selectDatabaseSql(name)}; CREATE TABLE t (id INT PRIMARY KEY); INSERT INTO t VALUES (1); SELECT id FROM t`,
    )
    expect(r.error).toBeNull()
    expect(await currentDatabase(conn)).toBe(name)
    expect(r.results[3]).toMatchObject({ kind: 'rows', rows: [[1]] })
    await conn.query(selectDatabaseSql('it'))
    expect(await currentDatabase(conn)).toBe('it')
    await conn.query(dropDatabase(name))
    created.delete(name)
    await expect(conn.query(selectDatabaseSql(name))).rejects.toBeInstanceOf(SqlError)
  })

  it('status row parses', async () => {
    const name = await make()
    const { conn } = await open()
    await conn.query(selectDatabaseSql(name))
    await conn.query('CREATE TABLE t (id INT PRIMARY KEY)')
    const res = await conn.query('SHOW DATABASE STATUS')
    expect(res.kind).toBe('rows')
    if (res.kind !== 'rows') return
    const all = parseDatabaseStatus({ sql: 'SHOW DATABASE STATUS', ...res })
    const mine = all.filter((d) => d.name === name)
    expect(mine).toHaveLength(1)
    expect(all.filter((d) => d.name === 'it')).toHaveLength(1)
    expect(new Set(all.map((d) => d.name)).size).toBe(all.length)
    expect(mine[0].tables).toBe(1)
    expect(mine[0].format).toBe(5)
  })

  it('drop refused while a second connection is in the database', async () => {
    const name = await make()
    const { conn: a } = await open()
    const { conn: b } = await open()
    await b.query(selectDatabaseSql(name))
    const err = await a.query(dropDatabase(name)).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(SqlError)
    expect((err as SqlError).code).toBe(1105)
    expect((err as SqlError).message).toMatch(/in use/i)
    await b.close()
    // The server notices the closed connection asynchronously.
    let last: unknown = null
    for (let i = 0; i < 20; i++) {
      try {
        await a.query(dropDatabase(name))
        last = null
        break
      } catch (e) {
        last = e
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    expect(last).toBeNull()
    created.delete(name)
  })

  it('rename follows the current database', async () => {
    const name = await make()
    const to = rand()
    created.add(to)
    const { conn } = await open()
    await conn.query(selectDatabaseSql(name))
    await conn.query(renameDatabase(name, to))
    created.delete(name)
    expect(await currentDatabase(conn)).toBe(to)
  })

  it("reconnect after the database was dropped continues in the server's starting database", async () => {
    const name = await make()
    const store = new SessionStore({ connect: connectMysql })
    const s = await store.create(base)
    try {
      await s.conn.query(selectDatabaseSql(name))
      s.database = await currentDatabase(s.conn)
      expect(s.database).toBe(name)
      const { conn: other } = await open()
      // The session itself is in the database, so move it out, drop, then
      // pretend it was in the dropped one when it reconnects.
      await s.conn.query(selectDatabaseSql('it'))
      await other.query(dropDatabase(name))
      created.delete(name)
      s.database = name
      await store.reconnect(s)
      // The session continues instead of failing, and what it reports is what
      // the new connection is really in (the server's starting database).
      expect(s.database).not.toBe(name)
      expect(s.database).toBe(await currentDatabase(s.conn))
      const r = await s.conn.query('SELECT 1')
      expect(r.kind).toBe('rows')
    } finally {
      await store.close(s.id)
    }
  })

  it('autocommit off: COMMIT leaves no transaction and USE still works', async () => {
    const name = await make()
    const { conn } = await open()
    await conn.query('SET autocommit = 0')
    await runBatch(conn, 'SELECT 1')
    await runBatch(conn, 'COMMIT')
    const probe = await probeDatabase(conn)
    expect(probe.inTransaction).toBe(false)
    expect(conn.inTransaction()).toBe(false)
    const r = await runBatch(conn, selectDatabaseSql(name))
    expect(r.error).toBeNull()
    expect((await probeDatabase(conn)).database).toBe(name)
    expect(conn.inTransaction()).toBe(false)
  })

  it("SHOW CREATE DATABASE matches the builder's quoting", async () => {
    const name = `rqa_it_$x${Math.random().toString(36).slice(2, 6)}`
    await make(name)
    const { conn } = await open()
    const r = await conn.query(`SHOW CREATE DATABASE ${quoteIdent(name)}`)
    expect(r.kind).toBe('rows')
    if (r.kind !== 'rows') return
    expect(String(r.rows[0][1])).toContain(quoteIdent(name))
  })
})
