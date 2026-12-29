// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RowsResult } from '../shared/api.ts'
import { quoteIdent } from '../src/sql/quote.ts'
import { createIndex, createTable, deleteRow, dropIndex, dropTable, insertRow, selectPage, updateRow } from '../src/sql/build.ts'
import type { ColumnDef } from '../src/sql/build.ts'
import { parseDescribe, parseIndexes } from '../src/sql/schema.ts'
import { toLiteral } from '../src/sql/values.ts'
import { connectMysql } from './db.ts'
import type { DbConn } from './db.ts'

const prefix = `it_${Date.now()}_`
const def = (o: Partial<ColumnDef>): ColumnDef => ({
  name: 'c', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false, ...o,
})

describe.skipIf(!process.env.RUSTQL_TEST_PORT)('sql builders against RustQL', () => {
  let conn: DbConn
  beforeAll(async () => {
    const r = await connectMysql({
      host: '127.0.0.1',
      port: Number(process.env.RUSTQL_TEST_PORT),
      user: 'root',
      password: process.env.RUSTQL_TEST_PASSWORD ?? '',
    })
    conn = r.conn
  })
  afterAll(async () => {
    await conn?.close()
  })
  async function rows(sql: string): Promise<RowsResult> {
    const r = await conn.query(sql)
    if (r.kind !== 'rows') throw new Error('expected rows')
    return { sql, ...r }
  }

  it('awkward values round-trip', async () => {
    const table = `${prefix}vals`
    await conn.query(createTable(table, [
      def({ name: 'id', notNull: true, autoIncrement: true, primaryKey: true }),
      def({ name: 'v', type: 'TEXT' }),
    ]))
    const col = { name: 'v', kind: 'text' as const, maxLength: null, nullable: true }
    const first = "a\r\nb\tc\0d\\e'f\"g`h😀"
    await conn.query(insertRow(table, { v: toLiteral(col, { null: false, text: first }) }))
    expect((await rows(`SELECT v FROM ${quoteIdent(table)}`)).rows).toEqual([[first]])
    const second = "x\\'y\r"
    await conn.query(updateRow(table, { id: '1' }, { v: toLiteral(col, { null: false, text: second }) }))
    expect((await rows(`SELECT v FROM ${quoteIdent(table)}`)).rows).toEqual([[second]])
    await conn.query(dropTable(table))
  })

  it('awkward identifiers', async () => {
    const table = `${prefix}order item`
    await conn.query(createTable(table, [
      def({ name: 'se`lect', notNull: true, primaryKey: true }),
      def({ name: 'from', type: 'VARCHAR', length: 10 }),
    ]))
    const fromCol = { name: 'from', kind: 'varchar' as const, maxLength: 10, nullable: true }
    await conn.query(insertRow(table, { 'se`lect': '1', from: toLiteral(fromCol, { null: false, text: 'x' }) }))
    expect((await rows(selectPage(table, { column: 'from', dir: 'ASC' }, 0, 50))).rows).toEqual([[1, 'x']])
    await conn.query(createIndex(table, 'idx`from', ['from'], false))
    const idx = parseIndexes(await rows(`SHOW INDEX FROM ${quoteIdent(table)}`))
    expect(idx).toContainEqual({ name: 'idx`from', unique: false, columns: ['from'] })
    await conn.query(dropIndex(table, 'idx`from'))
    expect(parseIndexes(await rows(`SHOW INDEX FROM ${quoteIdent(table)}`)).map((i) => i.name)).not.toContain('idx`from')
    const del = await conn.query(deleteRow(table, { 'se`lect': '1' }))
    expect(del).toMatchObject({ kind: 'ok', affectedRows: 1 })
    await conn.query(dropTable(table))
    expect((await rows('SHOW TABLES')).rows.flat()).not.toContain(table)
  })

  it('parseDescribe on a real table', async () => {
    const table = `${prefix}desc`
    await conn.query(createTable(table, [
      def({ name: 'id', notNull: true, autoIncrement: true, primaryKey: true }),
      def({ name: 'big', type: 'BIGINT' }),
      def({ name: 'flag', type: 'BOOLEAN' }),
      def({ name: 'price', type: 'DOUBLE' }),
      def({ name: 'name', type: 'VARCHAR', length: 20, unique: true }),
      def({ name: 'body', type: 'TEXT' }),
      def({ name: 'born', type: 'DATE' }),
      def({ name: 'at', type: 'DATETIME', defaultText: '2026-12-29T10:11' }),
    ]))
    const cols = parseDescribe(await rows(`DESCRIBE ${quoteIdent(table)}`))
    const by = Object.fromEntries(cols.map((c) => [c.name, c]))
    expect(by.id).toMatchObject({ kind: 'int', autoIncrement: true, nullable: false, key: 'PRI' })
    expect(by.big).toMatchObject({ kind: 'int', autoIncrement: false })
    expect(by.flag.kind).toBe('bool')
    expect(by.price.kind).toBe('double')
    expect(by.name).toMatchObject({ kind: 'varchar', maxLength: 20 })
    expect(by.body.kind).toBe('text')
    expect(by.born.kind).toBe('date')
    expect(by.at.kind).toBe('datetime')
    await conn.query(dropTable(table))
  })
})
