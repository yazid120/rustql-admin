import { useCallback, useEffect, useRef, useState } from 'react'
import type { Cell } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { failureText } from '../failure.ts'
import { countAll, deleteRow, selectPage } from '../sql/build.ts'
import type { Sort } from '../sql/build.ts'
import { parseDescribe, parseIndexes, primaryKey } from '../sql/schema.ts'
import type { Column } from '../sql/schema.ts'
import { pkLiterals } from '../sql/values.ts'
import { useSession } from '../session.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { CellView, TableFrame, Td, Th } from './DataTable.tsx'
import { ROW_GONE, RowForm } from './RowForm.tsx'
import { Button, Message } from './ui.tsx'

export const PAGE_SIZE = 50

type FormState = { mode: 'insert' } | { mode: 'edit'; row: Cell[] }

function pageNumbers(page: number, last: number): number[] {
  const set = new Set([0, last, page - 2, page - 1, page, page + 1, page + 2])
  return [...set].filter((n) => n >= 0 && n <= last).sort((a, b) => a - b)
}

const isNumeric = (c: Column | undefined) => c?.kind === 'int' || c?.kind === 'double'

export function BrowseTab(p: { table: string }) {
  const { run, schemaVersion } = useSession()
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [pk, setPk] = useState<string[]>([])
  const [sort, setSort] = useState<Sort>(null)
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<Cell[][]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [deleting, setDeleting] = useState<Cell[] | null>(null)
  const latest = useRef(0)
  const deleteInFlight = useRef(false)

  /** Loads one page, clamping to the last page when the table has shrunk. */
  const load = useCallback(
    async (cols: Column[], nextSort: Sort, wanted: number) => {
      const ticket = ++latest.current
      try {
        const counted = await run(countAll([p.table]))
        const err = failureText(counted)
        const first = counted.results[0]
        if (err || first?.kind !== 'rows') {
          if (ticket === latest.current) setMessage(err)
          return
        }
        const count = Number(first.rows[0]?.[0] ?? 0)
        const last = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1)
        const shown = Math.min(wanted, last)
        const res = await run(selectPage(p.table, nextSort, shown, PAGE_SIZE))
        if (ticket !== latest.current) return
        const body = res.results[0]
        setMessage(failureText(res))
        if (body?.kind === 'rows') {
          setRows(body.rows)
          setTotal(count)
          setPage(shown)
          setColumns(cols)
        }
      } catch (e) {
        if (!(e instanceof ApiError)) throw e
      }
    },
    [run, p.table],
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const described = await run(`DESCRIBE ${'`'}${p.table.replaceAll('`', '``')}${'`'}`)
      const idx = await run(`SHOW INDEX FROM ${'`'}${p.table.replaceAll('`', '``')}${'`'}`)
      if (cancelled) return
      const d = described.results[0]
      const i = idx.results[0]
      if (d?.kind !== 'rows' || i?.kind !== 'rows') {
        setMessage(failureText(described) ?? failureText(idx))
        return
      }
      const cols = parseDescribe(d)
      const key = primaryKey(parseIndexes(i))
      const initial: Sort = key[0] ? { column: key[0], dir: 'ASC' } : null
      setPk(key)
      setSort(initial)
      setForm(null)
      setDeleting(null)
      await load(cols, initial, 0)
    })().catch((e: unknown) => {
      if (!(e instanceof ApiError)) throw e
    })
    return () => {
      cancelled = true
    }
  }, [run, load, p.table, schemaVersion])

  if (!columns) return <Message tone="note">{message ?? 'Loading...'}</Message>

  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)
  const from = page * PAGE_SIZE + 1
  const to = Math.min(total, from + PAGE_SIZE - 1)
  const editable = pk.length > 0

  const goto = (n: number) => void load(columns, sort, n)
  const reload = (note?: string) => {
    setForm(null)
    setDeleting(null)
    void load(columns, sort, page).then(() => {
      if (note) setMessage(note)
    })
  }
  const sortBy = (name: string) => {
    const next: Sort = { column: name, dir: sort?.column === name && sort.dir === 'ASC' ? 'DESC' : 'ASC' }
    setSort(next)
    void load(columns, next, 0)
  }

  async function confirmDelete(row: Cell[]) {
    if (deleteInFlight.current) return
    deleteInFlight.current = true
    const sql = deleteRow(p.table, pkLiterals(columns!, row, pk))
    try {
      const res = await run(sql)
      const err = failureText(res)
      const first = res.results[0]
      setDeleting(null)
      if (err) {
        setMessage(err)
        return
      }
      reload(first?.kind === 'ok' && first.affectedRows === 0 ? ROW_GONE : undefined)
    } catch (e) {
      setDeleting(null)
      if (!(e instanceof ApiError)) throw e
    } finally {
      deleteInFlight.current = false
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => setForm({ mode: 'insert' })}>Insert row</Button>
        {!editable && <Message tone="note">Rows can be edited or deleted only in tables with a primary key.</Message>}
      </div>
      {message && <Message tone="error" role="alert">{message}</Message>}
      {form && (
        <RowForm
          key={form.mode === 'edit' ? JSON.stringify(form.row) : 'insert'}
          table={p.table}
          columns={columns}
          mode={form.mode}
          initial={form.mode === 'edit' ? form.row : undefined}
          pk={pk}
          onDone={reload}
          onCancel={() => setForm(null)}
        />
      )}
      <TableFrame>
        <thead>
          <tr>
            {columns.map((c) => (
              <Th key={c.name} numeric={isNumeric(c)}>
                <button type="button" className="cursor-pointer rounded-sm border-0 bg-transparent p-0 font-semibold hover:text-accent focus-visible:outline-2 focus-visible:outline-accent" onClick={() => sortBy(c.name)}>{c.name}</button>
                {sort?.column === c.name && <span aria-hidden="true">{sort.dir === 'ASC' ? ' ▲' : ' ▼'}</span>}
              </Th>
            ))}
            {editable && <Th className="right-0 z-20" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <Td key={c} numeric={isNumeric(columns[c])}><CellView value={cell} /></Td>
              ))}
              {editable && (
                <Td className="sticky right-0 bg-white">
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" onClick={() => setForm({ mode: 'edit', row })}>Edit</Button>
                    <Button size="sm" variant="danger" onClick={() => setDeleting(row)}>Delete</Button>
                  </div>
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <span>{total === 0 ? 'no rows' : `rows ${from}-${to} of ${total}`}</span>
        <nav aria-label="Pages" className="flex flex-wrap gap-1">
          <Button size="sm" disabled={page === 0} onClick={() => goto(page - 1)}>Prev</Button>
          {pageNumbers(page, lastPage).map((n) => (
            <Button
              key={n}
              size="sm"
              aria-current={n === page ? 'page' : undefined}
              className={n === page ? 'border-accent! font-semibold text-accent!' : undefined}
              onClick={() => goto(n)}
            >
              {n + 1}
            </Button>
          ))}
          <Button size="sm" disabled={page >= lastPage} onClick={() => goto(page + 1)}>Next</Button>
        </nav>
      </div>
      {deleting && (
        <ConfirmDialog
          title="Delete row"
          sql={deleteRow(p.table, pkLiterals(columns, deleting, pk))}
          confirmLabel="Delete"
          onConfirm={() => void confirmDelete(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
