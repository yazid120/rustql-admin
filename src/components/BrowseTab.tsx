import { useCallback, useEffect, useRef, useState } from 'react'
import type { Cell, QueryResponse, SqlFailure } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { countAll, deleteRow, selectPage } from '../sql/build.ts'
import type { Sort } from '../sql/build.ts'
import { parseDescribe, parseIndexes, primaryKey } from '../sql/schema.ts'
import type { Column } from '../sql/schema.ts'
import { pkLiterals } from '../sql/values.ts'
import { useSession } from '../session.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { ROW_GONE, RowForm } from './RowForm.tsx'

export const PAGE_SIZE = 50

type FormState = { mode: 'insert' } | { mode: 'edit'; row: Cell[] }

// oxlint-disable-next-line react/only-export-components -- shared error formatter, reused by StructureTab
export function failureMessage(f: SqlFailure): string {
  return `ERROR ${f.code} (${f.sqlState}): ${f.message}`
}

export function failureText(res: QueryResponse): string | null {
  return res.error ? failureMessage(res.error) : null
}

function pageNumbers(page: number, last: number): number[] {
  const set = new Set([0, last, page - 2, page - 1, page, page + 1, page + 2])
  return [...set].filter((n) => n >= 0 && n <= last).sort((a, b) => a - b)
}

function CellView({ value }: { value: Cell }) {
  if (value === null) return <span className="null">NULL</span>
  const text = String(value)
  return <span className="cell" title={text}>{text}</span>
}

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

  if (!columns) return <p className="muted">{message ?? 'Loading...'}</p>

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
    <div className="browse">
      <div className="browse-bar">
        <button type="button" onClick={() => setForm({ mode: 'insert' })}>Insert row</button>
        {!editable && <span className="muted">Rows can be edited or deleted only in tables with a primary key.</span>}
      </div>
      {message && <p className="error" role="alert">{message}</p>}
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
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.name}>
                  <button type="button" className="sort" onClick={() => sortBy(c.name)}>{c.name}</button>
                  {sort?.column === c.name && <span aria-hidden="true">{sort.dir === 'ASC' ? ' ▲' : ' ▼'}</span>}
                </th>
              ))}
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c}><CellView value={cell} /></td>
                ))}
                {editable && (
                  <td className="row-actions">
                    <button type="button" onClick={() => setForm({ mode: 'edit', row })}>Edit</button>
                    <button type="button" onClick={() => setDeleting(row)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>{total === 0 ? 'no rows' : `rows ${from}-${to} of ${total}`}</span>
        <nav aria-label="Pages">
          <button type="button" disabled={page === 0} onClick={() => goto(page - 1)}>Prev</button>
          {pageNumbers(page, lastPage).map((n) => (
            <button
              key={n}
              type="button"
              aria-current={n === page ? 'page' : undefined}
              className={n === page ? 'active' : undefined}
              onClick={() => goto(n)}
            >
              {n + 1}
            </button>
          ))}
          <button type="button" disabled={page >= lastPage} onClick={() => goto(page + 1)}>Next</button>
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
