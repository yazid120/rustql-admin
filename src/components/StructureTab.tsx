import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api.ts'
import { addColumn, addPrimaryKey, createIndex, dropColumn, dropIndex, dropPrimaryKey, dropTable, renameIndex, renameTable } from '../sql/build.ts'
import type { ColumnDef } from '../sql/build.ts'
import { columnChange } from '../sql/alter.ts'
import { quoteIdent } from '../sql/quote.ts'
import { ValidationError } from '../sql/values.ts'
import { columnToDef, parseDescribe, parseIndexes, parseSqlType } from '../sql/schema.ts'
import type { Column, IndexInfo } from '../sql/schema.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { ColumnForm } from './ColumnForm.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { CellView, TableFrame, Td, Th } from './DataTable.tsx'
import { Button, DialogShell, Message, cardClass, checkLabelClass, inputClass, labelClass } from './ui.tsx'

type Pending =
  | { kind: 'add'; sql: string }
  | { kind: 'drop-index'; sql: string }
  | { kind: 'drop-table'; sql: string }
  | { kind: 'add-column'; sql: string }
  | { kind: 'edit-column'; sql: string }
  | { kind: 'drop-column'; sql: string }
  | { kind: 'rename-index'; sql: string }
  | { kind: 'add-primary'; sql: string }
  | { kind: 'drop-primary'; sql: string }
  | { kind: 'rename-table'; sql: string; to: string }

type PendingKind = Pending['kind']

const TX_WARNING = 'This commits the open transaction first.'

// What each dialog says; `tone` is the confirm button colour.
const DIALOG: Record<PendingKind, { title: string; label: string; tone: 'primary' | 'danger' }> = {
  add: { title: 'Add index', label: 'Create', tone: 'primary' },
  'drop-index': { title: 'Drop index', label: 'Drop', tone: 'danger' },
  'drop-table': { title: 'Drop table', label: 'Drop', tone: 'danger' },
  'add-column': { title: 'Add column', label: 'Add', tone: 'primary' },
  'edit-column': { title: 'Edit column', label: 'Save', tone: 'primary' },
  'drop-column': { title: 'Drop column', label: 'Drop', tone: 'danger' },
  'rename-index': { title: 'Rename index', label: 'Rename', tone: 'primary' },
  'add-primary': { title: 'Add primary key', label: 'Add', tone: 'primary' },
  'drop-primary': { title: 'Drop primary key', label: 'Drop', tone: 'danger' },
  'rename-table': { title: 'Rename table', label: 'Rename', tone: 'primary' },
}

// These can rewrite the table, so their result may report copied rows.
const ALTERS: PendingKind[] = ['add-column', 'edit-column', 'drop-column', 'add-primary', 'drop-primary', 'rename-index']

type ColumnFormState = { mode: 'add' } | { mode: 'edit'; initial: ColumnDef }

export function StructureTab(p: { table: string; onDropped(): void; onRenamed(table: string): void }) {
  const { run, schemaVersion, inTransaction } = useSession()
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [indexes, setIndexes] = useState<IndexInfo[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [unique, setUnique] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [columnForm, setColumnForm] = useState<ColumnFormState | null>(null)
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)
  const [newTable, setNewTable] = useState('')
  const [copied, setCopied] = useState<number | null>(null)
  const busy = useRef(false)
  // Set while a DROP or RENAME TABLE for this table is in flight or done: the schemaVersion bump it causes must not reload a vanished name.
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
    setCopied(null)
    dropping.current = pending.kind === 'drop-table' || pending.kind === 'rename-table'
    try {
      const res = await run(pending.sql)
      const err = failureText(res)
      if (err) {
        dropping.current = false
        setDialogError(err)
        return
      }
      const kind = pending.kind
      const first = res.results[0]
      if (ALTERS.includes(kind) && first?.kind === 'ok' && first.affectedRows > 0) setCopied(first.affectedRows)
      setPending(null)
      // Any change can invalidate the open form (a dropped or renamed column, its Position options).
      setColumnForm(null)
      if (kind === 'add-primary') setPicked([])
      if (kind === 'add') {
        setName('')
        setPicked([])
        setUnique(false)
      }
      if (kind === 'rename-index') setRenaming(null)
      if (kind === 'drop-table') p.onDropped()
      if (kind === 'rename-table') p.onRenamed(pending.to)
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
  const hasPrimary = indexes.some((ix) => ix.name === 'PRIMARY')
  const columnNames = columns.map((c) => c.name)

  const submitColumn = (def: ColumnDef, pos: Parameters<typeof addColumn>[2]) => {
    if (!columnForm) return
    if (columnForm.mode === 'add') return ask({ kind: 'add-column', sql: addColumn(p.table, def, pos) })
    // The form disables submit unless the edit changes something, so a null diff cannot be submitted.
    const sql = columnChange(p.table, columnForm.initial, def, pos, columnNames)
    if (sql !== null) ask({ kind: 'edit-column', sql })
  }

  let renameSql: string | null = null
  if (renaming) {
    try {
      renameSql = renameIndex(p.table, renaming.from, renaming.to.trim())
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e
      // An empty name: the Rename button stays disabled.
    }
  }

  let renameTableSql: string | null = null
  try {
    renameTableSql = renameTable(p.table, newTable.trim())
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e
    // An empty name: the Rename button stays disabled.
  }
  const canRenameTable = renameTableSql !== null && newTable.trim() !== p.table

  return (
    <div className="flex flex-col gap-3">
      {message && <Message tone="error" role="alert">{message}</Message>}
      {copied !== null && (
        <Message tone="note">Rebuilt the table: {copied} {copied === 1 ? 'row' : 'rows'} copied.</Message>
      )}
      <h3 className="text-base font-semibold wrap-anywhere">Columns</h3>
      <TableFrame>
        <thead>
          <tr>
            {['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'].map((h) => (
              <Th key={h}>{h}</Th>
            ))}
            <Th />
          </tr>
        </thead>
        <tbody>
          {columns.map((c) => {
            const initial = columnToDef(c)
            return (
            <tr key={c.name}>
              <Td>{c.name}</Td>
              <Td>{c.type}</Td>
              <Td>{c.nullable ? 'YES' : 'NO'}</Td>
              <Td>{c.key}</Td>
              <Td>{c.default === null ? <CellView value={null} /> : String(c.default)}</Td>
              <Td>{c.autoIncrement ? 'auto_increment' : ''}</Td>
              <Td className="text-right">
                <span className="inline-flex gap-1.5">
                  <Button
                    size="sm"
                    disabled={initial === null}
                    title={initial === null ? (parseSqlType(c.type) ? "This column's empty default can't be edited here" : "This column's type can't be edited here") : undefined}
                    onClick={() => initial && setColumnForm({ mode: 'edit', initial })}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={columns.length === 1}
                    title={columns.length === 1 ? 'A table needs at least one column' : undefined}
                    onClick={() => ask({ kind: 'drop-column', sql: dropColumn(p.table, c.name) })}
                  >
                    Drop
                  </Button>
                </span>
              </Td>
            </tr>
            )
          })}
        </tbody>
      </TableFrame>

      {columnForm ? (
        <ColumnForm
          // A fresh form per edited column, so it never shows another column's values.
          key={columnForm.mode === 'edit' ? columnForm.initial.name : 'add'}
          mode={columnForm.mode}
          columns={columnNames}
          initial={columnForm.mode === 'edit' ? columnForm.initial : undefined}
          onSubmit={submitColumn}
          onCancel={() => setColumnForm(null)}
        />
      ) : (
        <div>
          <Button onClick={() => setColumnForm({ mode: 'add' })}>Add column</Button>
        </div>
      )}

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
                <span className="inline-flex gap-1.5">
                  {ix.name !== 'PRIMARY' && (
                    <Button size="sm" onClick={() => setRenaming({ from: ix.name, to: '' })}>Rename</Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => ask(ix.name === 'PRIMARY' ? { kind: 'drop-primary', sql: dropPrimaryKey(p.table) } : { kind: 'drop-index', sql: dropIndex(p.table, ix.name) })}
                  >
                    Drop
                  </Button>
                </span>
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
        {!hasPrimary && (
          <Button disabled={picked.length === 0} onClick={() => ask({ kind: 'add-primary', sql: addPrimaryKey(p.table, picked) })}>
            Add primary key
          </Button>
        )}
      </form>

      <form
        aria-label="Rename table"
        className={`${cardClass} flex flex-wrap items-end gap-3 *:max-w-full`}
        onSubmit={(e) => {
          e.preventDefault()
          if (canRenameTable && renameTableSql) ask({ kind: 'rename-table', sql: renameTableSql, to: newTable.trim() })
        }}
      >
        <label className={labelClass}>
          Rename to
          <input className={inputClass} value={newTable} onChange={(e) => setNewTable(e.target.value)} />
        </label>
        <Button type="submit" variant="primary" disabled={!canRenameTable}>Rename</Button>
      </form>

      <div className="mt-3 rounded-lg border border-red-200 p-4">
        <Button variant="danger" onClick={() => ask({ kind: 'drop-table', sql: dropTable(p.table) })}>Drop table</Button>
      </div>

      {renaming && !pending && (
        <DialogShell titleId="rename-index-title" title="Rename index" onCancel={() => setRenaming(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (renameSql) ask({ kind: 'rename-index', sql: renameSql })
            }}
          >
            <label className={labelClass}>
              Rename to
              <input
                className={inputClass}
                autoFocus
                value={renaming.to}
                onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={renameSql === null || renaming.to.trim() === renaming.from}>Rename</Button>
            </div>
          </form>
        </DialogShell>
      )}

      {pending && (
        <ConfirmDialog
          title={DIALOG[pending.kind].title}
          sql={pending.sql}
          warning={inTransaction ? TX_WARNING : undefined}
          error={dialogError}
          tone={DIALOG[pending.kind].tone}
          confirmLabel={DIALOG[pending.kind].label}
          onConfirm={() => void confirm()}
          onCancel={() => {
            if (pending.kind === 'rename-index') setRenaming(null)
            setPending(null)
          }}
        />
      )}
    </div>
  )
}
