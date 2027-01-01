import type { InputKind } from './schema.ts'
import { quoteIdent } from './quote.ts'
import { toLiteral, ValidationError } from './values.ts'

export type Sort = { column: string; dir: 'ASC' | 'DESC' } | null

export function selectPage(table: string, sort: Sort, page: number, pageSize: number): string {
  const order = sort ? ` ORDER BY ${quoteIdent(sort.column)} ${sort.dir}` : ''
  return `SELECT * FROM ${quoteIdent(table)}${order} LIMIT ${pageSize} OFFSET ${page * pageSize}`
}

export function countAll(tables: string[]): string {
  return tables.map((t) => `SELECT COUNT(*) FROM ${quoteIdent(t)}`).join('; ')
}

function where(pk: Record<string, string>): string {
  return Object.entries(pk).map(([c, lit]) => `${quoteIdent(c)} = ${lit}`).join(' AND ')
}

export function insertRow(table: string, literals: Record<string, string>): string {
  const entries = Object.entries(literals)
  const cols = entries.map(([c]) => quoteIdent(c)).join(', ')
  const vals = entries.map(([, v]) => v).join(', ')
  return `INSERT INTO ${quoteIdent(table)} (${cols}) VALUES (${vals})`
}

export function updateRow(table: string, pk: Record<string, string>, set: Record<string, string>): string {
  const assigns = Object.entries(set).map(([c, lit]) => `${quoteIdent(c)} = ${lit}`).join(', ')
  return `UPDATE ${quoteIdent(table)} SET ${assigns} WHERE ${where(pk)}`
}

export function deleteRow(table: string, pk: Record<string, string>): string {
  return `DELETE FROM ${quoteIdent(table)} WHERE ${where(pk)}`
}

export function countByPk(table: string, pk: Record<string, string>): string {
  return `SELECT COUNT(*) FROM ${quoteIdent(table)} WHERE ${where(pk)}`
}

export function createIndex(table: string, name: string, columns: string[], unique: boolean): string {
  return `CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${quoteIdent(name)} ON ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')})`
}

export function dropIndex(table: string, name: string): string {
  return `DROP INDEX ${quoteIdent(name)} ON ${quoteIdent(table)}`
}

export function dropTable(table: string): string {
  return `DROP TABLE ${quoteIdent(table)}`
}

export type SqlType = 'INT' | 'BIGINT' | 'TINYINT' | 'BOOLEAN' | 'DOUBLE' | 'VARCHAR' | 'TEXT' | 'DATE' | 'DATETIME'
export const TYPES: SqlType[] = ['INT', 'BIGINT', 'TINYINT', 'BOOLEAN', 'DOUBLE', 'VARCHAR', 'TEXT', 'DATE', 'DATETIME']
export interface ColumnDef {
  name: string
  type: SqlType
  length: number | null
  notNull: boolean
  defaultText: string
  autoIncrement: boolean
  primaryKey: boolean
  unique: boolean
}

const KIND: Record<SqlType, InputKind> = {
  INT: 'int', BIGINT: 'int', TINYINT: 'int', BOOLEAN: 'bool', DOUBLE: 'double',
  VARCHAR: 'varchar', TEXT: 'text', DATE: 'date', DATETIME: 'datetime',
}

function defaultLiteral(c: ColumnDef): string {
  return toLiteral(
    { name: c.name, kind: KIND[c.type], maxLength: c.type === 'VARCHAR' ? c.length : null, nullable: true },
    { null: false, text: c.defaultText },
  )
}

export function columnSql(c: ColumnDef, opts: { primaryKey?: boolean } = {}): string {
  if (c.name.trim() === '') throw new ValidationError('Name the column')
  let type: string = c.type
  if (c.type === 'VARCHAR') {
    if (c.length === null || !(c.length > 0)) throw new ValidationError(`${c.name} needs a length`)
    type = `VARCHAR(${c.length})`
  }
  let line = `${quoteIdent(c.name)} ${type}`
  if (c.notNull) line += ' NOT NULL'
  if (c.autoIncrement) line += ' AUTO_INCREMENT'
  if (c.defaultText !== '') line += ` DEFAULT ${defaultLiteral(c)}`
  if (c.unique) line += ' UNIQUE'
  if (opts.primaryKey) line += ' PRIMARY KEY'
  return line
}

export function createTable(name: string, cols: ColumnDef[]): string {
  if (name.trim() === '') throw new ValidationError('Name the table')
  if (cols.length === 0) throw new ValidationError('Add at least one column')
  const seen = new Set<string>()
  const lines = cols.map((c) => {
    if (seen.has(c.name)) throw new ValidationError(`Column ${c.name} appears twice`)
    seen.add(c.name)
    return columnSql(c)
  })
  const pks = cols.filter((c) => c.primaryKey).map((c) => quoteIdent(c.name))
  if (pks.length > 0) lines.push(`PRIMARY KEY (${pks.join(', ')})`)
  return `CREATE TABLE ${quoteIdent(name)} (\n  ${lines.join(',\n  ')}\n)`
}

export type Position = { kind: 'end' } | { kind: 'first' } | { kind: 'after'; column: string } | { kind: 'keep' }

function positionClause(pos: Position): string {
  if (pos.kind === 'first') return ' FIRST'
  if (pos.kind === 'after') return ` AFTER ${quoteIdent(pos.column)}`
  return ''
}

export function addColumn(table: string, def: ColumnDef, pos: Position): string {
  if (pos.kind === 'keep') throw new ValidationError('A new column has no current position')
  return `ALTER TABLE ${quoteIdent(table)} ADD COLUMN ${columnSql(def, { primaryKey: def.primaryKey })}${positionClause(pos)}`
}

export function changeColumn(table: string, old: string, def: ColumnDef, pos: Position): string {
  return `ALTER TABLE ${quoteIdent(table)} CHANGE COLUMN ${quoteIdent(old)} ${columnSql(def)}${positionClause(pos)}`
}

export function renameColumn(table: string, from: string, to: string): string {
  if (to.trim() === '') throw new ValidationError('Name the column')
  return `ALTER TABLE ${quoteIdent(table)} RENAME COLUMN ${quoteIdent(from)} TO ${quoteIdent(to)}`
}

export function setColumnDefault(table: string, def: ColumnDef): string {
  const head = `ALTER TABLE ${quoteIdent(table)} ALTER COLUMN ${quoteIdent(def.name)}`
  return def.defaultText === '' ? `${head} DROP DEFAULT` : `${head} SET DEFAULT ${defaultLiteral(def)}`
}

export function dropColumn(table: string, column: string): string {
  return `ALTER TABLE ${quoteIdent(table)} DROP COLUMN ${quoteIdent(column)}`
}

export function renameIndex(table: string, from: string, to: string): string {
  if (to.trim() === '') throw new ValidationError('Name the index')
  return `ALTER TABLE ${quoteIdent(table)} RENAME INDEX ${quoteIdent(from)} TO ${quoteIdent(to)}`
}

export function addPrimaryKey(table: string, columns: string[]): string {
  return `ALTER TABLE ${quoteIdent(table)} ADD PRIMARY KEY (${columns.map(quoteIdent).join(', ')})`
}

export function dropPrimaryKey(table: string): string {
  return `ALTER TABLE ${quoteIdent(table)} DROP PRIMARY KEY`
}

export function renameTable(from: string, to: string): string {
  if (to.trim() === '') throw new ValidationError('Name the table')
  return `RENAME TABLE ${quoteIdent(from)} TO ${quoteIdent(to)}`
}

export function createDatabase(name: string): string {
  return `CREATE DATABASE ${quoteIdent(name)}`
}

export function dropDatabase(name: string): string {
  return `DROP DATABASE ${quoteIdent(name)}`
}

export function renameDatabase(from: string, to: string): string {
  return `RENAME DATABASE ${quoteIdent(from)} TO ${quoteIdent(to)}`
}

export function selectDatabaseSql(name: string): string {
  return `USE ${quoteIdent(name)}`
}
