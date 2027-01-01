import type { Cell, RowsResult } from '../../shared/api.ts'
import type { ColumnDef, SqlType } from './build.ts'

export type InputKind = 'int' | 'double' | 'bool' | 'varchar' | 'text' | 'date' | 'datetime'
export interface Column {
  name: string
  type: string
  kind: InputKind
  maxLength: number | null
  nullable: boolean
  key: string
  default: Cell
  autoIncrement: boolean
}
export interface IndexInfo {
  name: string
  unique: boolean
  columns: string[]
}

function indexOfColumn(r: RowsResult, name: string): number {
  const i = r.columns.indexOf(name)
  if (i < 0) throw new Error(`Missing column ${name} in result`)
  return i
}

function kindOf(type: string): { kind: InputKind; maxLength: number | null } {
  const t = type.trim().toLowerCase()
  const varchar = /^varchar\((\d+)\)$/.exec(t)
  if (varchar) return { kind: 'varchar', maxLength: Number(varchar[1]) }
  if (t === 'tinyint(1)') return { kind: 'bool', maxLength: null }
  if (t === 'int' || t === 'bigint' || t === 'tinyint') return { kind: 'int', maxLength: null }
  if (t === 'double') return { kind: 'double', maxLength: null }
  if (t === 'date') return { kind: 'date', maxLength: null }
  if (t === 'datetime') return { kind: 'datetime', maxLength: null }
  return { kind: 'text', maxLength: null }
}

export function parseDescribe(r: RowsResult): Column[] {
  const f = indexOfColumn(r, 'Field')
  const ty = indexOfColumn(r, 'Type')
  const nu = indexOfColumn(r, 'Null')
  const k = indexOfColumn(r, 'Key')
  const d = indexOfColumn(r, 'Default')
  const ex = indexOfColumn(r, 'Extra')
  return r.rows.map((row) => {
    const type = String(row[ty])
    return {
      name: String(row[f]),
      type,
      ...kindOf(type),
      nullable: row[nu] !== 'NO',
      key: String(row[k] ?? ''),
      default: row[d] ?? null,
      autoIncrement: String(row[ex] ?? '').toLowerCase().includes('auto_increment'),
    }
  })
}

export function parseIndexes(r: RowsResult): IndexInfo[] {
  const nu = indexOfColumn(r, 'Non_unique')
  const name = indexOfColumn(r, 'Key_name')
  const seq = indexOfColumn(r, 'Seq_in_index')
  const col = indexOfColumn(r, 'Column_name')
  const groups = new Map<string, { unique: boolean; cols: Array<[number, string]> }>()
  for (const row of r.rows) {
    const key = String(row[name])
    let g = groups.get(key)
    if (!g) {
      g = { unique: Number(row[nu]) === 0, cols: [] }
      groups.set(key, g)
    }
    g.cols.push([Number(row[seq]), String(row[col])])
  }
  return [...groups].map(([n, g]) => ({
    name: n,
    unique: g.unique,
    columns: g.cols.sort((a, b) => a[0] - b[0]).map((c) => c[1]),
  }))
}

export function primaryKey(indexes: IndexInfo[]): string[] {
  return indexes.find((i) => i.name === 'PRIMARY')?.columns ?? []
}

const SIMPLE_TYPES: Record<string, SqlType> = {
  int: 'INT', bigint: 'BIGINT', tinyint: 'TINYINT', 'tinyint(1)': 'BOOLEAN', double: 'DOUBLE',
  text: 'TEXT', date: 'DATE', datetime: 'DATETIME',
}

export function parseSqlType(type: string): { type: SqlType; length: number | null } | null {
  const t = type.trim().toLowerCase()
  const varchar = /^varchar\((\d+)\)$/.exec(t)
  if (varchar) return { type: 'VARCHAR', length: Number(varchar[1]) }
  return Object.hasOwn(SIMPLE_TYPES, t) ? { type: SIMPLE_TYPES[t]!, length: null } : null
}

export function columnToDef(c: Column): ColumnDef | null {
  const parsed = parseSqlType(c.type)
  if (!parsed) return null
  // DESCRIBE reports DEFAULT '' as the text '', which defaultText '' (no default) cannot express.
  if (c.default === '') return null
  return {
    name: c.name,
    ...parsed,
    notNull: !c.nullable,
    defaultText: c.default === null ? '' : String(c.default),
    autoIncrement: c.autoIncrement,
    primaryKey: false,
    unique: false,
  }
}
