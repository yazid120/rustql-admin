import { describe, expect, it } from 'vitest'
import type { ColumnDef } from './build.ts'
import { toLiteral } from './values.ts'
import { columnChange } from './alter.ts'
import { columnToDef, parseDescribe } from './schema.ts'

const def = (over: Partial<ColumnDef> = {}): ColumnDef => ({
  name: 'c', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false, ...over,
})
const order = ['a', 'c', 'z']
const keep = { kind: 'keep' } as const

describe('columnChange', () => {
  it('returns null when nothing changes', () => {
    expect(columnChange('t', def(), def(), keep, order)).toBeNull()
  })
  it('ignores primaryKey and unique', () => {
    expect(columnChange('t', def(), def({ primaryKey: true, unique: true }), keep, order)).toBeNull()
  })
  it('renames when only the name differs', () => {
    expect(columnChange('t', def(), def({ name: 'd' }), keep, order)).toBe('ALTER TABLE `t` RENAME COLUMN `c` TO `d`')
  })
  it('sets a default when only it differs', () => {
    expect(columnChange('t', def(), def({ defaultText: '5' }), keep, order)).toBe('ALTER TABLE `t` ALTER COLUMN `c` SET DEFAULT 5')
  })
  it('drops a default when it is cleared', () => {
    expect(columnChange('t', def({ defaultText: '5' }), def(), keep, order)).toBe('ALTER TABLE `t` ALTER COLUMN `c` DROP DEFAULT')
  })
  it('changes the type', () => {
    expect(columnChange('t', def(), def({ type: 'BIGINT' }), keep, order)).toBe('ALTER TABLE `t` CHANGE COLUMN `c` `c` BIGINT')
  })
  it('changes NOT NULL', () => {
    expect(columnChange('t', def(), def({ notNull: true }), keep, order)).toBe('ALTER TABLE `t` CHANGE COLUMN `c` `c` INT NOT NULL')
  })
  it('moves only, to first', () => {
    expect(columnChange('t', def(), def(), { kind: 'first' }, order)).toBe('ALTER TABLE `t` CHANGE COLUMN `c` `c` INT FIRST')
  })
  it('moves only, after a column', () => {
    expect(columnChange('t', def(), def(), { kind: 'after', column: 'z' }, order)).toBe('ALTER TABLE `t` CHANGE COLUMN `c` `c` INT AFTER `z`')
  })
  it('treats a move to the same place as keep', () => {
    expect(columnChange('t', def(), def(), { kind: 'after', column: 'a' }, order)).toBeNull()
    expect(columnChange('t', def({ name: 'a' }), def({ name: 'a' }), { kind: 'first' }, order)).toBeNull()
  })
  it('a same-place move does not block a rename', () => {
    expect(columnChange('t', def(), def({ name: 'd' }), { kind: 'after', column: 'a' }, order)).toBe('ALTER TABLE `t` RENAME COLUMN `c` TO `d`')
  })
  it('uses CHANGE for name plus type', () => {
    expect(columnChange('t', def(), def({ name: 'd', type: 'BIGINT' }), keep, order)).toBe('ALTER TABLE `t` CHANGE COLUMN `c` `d` BIGINT')
  })
})

const row = (type: string, def: string | null = null) =>
  parseDescribe({
    sql: 'DESCRIBE t', kind: 'rows', columns: ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'],
    rows: [['c', type, 'YES', '', def, '']],
  })[0]

describe('round trip', () => {
  it('unchanged_boolean_and_varchar_are_no_change', () => {
    for (const type of ['tinyint(1)', 'varchar(255)']) {
      const d = columnToDef(row(type))!
      expect(columnChange('t', d, columnToDef(row(type))!, keep, ['c'])).toBeNull()
    }
  })
  it('default_with_quote_round_trips', () => {
    const before = columnToDef(row('varchar(20)', "it's\\"))!
    expect(columnChange('t', before, columnToDef(row('varchar(20)', "it's\\"))!, keep, ['c'])).toBeNull()
    const after = { ...before, defaultText: "it's\\x" }
    const lit = toLiteral(
      { name: 'c', kind: 'varchar', maxLength: 20, nullable: true },
      { null: false, text: "it's\\x" },
    )
    expect(columnChange('t', before, after, keep, ['c'])).toBe(`ALTER TABLE \`t\` ALTER COLUMN \`c\` SET DEFAULT ${lit}`)
  })
})
