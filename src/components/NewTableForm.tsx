import { useMemo, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { createTable } from '../sql/build.ts'
import type { ColumnDef, SqlType } from '../sql/build.ts'
import { ValidationError } from '../sql/values.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { Button, Message, SqlPreview, cardClass, checkLabelClass, inputClass, labelClass } from './ui.tsx'

const TYPES: SqlType[] = ['INT', 'BIGINT', 'TINYINT', 'BOOLEAN', 'DOUBLE', 'VARCHAR', 'TEXT', 'DATE', 'DATETIME']

// A form row: the ColumnDef fields, with length kept as typed text and a stable id for React keys.
interface Row extends Omit<ColumnDef, 'length'> {
  id: number
  length: string
}

const blankRow = (id: number): Row => ({
  id, name: '', type: 'INT', length: '', notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false,
})

function toDef({ id: _id, length, ...rest }: Row): ColumnDef {
  return { ...rest, length: rest.type === 'VARCHAR' && length.trim() !== '' ? Number(length) : null }
}

export function NewTableForm(p: { onCreated(table: string): void }) {
  const { run } = useSession()
  const nextId = useRef(1)
  const [table, setTable] = useState('')
  const [rows, setRows] = useState<Row[]>([
    { ...blankRow(0), name: 'id', notNull: true, autoIncrement: true, primaryKey: true },
  ])
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  const built = useMemo(() => {
    try {
      return { sql: createTable(table, rows.map(toDef)), problem: null }
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e
      return { sql: null, problem: e.message }
    }
  }, [table, rows])

  const change = (id: number, patch: Partial<Row>) =>
    setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  async function create() {
    const sql = built.sql
    if (sql === null || busy.current) return
    busy.current = true
    try {
      const res = await run(sql)
      const err = failureText(res)
      if (err) {
        setError(err)
        return
      }
      setError(null)
      p.onCreated(table)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    } finally {
      busy.current = false
    }
  }

  return (
    <form
      className="flex flex-col items-start gap-4 *:max-w-full"
      onSubmit={(e) => {
        e.preventDefault()
        void create()
      }}
    >
      <label className={labelClass}>
        Table name
        <input className={inputClass} value={table} onChange={(e) => setTable(e.target.value)} />
      </label>

      {rows.map((r) => (
        <fieldset key={r.id} className={`${cardClass} grid w-full items-end gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
          <label className={labelClass}>
            Column name
            <input className={inputClass} value={r.name} onChange={(e) => change(r.id, { name: e.target.value })} />
          </label>
          <label className={labelClass}>
            Type
            <select className={inputClass} value={r.type} onChange={(e) => change(r.id, { type: e.target.value as SqlType })}>
              {TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          {r.type === 'VARCHAR' && (
            <label className={labelClass}>
              Length
              <input className={inputClass}
                type="number"
                min={1}
                value={r.length}
                onChange={(e) => change(r.id, { length: e.target.value })}
              />
            </label>
          )}
          <label className={labelClass}>
            Default
            <input className={inputClass} value={r.defaultText} onChange={(e) => change(r.id, { defaultText: e.target.value })} />
          </label>
          <label className={`${checkLabelClass} py-1.5`}>
            <input type="checkbox" checked={r.notNull} onChange={(e) => change(r.id, { notNull: e.target.checked })} />
            Not null
          </label>
          <label className={`${checkLabelClass} py-1.5`}>
            <input
              type="checkbox"
              checked={r.autoIncrement}
              onChange={(e) => change(r.id, { autoIncrement: e.target.checked })}
            />
            Auto increment
          </label>
          <label className={`${checkLabelClass} py-1.5`}>
            <input
              type="checkbox"
              checked={r.primaryKey}
              onChange={(e) => change(r.id, { primaryKey: e.target.checked })}
            />
            Primary key
          </label>
          <label className={`${checkLabelClass} py-1.5`}>
            <input type="checkbox" checked={r.unique} onChange={(e) => change(r.id, { unique: e.target.checked })} />
            Unique
          </label>
          <Button size="sm" variant="danger" className="justify-self-start" onClick={() => setRows((cur) => cur.filter((x) => x.id !== r.id))}>
            Remove column
          </Button>
        </fieldset>
      ))}

      <Button onClick={() => setRows((cur) => [...cur, blankRow(nextId.current++)])}>
        Add column
      </Button>

      {built.sql !== null ? (
        <SqlPreview aria-label="SQL preview">{built.sql}</SqlPreview>
      ) : (
        <Message tone="note" role="alert">{built.problem}</Message>
      )}
      {error && <Message tone="error" role="alert">{error}</Message>}
      <Button type="submit" variant="primary" disabled={built.sql === null}>Create</Button>
    </form>
  )
}
