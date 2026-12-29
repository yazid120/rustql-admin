// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest'
import { connectMysql, ConnectError, SqlError } from './db.ts'
import type { DbConn } from './db.ts'

const port = Number(process.env.RUSTQL_TEST_PORT)
const password = process.env.RUSTQL_TEST_PASSWORD ?? ''
const base = { host: '127.0.0.1', port, user: 'root', password }
const prefix = `it_${Date.now()}_`

describe.skipIf(!process.env.RUSTQL_TEST_PORT)('mysql2 adapter', () => {
  const opened: DbConn[] = []
  async function open() {
    const r = await connectMysql(base)
    opened.push(r.conn)
    return r
  }
  afterAll(async () => {
    for (const c of opened) await c.close()
  })

  it('connects and reports the starting database', async () => {
    const { database } = await open()
    expect(database).toBe('rqa-it')
  })

  it('returns rows as arrays in column order', async () => {
    const { conn } = await open()
    expect(await conn.query("SELECT 1 AS a, 'x' AS a")).toEqual({
      kind: 'rows',
      columns: ['a', 'a'],
      rows: [['1', 'x']], // RustQL types the literal BIGINT; bigNumberStrings makes it a string,
    })
  })

  it('round-trips bigint and dates as strings', async () => {
    const { conn } = await open()
    const t = `${prefix}dates`
    await conn.query(`CREATE TABLE ${t} (b BIGINT, d DATE, dt DATETIME)`)
    await conn.query(`INSERT INTO ${t} VALUES (9223372036854775807, '2026-12-29', '2026-12-29 10:11:12')`)
    expect(await conn.query(`SELECT b, d, dt FROM ${t}`)).toEqual({
      kind: 'rows',
      columns: ['b', 'd', 'dt'],
      rows: [['9223372036854775807', '2026-12-29', '2026-12-29 10:11:12']],
    })
  })

  it('reports ok results', async () => {
    const { conn } = await open()
    const t = `${prefix}auto`
    await conn.query(`CREATE TABLE ${t} (id INT PRIMARY KEY AUTO_INCREMENT, v INT)`)
    expect(await conn.query(`INSERT INTO ${t} (v) VALUES (5)`)).toEqual({
      kind: 'ok',
      affectedRows: 1,
      insertId: 1,
    })
  })

  it('maps SQL errors', async () => {
    const { conn } = await open()
    const err = await conn.query('SELECT * FROM nope').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SqlError)
    expect((err as SqlError).code).toBe(1146)
    expect((err as SqlError).sqlState).toBe('42S02')
  })

  it('tracks the transaction flag after result sets', async () => {
    const { conn } = await open()
    expect(conn.inTransaction()).toBe(false)
    await conn.query('BEGIN')
    await conn.query('SELECT 1')
    expect(conn.inTransaction()).toBe(true)
    await conn.query('COMMIT')
    expect(conn.inTransaction()).toBe(false)
  })

  it('wrong password', async () => {
    const err = await connectMysql({ ...base, password: 'definitely-wrong' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SqlError)
    expect((err as SqlError).code).toBe(1045)
  })

  it('unreachable server', async () => {
    const err = await connectMysql({ ...base, port: 1 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ConnectError)
    expect((err as ConnectError).message).toBe("Can't reach 127.0.0.1:1. Is the RustQL server running?")
  })
})
