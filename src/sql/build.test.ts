import { describe, expect, it } from 'vitest'
import {
  countAll, countByPk, createDatabase, createIndex, createTable, deleteRow, dropDatabase, dropIndex, dropTable, insertRow, renameDatabase, selectPage, updateRow, selectDatabaseSql,
} from './build.ts'
import type { ColumnDef } from './build.ts'

const def = (o: Partial<ColumnDef>): ColumnDef => ({
  name: 'c', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false, ...o,
})

describe('builders', () => {
  it('emit the exact SQL', () => {
    expect(selectPage('users', null, 0, 50)).toBe('SELECT * FROM `users` LIMIT 50 OFFSET 0')
    expect(selectPage('users', { column: 'name', dir: 'DESC' }, 2, 50)).toBe('SELECT * FROM `users` ORDER BY `name` DESC LIMIT 50 OFFSET 100')
    expect(countAll(['a', 'b'])).toBe('SELECT COUNT(*) FROM `a`; SELECT COUNT(*) FROM `b`')
    expect(countAll([])).toBe('')
    expect(insertRow('t', { name: "'x'", age: '3' })).toBe("INSERT INTO `t` (`name`, `age`) VALUES ('x', 3)")
    expect(updateRow('t', { id: '4', k: "'a'" }, { name: "'zed'" })).toBe("UPDATE `t` SET `name` = 'zed' WHERE `id` = 4 AND `k` = 'a'")
    expect(deleteRow('order item', { 'se`lect': '1' })).toBe('DELETE FROM `order item` WHERE `se``lect` = 1')
    expect(countByPk('t', { id: '4' })).toBe('SELECT COUNT(*) FROM `t` WHERE `id` = 4')
    expect(createIndex('t', 'idx_ab', ['a', 'b'], true)).toBe('CREATE UNIQUE INDEX `idx_ab` ON `t` (`a`, `b`)')
    expect(createIndex('t', 'i', ['a'], false)).toBe('CREATE INDEX `i` ON `t` (`a`)')
    expect(dropIndex('t', 'idx_ab')).toBe('DROP INDEX `idx_ab` ON `t`')
    expect(dropTable('t')).toBe('DROP TABLE `t`')
  })
})

describe('createTable', () => {
  it('builds the plan example', () => {
    expect(createTable('users', [
      def({ name: 'id', notNull: true, autoIncrement: true, primaryKey: true }),
      def({ name: 'email', type: 'VARCHAR', length: 80, unique: true }),
      def({ name: 'age', defaultText: '18' }),
    ])).toBe('CREATE TABLE `users` (\n  `id` INT NOT NULL AUTO_INCREMENT,\n  `email` VARCHAR(80) UNIQUE,\n  `age` INT DEFAULT 18,\n  PRIMARY KEY (`id`)\n)')
  })
  it('composite primary key', () => {
    expect(createTable('t', [def({ name: 'a', primaryKey: true }), def({ name: 'b', primaryKey: true })]))
      .toContain('PRIMARY KEY (`a`, `b`)')
  })
  it('text default goes through toLiteral', () => {
    expect(createTable('t', [def({ name: 'v', type: 'VARCHAR', length: 9, defaultText: "it's" })])).toContain("DEFAULT 'it''s'")
  })
  it('validates', () => {
    expect(() => createTable('t', [def({ name: 'email', type: 'VARCHAR' })])).toThrow('email needs a length')
    expect(() => createTable('t', [])).toThrow('Add at least one column')
    expect(() => createTable('', [def({})])).toThrow('Name the table')
    expect(() => createTable('t', [def({ name: 'a' }), def({ name: 'a' })])).toThrow('Column a appears twice')
  })
})

describe('database builders', () => {
  it('emit the exact SQL', () => {
    expect(createDatabase('shop')).toBe('CREATE DATABASE `shop`')
    expect(dropDatabase('shop')).toBe('DROP DATABASE `shop`')
    expect(renameDatabase('a', 'b')).toBe('RENAME DATABASE `a` TO `b`')
    expect(selectDatabaseSql('Shop')).toBe('USE `Shop`')
    expect(selectDatabaseSql('we`ird')).toBe('USE `we``ird`')
  })
})
