import { describe, expect, it } from 'vitest'
import {
  addColumn, addPrimaryKey, changeColumn, columnSql, countAll, countByPk, createDatabase, createIndex, createTable, deleteRow, dropDatabase, dropIndex, dropTable, dropColumn, dropPrimaryKey, insertRow, renameColumn, renameDatabase, renameIndex, renameTable, setColumnDefault, selectPage, updateRow, selectDatabaseSql,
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

describe('ALTER TABLE builders', () => {
  it('addColumn with type, default and position', () => {
    expect(addColumn('t', def({ name: 'c', type: 'VARCHAR', length: 20, notNull: true, defaultText: "it's" }), { kind: 'after', column: 'b' }))
      .toBe("ALTER TABLE `t` ADD COLUMN `c` VARCHAR(20) NOT NULL DEFAULT 'it''s' AFTER `b`")
  })
  it('addColumn positions and primary key', () => {
    expect(addColumn('t', def({}), { kind: 'end' })).toBe('ALTER TABLE `t` ADD COLUMN `c` INT')
    expect(addColumn('t', def({}), { kind: 'first' })).toBe('ALTER TABLE `t` ADD COLUMN `c` INT FIRST')
    expect(addColumn('t', def({ notNull: true, autoIncrement: true, unique: true, primaryKey: true }), { kind: 'end' }))
      .toBe('ALTER TABLE `t` ADD COLUMN `c` INT NOT NULL AUTO_INCREMENT UNIQUE PRIMARY KEY')
    expect(() => addColumn('t', def({}), { kind: 'keep' })).toThrow()
  })
  it('columnSql leaves out PRIMARY KEY by default', () => {
    expect(columnSql(def({ primaryKey: true }))).toBe('`c` INT')
  })
  it('changeColumn', () => {
    expect(changeColumn('t', 'a', def({ name: 'c', defaultText: '5' }), { kind: 'keep' })).toBe('ALTER TABLE `t` CHANGE COLUMN `a` `c` INT DEFAULT 5')
    expect(changeColumn('t', 'a', def({}), { kind: 'end' })).toBe('ALTER TABLE `t` CHANGE COLUMN `a` `c` INT')
    expect(changeColumn('t', 'a', def({}), { kind: 'first' })).toBe('ALTER TABLE `t` CHANGE COLUMN `a` `c` INT FIRST')
    expect(changeColumn('t', 'a', def({}), { kind: 'after', column: 'z' })).toBe('ALTER TABLE `t` CHANGE COLUMN `a` `c` INT AFTER `z`')
  })
  it('rename builders reject an empty target name', () => {
    expect(() => renameColumn('t', 'a', ' ')).toThrow('Name the column')
    expect(() => renameIndex('t', 'a', '')).toThrow('Name the index')
    expect(() => renameTable('a', '  ')).toThrow('Name the table')
  })

  it('renameColumn, renameIndex, renameTable', () => {
    expect(renameColumn('t', 'a', 'b')).toBe('ALTER TABLE `t` RENAME COLUMN `a` TO `b`')
    expect(renameIndex('t', 'a', 'b')).toBe('ALTER TABLE `t` RENAME INDEX `a` TO `b`')
    expect(renameTable('a', 'b')).toBe('RENAME TABLE `a` TO `b`')
  })
  it('setColumnDefault sets or drops', () => {
    expect(setColumnDefault('t', def({ defaultText: '7' }))).toBe('ALTER TABLE `t` ALTER COLUMN `c` SET DEFAULT 7')
    expect(setColumnDefault('t', def({ type: 'VARCHAR', length: 9, defaultText: "it's\\" })))
      .toBe("ALTER TABLE `t` ALTER COLUMN `c` SET DEFAULT 'it''s\\\\'")
    expect(setColumnDefault('t', def({}))).toBe('ALTER TABLE `t` ALTER COLUMN `c` DROP DEFAULT')
  })
  it('dropColumn and primary key', () => {
    expect(dropColumn('t', 'c')).toBe('ALTER TABLE `t` DROP COLUMN `c`')
    expect(addPrimaryKey('t', ['a', 'b'])).toBe('ALTER TABLE `t` ADD PRIMARY KEY (`a`, `b`)')
    expect(dropPrimaryKey('t')).toBe('ALTER TABLE `t` DROP PRIMARY KEY')
  })
  it('quotes backticks and spaces', () => {
    expect(dropColumn('we`ird', 'a b')).toBe('ALTER TABLE `we``ird` DROP COLUMN `a b`')
    expect(renameTable('we`ird', 'a b')).toBe('RENAME TABLE `we``ird` TO `a b`')
  })
  it('validates', () => {
    expect(() => addColumn('t', def({ name: ' ' }), { kind: 'end' })).toThrow('Name the column')
    expect(() => changeColumn('t', 'a', def({ type: 'VARCHAR' }), { kind: 'end' })).toThrow('c needs a length')
  })
})
