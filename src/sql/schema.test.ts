import { describe, expect, it } from 'vitest'
import type { RowsResult } from '../../shared/api.ts'
import { type Column, columnToDef, parseDescribe, parseIndexes, parseSqlType, primaryKey } from './schema.ts'

const describeOf = (rows: RowsResult['rows']): RowsResult => ({
  sql: 'DESCRIBE t',
  kind: 'rows',
  columns: ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'],
  rows,
})

describe('parseDescribe', () => {
  const kinds: Array<[string, string, number | null]> = [
    ['int', 'int', null],
    ['bigint', 'int', null],
    ['tinyint', 'int', null],
    ['tinyint(1)', 'bool', null],
    ['double', 'double', null],
    ['varchar(20)', 'varchar', 20],
    ['text', 'text', null],
    ['date', 'date', null],
    ['datetime', 'datetime', null],
    ['blob', 'text', null],
  ]
  it.each(kinds)('maps %s to %s', (type, kind, maxLength) => {
    const [c] = parseDescribe(describeOf([['c', type, 'YES', '', null, '']]))
    expect(c).toMatchObject({ name: 'c', type, kind, maxLength })
  })

  it('reads flags by column name', () => {
    const r: RowsResult = {
      sql: '',
      kind: 'rows',
      columns: ['Extra', 'Key', 'Default', 'Null', 'Type', 'Field'],
      rows: [['auto_increment', 'PRI', '7', 'NO', 'int', 'id']],
    }
    expect(parseDescribe(r)).toEqual([
      { name: 'id', type: 'int', kind: 'int', maxLength: null, nullable: false, key: 'PRI', default: '7', autoIncrement: true },
    ])
  })
})

describe('parseIndexes', () => {
  const idx = (rows: RowsResult['rows']): RowsResult => ({
    sql: '',
    kind: 'rows',
    columns: ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name'],
    rows,
  })
  it('groups by key name and orders by Seq_in_index', () => {
    const r = parseIndexes(
      idx([
        ['t', '0', 'PRIMARY', '1', 'id'],
        ['t', '1', 'ab', '2', 'b'],
        ['t', '1', 'ab', '1', 'a'],
      ]),
    )
    expect(r).toEqual([
      { name: 'PRIMARY', unique: true, columns: ['id'] },
      { name: 'ab', unique: false, columns: ['a', 'b'] },
    ])
  })
  it('primaryKey', () => {
    expect(primaryKey([{ name: 'PRIMARY', unique: true, columns: ['id'] }])).toEqual(['id'])
    expect(primaryKey([{ name: 'x', unique: false, columns: ['a'] }])).toEqual([])
  })
})

describe('parseSqlType', () => {
  const cases: Array<[string, { type: string; length: number | null } | null]> = [
    ['varchar(50)', { type: 'VARCHAR', length: 50 }],
    ['VARCHAR(50)', { type: 'VARCHAR', length: 50 }],
    ['int', { type: 'INT', length: null }],
    ['INT', { type: 'INT', length: null }],
    ['bigint', { type: 'BIGINT', length: null }],
    ['tinyint', { type: 'TINYINT', length: null }],
    ['tinyint(1)', { type: 'BOOLEAN', length: null }],
    ['TINYINT(1)', { type: 'BOOLEAN', length: null }],
    ['double', { type: 'DOUBLE', length: null }],
    ['text', { type: 'TEXT', length: null }],
    ['date', { type: 'DATE', length: null }],
    ['datetime', { type: 'DATETIME', length: null }],
    ['DATETIME', { type: 'DATETIME', length: null }],
    ['decimal(5,2)', null],
    ['blob', null],
  ]
  it.each(cases)('parses %s', (type, expected) => {
    expect(parseSqlType(type)).toEqual(expected)
  })
})

describe('parseSqlType inherited names', () => {
  it.each(['constructor', 'toString', '__proto__'])('returns null for %s', (t) => {
    expect(parseSqlType(t)).toBeNull()
  })
})

describe('columnToDef', () => {
  const col = (over: Partial<Column>): Column => ({
    name: 'c', type: 'int', kind: 'int', maxLength: null, nullable: true, key: '', default: null, autoIncrement: false, ...over,
  })
  it('reads an auto-increment NOT NULL column', () => {
    expect(columnToDef(col({ name: 'id', nullable: false, autoIncrement: true }))).toEqual({
      name: 'id', type: 'INT', length: null, notNull: true, defaultText: '', autoIncrement: true, primaryKey: false, unique: false,
    })
  })
  it('reads a nullable column with a default', () => {
    expect(columnToDef(col({ name: 'n', type: 'varchar(20)', kind: 'varchar', maxLength: 20, default: 'x' }))).toEqual({
      name: 'n', type: 'VARCHAR', length: 20, notNull: false, defaultText: 'x', autoIncrement: false, primaryKey: false, unique: false,
    })
  })
  it('returns null for an unknown type', () => {
    expect(columnToDef(col({ type: 'decimal(5,2)' }))).toBeNull()
  })
  it("returns null for an empty-string default, which is not 'no default'", () => {
    expect(columnToDef(col({ type: 'varchar(20)', kind: 'varchar', maxLength: 20, default: '' }))).toBeNull()
    expect(columnToDef(col({ type: 'varchar(20)', kind: 'varchar', maxLength: 20, default: null }))?.defaultText).toBe('')
  })
})
