import type { Cell } from '../../shared/api.ts'
import type { Column } from './schema.ts'
import { quoteString } from './quote.ts'

export type FieldValue = { null: true } | { null: false; text: string }

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

const INT = /^-?\d+$/
const DOUBLE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/

export function toLiteral(col: Pick<Column, 'name' | 'kind' | 'maxLength' | 'nullable'>, v: FieldValue): string {
  if (v.null) {
    if (!col.nullable) throw new ValidationError(`${col.name} cannot be NULL`)
    return 'NULL'
  }
  const text = v.text
  switch (col.kind) {
    case 'int': {
      const s = text.trim()
      if (!INT.test(s)) throw new ValidationError(`${col.name} must be a whole number`)
      return s
    }
    case 'double': {
      const s = text.trim()
      if (!DOUBLE.test(s)) throw new ValidationError(`${col.name} must be a number`)
      return s
    }
    case 'bool': {
      const s = text.trim()
      if (s !== '0' && s !== '1') throw new ValidationError(`${col.name} must be 0 or 1`)
      return s
    }
    case 'varchar':
      if (col.maxLength !== null && [...text].length > col.maxLength) {
        throw new ValidationError(`${col.name} is longer than ${col.maxLength} characters`)
      }
      return quoteString(text)
    case 'text':
      return quoteString(text)
    case 'date': {
      const s = text.trim()
      if (!DATE.test(s)) throw new ValidationError(`${col.name} must be a date`)
      return quoteString(s)
    }
    case 'datetime': {
      const m = DATETIME.exec(text.trim())
      if (!m) throw new ValidationError(`${col.name} must be a date and time`)
      return quoteString(`${m[1]} ${m[2]}${m[3] ?? ':00'}`)
    }
  }
}

export function cellToField(col: Column, c: Cell): FieldValue {
  if (c === null) return { null: true }
  if (col.kind === 'bool') {
    // tinyint(1) holds -128..127; only 0 and 1 are normalized, anything else stays as the server sent it
    const n = Number(c)
    return { null: false, text: n === 0 ? '0' : n === 1 ? '1' : String(c) }
  }
  const text = String(c)
  if (col.kind === 'datetime') return { null: false, text: text.replace(' ', 'T') }
  return { null: false, text }
}

/** Primary-key literals taken from a row's values as loaded. */
export function pkLiterals(columns: Column[], row: Cell[], pk: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of pk) {
    const i = columns.findIndex((c) => c.name === name)
    const col = columns[i]!
    // a bool key may hold any tinyint, so match it as a plain integer
    const keyCol = col.kind === 'bool' ? { ...col, kind: 'int' as const } : col
    out[name] = toLiteral(keyCol, cellToField(keyCol, row[i] ?? null))
  }
  return out
}
