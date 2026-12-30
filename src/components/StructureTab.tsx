import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { createIndex, dropIndex, dropTable } from '../sql/build.ts'
import { quoteIdent } from '../sql/quote.ts'
import { parseDescribe, parseIndexes } from '../sql/schema.ts'
import type { Column, IndexInfo } from '../sql/schema.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { CellView, TableFrame, Td, Th } from './DataTable.tsx'
import { Button, Message, cardClass, checkLabelClass, inputClass, labelClass } from './ui.tsx'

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

  if (!columns) return <Message tone="note">{message ?? 'Loading...'}</Message>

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
    <div className="flex flex-col gap-3">
      {message && <Message tone="error" role="alert">{message}</Message>}
      <h3 className="text-base font-semibold wrap-anywhere">Columns</h3>
      <TableFrame>
        <thead>
          <tr>
            {['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'].map((h) => (
              <Th key={h}>{h}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {columns.map((c) => (
            <tr key={c.name}>
              <Td>{c.name}</Td>
              <Td>{c.type}</Td>
              <Td>{c.nullable ? 'YES' : 'NO'}</Td>
              <Td>{c.key}</Td>
              <Td>{c.default === null ? <CellView value={null} /> : String(c.default)}</Td>
              <Td>{c.autoIncrement ? 'auto_increment' : ''}</Td>
            </tr>
          ))}
        </tbody>
      </TableFrame>

      <h3 className="text-base font-semibold wrap-anywhere">Indexes</h3>
      <TableFrame>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Columns</Th>
            <Th>Uniqueness</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {indexes.map((ix) => (
            <tr key={ix.name}>
              <Td>{ix.name}</Td>
              <Td>{ix.columns.join(', ')}</Td>
              <Td>{ix.unique ? 'unique' : 'non-unique'}</Td>
              <Td className="text-right">
                {ix.name !== 'PRIMARY' && (
                  <Button size="sm" variant="danger" onClick={() => ask({ kind: 'drop-index', sql: dropIndex(p.table, ix.name) })}>
                    Drop
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </TableFrame>

      <form
        className={`${cardClass} flex flex-wrap items-end gap-3 *:max-w-full`}
        onSubmit={(e) => {
          e.preventDefault()
          if (canAdd) ask({ kind: 'add', sql: createIndex(p.table, name.trim(), picked, unique) })
        }}
      >
        <label className={labelClass}>
          Index name
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={labelClass}>
          Column
          <select className={inputClass}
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
        <span className="flex flex-wrap gap-1.5 self-center empty:hidden">
          {picked.map((c) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-sm">
              {c}
              <Button variant="link" aria-label={`Remove ${c}`} onClick={() => setPicked(picked.filter((x) => x !== c))}>
                ×
              </Button>
            </span>
          ))}
        </span>
        <label className={`${checkLabelClass} py-1.5`}>
          <input type="checkbox" checked={unique} onChange={(e) => setUnique(e.target.checked)} />
          Unique
        </label>
        <Button type="submit" variant="primary" disabled={!canAdd}>Add index</Button>
      </form>

      <div className="mt-3 rounded-lg border border-red-200 p-4">
        <Button variant="danger" onClick={() => ask({ kind: 'drop-table', sql: dropTable(p.table) })}>Drop table</Button>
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
