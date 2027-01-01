import { changeColumn, renameColumn, setColumnDefault, type ColumnDef, type Position } from './build.ts'

export type { Position }

type Shape = Omit<ColumnDef, 'primaryKey' | 'unique'>

function differs(a: ColumnDef, b: ColumnDef, except: keyof Shape | null): boolean {
  const keys: Array<keyof Shape> = ['name', 'type', 'length', 'notNull', 'defaultText', 'autoIncrement']
  return keys.some((k) => k !== except && a[k] !== b[k])
}

function isSamePlace(pos: Position, name: string, order: string[]): boolean {
  const i = order.indexOf(name)
  if (i < 0) return false
  if (pos.kind === 'first') return i === 0
  if (pos.kind === 'after') return i > 0 && order[i - 1] === pos.column
  return false
}

export function columnChange(table: string, before: ColumnDef, after: ColumnDef, pos: Position, order: string[]): string | null {
  const moves = pos.kind === 'first' || pos.kind === 'after'
  const move = moves && !isSamePlace(pos, before.name, order)
  const effective: Position = move ? pos : { kind: 'keep' }
  if (effective.kind === 'keep') {
    const nameChanged = before.name !== after.name
    const defaultChanged = before.defaultText !== after.defaultText
    if (!nameChanged && !defaultChanged && !differs(before, after, null)) return null
    if (nameChanged && !differs(before, after, 'name')) return renameColumn(table, before.name, after.name)
    if (defaultChanged && !differs(before, after, 'defaultText')) return setColumnDefault(table, after)
  }
  return changeColumn(table, before.name, after, effective)
}
