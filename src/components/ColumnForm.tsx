import { useMemo, useState } from 'react'
import { TYPES, addColumn } from '../sql/build.ts'
import type { ColumnDef, SqlType } from '../sql/build.ts'
import { columnChange } from '../sql/alter.ts'
import type { Position } from '../sql/alter.ts'
import { ValidationError } from '../sql/values.ts'
import { Button, Message, cardClass, checkLabelClass, inputClass, labelClass } from './ui.tsx'

const PLACEHOLDER_TABLE = 't'

const BLANK: ColumnDef = {
  name: '', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false,
}

// The select's values: 'end', 'first', 'keep', or 'after:{column}'.
const toPosition = (v: string): Position =>
  v === 'first' ? { kind: 'first' } : v === 'keep' ? { kind: 'keep' } : v.startsWith('after:') ? { kind: 'after', column: v.slice(6) } : { kind: 'end' }

export function ColumnForm(p: {
  mode: 'add' | 'edit'
  columns: string[]
  initial?: ColumnDef
  onSubmit(def: ColumnDef, pos: Position): void
  onCancel(): void
}) {
  const edit = p.mode === 'edit'
  const start = p.initial ?? BLANK
  const [name, setName] = useState(start.name)
  const [type, setType] = useState<SqlType>(start.type)
  const [length, setLength] = useState(start.length === null ? '' : String(start.length))
  const [notNull, setNotNull] = useState(start.notNull)
  const [defaultText, setDefaultText] = useState(start.defaultText)
  const [autoIncrement, setAutoIncrement] = useState(start.autoIncrement)
  const [primaryKey, setPrimaryKey] = useState(false)
  const [unique, setUnique] = useState(false)
  const [position, setPosition] = useState(edit ? 'keep' : 'end')

  const def: ColumnDef = {
    name,
    type,
    length: type === 'VARCHAR' && length.trim() !== '' ? Number(length) : null,
    notNull,
    defaultText,
    autoIncrement,
    primaryKey: edit ? start.primaryKey : primaryKey,
    unique: edit ? start.unique : unique,
  }
  const pos = toPosition(position)

  // The SQL text is discarded: the builders are only asked whether this form is submittable.
  const check = useMemo(() => {
    try {
      if (edit) {
        const sql = columnChange(PLACEHOLDER_TABLE, start, def, pos, p.columns)
        return { ok: sql !== null, problem: null }
      }
      if (name === '') return { ok: false, problem: null }
      addColumn(PLACEHOLDER_TABLE, def, pos)
      return { ok: true, problem: null }
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e
      return { ok: false, problem: e.message }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, start, name, type, length, notNull, defaultText, autoIncrement, primaryKey, unique, position, p.columns])

  return (
    <form
      className={`${cardClass} grid w-full items-end gap-3 sm:grid-cols-2 lg:grid-cols-4`}
      onSubmit={(e) => {
        e.preventDefault()
        if (check.ok) p.onSubmit(def, pos)
      }}
    >
      <label className={labelClass}>
        Column name
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className={labelClass}>
        Type
        <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as SqlType)}>
          {TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </label>
      {type === 'VARCHAR' && (
        <label className={labelClass}>
          Length
          <input className={inputClass} type="number" min={1} value={length} onChange={(e) => setLength(e.target.value)} />
        </label>
      )}
      <label className={labelClass}>
        Default
        <input className={inputClass} value={defaultText} onChange={(e) => setDefaultText(e.target.value)} />
      </label>
      <label className={`${checkLabelClass} py-1.5`}>
        <input type="checkbox" checked={notNull} onChange={(e) => setNotNull(e.target.checked)} />
        Not null
      </label>
      <label className={`${checkLabelClass} py-1.5`}>
        <input type="checkbox" checked={autoIncrement} onChange={(e) => setAutoIncrement(e.target.checked)} />
        Auto increment
      </label>
      {!edit && (
        <>
          <label className={`${checkLabelClass} py-1.5`}>
            <input type="checkbox" checked={primaryKey} onChange={(e) => setPrimaryKey(e.target.checked)} />
            Primary key
          </label>
          <label className={`${checkLabelClass} py-1.5`}>
            <input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} />
            Unique
          </label>
        </>
      )}
      <div className="flex flex-col gap-1 sm:col-span-2">
        <label className={labelClass}>
          Position
          <select className={inputClass} value={position} onChange={(e) => setPosition(e.target.value)}>
            <option value={edit ? 'keep' : 'end'}>{edit ? 'Keep current position' : 'At the end'}</option>
            <option value="first">First</option>
            {p.columns
              .filter((c) => !(edit && c === start.name))
              .map((c) => (
                <option key={c} value={`after:${c}`}>After {c}</option>
              ))}
          </select>
        </label>
        <p className="text-xs text-muted">Adding at the end is instant. Anywhere else rewrites every row.</p>
      </div>
      {check.problem !== null && (
        <Message tone="note" role="alert" className="sm:col-span-2 lg:col-span-4">{check.problem}</Message>
      )}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" variant="primary" disabled={!check.ok}>{edit ? 'Save' : 'Add column'}</Button>
        <Button onClick={p.onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
