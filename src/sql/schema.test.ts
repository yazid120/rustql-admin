import { describe, expect, it } from 'vitest'
import type { RowsResult } from '../../shared/api.ts'
import { parseDescribe, parseIndexes, primaryKey } from './schema.ts'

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
