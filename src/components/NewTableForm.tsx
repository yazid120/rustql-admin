import { useMemo, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { createTable } from '../sql/build.ts'
import type { ColumnDef, SqlType } from '../sql/build.ts'
import { ValidationError } from '../sql/values.ts'
import { useSession } from '../session.tsx'
import { failureText } from './BrowseTab.tsx'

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
      className="new-table"
      onSubmit={(e) => {
        e.preventDefault()
        void create()
      }}
    >
      <label>
        Table name
        <input value={table} onChange={(e) => setTable(e.target.value)} />
      </label>

      {rows.map((r) => (
        <fieldset key={r.id} className="column-row">
          <label>
            Column name
            <input value={r.name} onChange={(e) => change(r.id, { name: e.target.value })} />
          </label>
          <label>
            Type
            <select value={r.type} onChange={(e) => change(r.id, { type: e.target.value as SqlType })}>
              {TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          {r.type === 'VARCHAR' && (
            <label>
              Length
              <input
                type="number"
                min={1}
                value={r.length}
                onChange={(e) => change(r.id, { length: e.target.value })}
              />
            </label>
          )}
          <label>
            Default
            <input value={r.defaultText} onChange={(e) => change(r.id, { defaultText: e.target.value })} />
          </label>
          <label>
            <input type="checkbox" checked={r.notNull} onChange={(e) => change(r.id, { notNull: e.target.checked })} />
            Not null
          </label>
          <label>
            <input
              type="checkbox"
              checked={r.autoIncrement}
              onChange={(e) => change(r.id, { autoIncrement: e.target.checked })}
            />
            Auto increment
          </label>
          <label>
            <input
              type="checkbox"
              checked={r.primaryKey}
              onChange={(e) => change(r.id, { primaryKey: e.target.checked })}
            />
            Primary key
          </label>
          <label>
            <input type="checkbox" checked={r.unique} onChange={(e) => change(r.id, { unique: e.target.checked })} />
            Unique
          </label>
          <button type="button" onClick={() => setRows((cur) => cur.filter((x) => x.id !== r.id))}>
            Remove column
          </button>
        </fieldset>
      ))}

      <button type="button" onClick={() => setRows((cur) => [...cur, blankRow(nextId.current++)])}>
        Add column
      </button>

      {built.sql !== null ? (
        <pre className="sql-preview" aria-label="SQL preview">{built.sql}</pre>
      ) : (
        <p className="muted" role="alert">{built.problem}</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={built.sql === null}>Create</button>
    </form>
  )
}
