import { useState } from 'react'
import type { Cell } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { countByPk, insertRow, updateRow } from '../sql/build.ts'
import type { Column } from '../sql/schema.ts'
import { cellToField, pkLiterals, toLiteral, ValidationError } from '../sql/values.ts'
import type { FieldValue } from '../sql/values.ts'
import { useSession } from '../session.tsx'
import { Button, Message, SqlPreview, cardClass, checkLabelClass, inputClass } from './ui.tsx'

export const ROW_GONE = 'This row no longer exists'

interface FieldState {
  isNull: boolean
  text: string
}

type Plan = { sql: string | null; error: string | null }

function plan(
  table: string,
  columns: Column[],
  mode: 'insert' | 'edit',
  fields: Record<string, FieldState>,
  initial: Cell[] | undefined,
  pk: string[],
): Plan {
  try {
    const set: Record<string, string> = {}
    columns.forEach((col, i) => {
      const f = fields[col.name]!
      const value: FieldValue = f.isNull ? { null: true } : { null: false, text: f.text }
      if (mode === 'insert') {
        if (!f.isNull && f.text === '') return
        set[col.name] = toLiteral(col, value)
        return
      }
      const before = cellToField(col, initial![i] ?? null)
      const same = before.null === value.null && (before.null || value.null || before.text === value.text)
      if (!same) set[col.name] = toLiteral(col, value)
    })
    if (mode === 'insert') {
      if (Object.keys(set).length === 0) return { sql: null, error: 'Fill in at least one column' }
      return { sql: insertRow(table, set), error: null }
    }
    if (Object.keys(set).length === 0) return { sql: null, error: null }
    return { sql: updateRow(table, pkLiterals(columns, initial!, pk), set), error: null }
  } catch (e) {
    if (e instanceof ValidationError) return { sql: null, error: e.message }
    throw e
  }
}

const NOTE_CR = 'Contains carriage returns; edit this value in the SQL tab.'

/** Line breaks do not survive a single-line input, and a textarea cannot keep a carriage return. */
function textMode(col: Column, original: string | null): 'single' | 'multi' | 'locked' {
  if (original === null || (col.kind !== 'varchar' && col.kind !== 'text')) return 'single'
  if (original.includes('\r')) return 'locked'
  return col.kind === 'text' || original.includes('\n') ? 'multi' : 'single'
}

function boolStart(col: Column): FieldState {
  const d = col.default === null ? null : String(col.default).trim()
  if (d === null) return col.nullable ? { isNull: true, text: '0' } : { isNull: false, text: '0' }
  const on = /^true$/i.test(d) || (Number(d) !== 0 && !Number.isNaN(Number(d)))
  return { isNull: false, text: on ? '1' : '0' }
}

function Input(p: {
  col: Column
  id: string
  value: FieldState
  mode: 'single' | 'multi' | 'locked'
  onChange(text: string): void
}) {
  const { col, id, value } = p
  const common = {
    id,
    className: inputClass,
    disabled: value.isNull,
    value: value.text,
    placeholder: col.autoIncrement ? 'auto' : undefined,
    onChange: (e: { target: { value: string } }) => p.onChange(e.target.value),
  }
  switch (col.kind) {
    case 'int':
      return <input {...common} type="number" step={1} />
    case 'double':
      return <input {...common} type="number" step="any" />
    case 'varchar':
      return p.mode === 'single' ? (
        <input {...common} type="text" />
      ) : (
        <textarea {...common} rows={3} readOnly={p.mode === 'locked'} />
      )
    case 'text':
      return <textarea {...common} rows={3} readOnly={p.mode === 'locked'} />
    case 'date':
      return <input {...common} type="date" />
    case 'datetime':
      return <input {...common} type="datetime-local" step={1} />
    case 'bool':
      return (
        <input
          id={id}
          className="size-4 justify-self-start accent-accent"
          type="checkbox"
          disabled={value.isNull}
          checked={value.text === '1'}
          onChange={(e) => p.onChange(e.target.checked ? '1' : '0')}
        />
      )
  }
}

export function RowForm(p: {
  table: string
  columns: Column[]
  mode: 'insert' | 'edit'
  initial?: Cell[]
  pk: string[]
  onDone(note?: string): void
  onCancel(): void
}) {
  const { run } = useSession()
  const [fields, setFields] = useState<Record<string, FieldState>>(() => {
    const out: Record<string, FieldState> = {}
    p.columns.forEach((col, i) => {
      if (p.mode === 'edit') {
        const f = cellToField(col, p.initial![i] ?? null)
        out[col.name] = f.null ? { isNull: true, text: '' } : { isNull: false, text: f.text }
      } else {
        out[col.name] = col.kind === 'bool' ? boolStart(col) : { isNull: false, text: '' }
      }
    })
    return out
  })
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const { sql, error } = plan(p.table, p.columns, p.mode, fields, p.initial, p.pk)

  const patch = (name: string, next: Partial<FieldState>) =>
    setFields((cur) => ({ ...cur, [name]: { ...cur[name]!, ...next } }))

  async function submit() {
    if (error) return
    if (sql === null) {
      p.onCancel()
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      const res = await run(sql)
      if (res.error) {
        setFailure(`ERROR ${res.error.code} (${res.error.sqlState}): ${res.error.message}`)
        return
      }
      const first = res.results[0]
      if (p.mode === 'edit' && first?.kind === 'ok' && first.affectedRows === 0) {
        // RustQL reports 0 for an UPDATE that changes nothing, so ask whether the row is still there.
        const check = await run(countByPk(p.table, pkLiterals(p.columns, p.initial!, p.pk)))
        const counted = check.results[0]
        if (check.error) {
          setFailure(`ERROR ${check.error.code} (${check.error.sqlState}): ${check.error.message}`)
          return
        }
        if (counted?.kind === 'rows' && Number(counted.rows[0]?.[0]) === 0) {
          p.onDone(ROW_GONE)
          return
        }
      }
      p.onDone()
    } catch (e) {
      // session-level failures (lost, expired) are already surfaced by the session
      if (!(e instanceof ApiError)) throw e
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={`${cardClass} flex flex-col gap-3`}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h3 className="text-base font-semibold">{p.mode === 'insert' ? 'Insert row' : 'Edit row'}</h3>
      {p.columns.map((col) => {
        const id = `field-${col.name}`
        const f = fields[col.name]!
        const original = p.mode === 'edit' ? cellToField(col, p.initial![p.columns.indexOf(col)] ?? null) : null
        const mode = textMode(col, original && !original.null ? original.text : null)
        return (
          <div className="grid items-center gap-x-3 gap-y-1 sm:grid-cols-[160px_minmax(0,1fr)_auto]" key={col.name}>
            <label htmlFor={id} className="text-sm font-medium wrap-anywhere">{col.name}</label>
            <Input col={col} id={id} value={f} mode={mode} onChange={(text) => patch(col.name, { text })} />
            {mode === 'locked' && <Message tone="note" className="sm:col-start-2 sm:row-start-2">{NOTE_CR}</Message>}
            {col.nullable && (
              <label className={`${checkLabelClass} text-muted`}>
                <input
                  type="checkbox"
                  aria-label={`${col.name} is NULL`}
                  checked={f.isNull}
                  onChange={(e) => patch(col.name, { isNull: e.target.checked })}
                />{' '}
                NULL
              </label>
            )}
          </div>
        )
      })}
      {sql && <SqlPreview>{sql}</SqlPreview>}
      {error && <Message tone="error">{error}</Message>}
      {failure && <Message tone="error" role="alert">{failure}</Message>}
      <div className="flex justify-end gap-2">
        <Button onClick={p.onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || error !== null}>Run</Button>
      </div>
    </form>
  )
}
