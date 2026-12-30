import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { createIndex, dropIndex, dropTable } from '../sql/build.ts'
import { quoteIdent } from '../sql/quote.ts'
import { parseDescribe, parseIndexes } from '../sql/schema.ts'
import type { Column, IndexInfo } from '../sql/schema.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'

type Pending =
  | { kind: 'add'; sql: string }
  | { kind: 'drop-index'; sql: string }
  | { kind: 'drop-table'; sql: string }

const TX_WARNING = 'This commits the open transaction first.'

export function StructureTab(p: { table: string; onDropped(): void }) {
  const { run, schemaVersion, inTransaction } = useSession()
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [indexes, setIndexes] = useState<IndexInfo[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [unique, setUnique] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const busy = useRef(false)
  // Set while a DROP TABLE for this table is in flight or done: the schemaVersion bump it causes must not reload a vanished table.
  const dropping = useRef(false)

  useEffect(() => {
    if (dropping.current) return
    let cancelled = false
    ;(async () => {
      const described = await run(`DESCRIBE ${quoteIdent(p.table)}`)
      const idx = await run(`SHOW INDEX FROM ${quoteIdent(p.table)}`)
      if (cancelled) return
      const d = described.results[0]
      const i = idx.results[0]
      if (d?.kind !== 'rows' || i?.kind !== 'rows') {
        setMessage(failureText(described) ?? failureText(idx))
        return
      }
      setMessage(null)
      setColumns(parseDescribe(d))
      setIndexes(parseIndexes(i))
    })().catch((e: unknown) => {
      if (!(e instanceof ApiError)) throw e
    })
    return () => {
      cancelled = true
    }
  }, [run, p.table, schemaVersion])

  if (!columns) return <p className="muted">{message ?? 'Loading...'}</p>

  const ask = (next: Pending) => {
    setDialogError(null)
    setPending(next)
  }

  async function confirm() {
    if (!pending || busy.current) return
    busy.current = true
    dropping.current = pending.kind === "drop-table"
    try {
      const res = await run(pending.sql)
      const err = failureText(res)
      if (err) {
        dropping.current = false
        setDialogError(err)
        return
      }
      const kind = pending.kind
      setPending(null)
      if (kind === 'add') {
        setName('')
        setPicked([])
        setUnique(false)
      }
      if (kind === 'drop-table') p.onDropped()
    } catch (e) {
      dropping.current = false
      setPending(null)
      if (!(e instanceof ApiError)) throw e
    } finally {
      busy.current = false
    }
  }

  const available = columns.filter((c) => !picked.includes(c.name))
  const canAdd = name.trim() !== '' && picked.length > 0

  return (
    <div className="structure">
      {message && <p className="error" role="alert">{message}</p>}
      <h3>Columns</h3>
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              {['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td>{c.type}</td>
                <td>{c.nullable ? 'YES' : 'NO'}</td>
                <td>{c.key}</td>
                <td>{c.default === null ? <span className="null">NULL</span> : String(c.default)}</td>
                <td>{c.autoIncrement ? 'auto_increment' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Indexes</h3>
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              <th>Name</th>
              <th>Columns</th>
              <th>Uniqueness</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {indexes.map((ix) => (
              <tr key={ix.name}>
                <td>{ix.name}</td>
                <td>{ix.columns.join(', ')}</td>
                <td>{ix.unique ? 'unique' : 'non-unique'}</td>
                <td className="row-actions">
                  {ix.name !== 'PRIMARY' && (
                    <button type="button" onClick={() => ask({ kind: 'drop-index', sql: dropIndex(p.table, ix.name) })}>
                      Drop
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        className="index-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (canAdd) ask({ kind: 'add', sql: createIndex(p.table, name.trim(), picked, unique) })
        }}
      >
        <label>
          Index name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Column
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) setPicked([...picked, e.target.value])
            }}
          >
            <option value="">pick a column</option>
            {available.map((c) => (
              <option key={c.name} value={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <span className="chips">
          {picked.map((c) => (
            <span key={c} className="chip">
              {c}
              <button type="button" aria-label={`Remove ${c}`} onClick={() => setPicked(picked.filter((x) => x !== c))}>
                ×
              </button>
            </span>
          ))}
        </span>
        <label>
          <input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} />
          Unique
        </label>
        <button type="submit" disabled={!canAdd}>Add index</button>
      </form>

      <div className="danger-zone">
        <button type="button" onClick={() => ask({ kind: 'drop-table', sql: dropTable(p.table) })}>Drop table</button>
      </div>

      {pending && (
        <ConfirmDialog
          title={pending.kind === 'add' ? 'Add index' : pending.kind === 'drop-index' ? 'Drop index' : 'Drop table'}
          sql={pending.sql}
          warning={inTransaction ? TX_WARNING : undefined}
          error={dialogError}
          tone={pending.kind === 'add' ? 'primary' : 'danger'}
          confirmLabel={pending.kind === 'add' ? 'Create' : 'Drop'}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  )
}
