import type { ReactNode } from 'react'
import type { OkResult, QueryResponse, RowsResult } from '../../shared/api.ts'
import { failureText } from '../failure.ts'
import { CellView, TableFrame, Td, Th, isNumericColumn } from './DataTable.tsx'
import { Message, SqlPreview } from './ui.tsx'

// oxlint-disable-next-line react/only-export-components -- the plan exports the formatter beside the view
export function formatOk(r: OkResult): string {
  const base = `${r.affectedRows} ${r.affectedRows === 1 ? 'row' : 'rows'} affected`
  return r.insertId > 0 ? `${base} (last insert id ${r.insertId})` : base
}

function isPlan(r: RowsResult): boolean {
  return r.columns.length === 1 && r.columns[0] === 'EXPLAIN'
}

function RowsView({ r }: { r: RowsResult }) {
  if (isPlan(r)) return <SqlPreview>{r.rows.map((row) => String(row[0] ?? '')).join('\n')}</SqlPreview>
  const numeric = r.columns.map((_, i) => isNumericColumn(r.rows, i))
  return (
    <TableFrame>
      <thead>
        <tr>{r.columns.map((c, i) => <Th key={i} numeric={numeric[i]}>{c}</Th>)}</tr>
      </thead>
      <tbody>
        {r.rows.map((row, ri) => (
          <tr key={ri}>{row.map((v, ci) => <Td key={ci} numeric={numeric[ci]}><CellView value={v} /></Td>)}</tr>
        ))}
      </tbody>
    </TableFrame>
  )
}

function ResultCard({ sql, children }: { sql: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white">
      <code className="block max-h-32 overflow-y-auto border-b border-line bg-surface px-3 py-2 font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">{sql}</code>
      <div className="p-3 text-sm">{children}</div>
    </div>
  )
}

export function ResultView(p: { response: QueryResponse }) {
  const err = failureText(p.response)
  return (
    <div className="flex flex-col gap-4">
      {p.response.results.map((r, i) => (
        <ResultCard key={i} sql={r.sql}>
          {r.kind === 'rows' ? <RowsView r={r} /> : <p>{formatOk(r)}</p>}
        </ResultCard>
      ))}
      {err && p.response.error && (
        <ResultCard sql={p.response.error.sql}>
          <Message tone="error" role="alert">{err}</Message>
        </ResultCard>
      )}
    </div>
  )
}
