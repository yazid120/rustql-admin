import type { Cell, OkResult, QueryResponse, RowsResult } from '../../shared/api.ts'
import { failureText } from './BrowseTab.tsx'

// oxlint-disable-next-line react/only-export-components -- the plan exports the formatter beside the view
export function formatOk(r: OkResult): string {
  const base = `${r.affectedRows} ${r.affectedRows === 1 ? 'row' : 'rows'} affected`
  return r.insertId > 0 ? `${base} (last insert id ${r.insertId})` : base
}

function CellView({ value }: { value: Cell }) {
  if (value === null) return <span className="null">NULL</span>
  const text = String(value)
  return <span className="cell" title={text}>{text}</span>
}

function isPlan(r: RowsResult): boolean {
  return r.columns.length === 1 && r.columns[0] === 'EXPLAIN'
}

function RowsView({ r }: { r: RowsResult }) {
  if (isPlan(r)) return <pre className="sql-preview">{r.rows.map((row) => String(row[0] ?? '')).join('\n')}</pre>
  return (
    <div className="table-scroll">
      <table className="grid">
        <thead>
          <tr>{r.columns.map((c, i) => <th key={i}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {r.rows.map((row, ri) => (
            <tr key={ri}>{row.map((v, ci) => <td key={ci}><CellView value={v} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ResultView(p: { response: QueryResponse }) {
  const err = failureText(p.response)
  return (
    <div className="results">
      {p.response.results.map((r, i) => (
        <div key={i} className="result">
          <code className="result-sql">{r.sql}</code>
          {r.kind === 'rows' ? <RowsView r={r} /> : <p>{formatOk(r)}</p>}
        </div>
      ))}
      {err && p.response.error && (
        <div className="result">
          <code className="result-sql">{p.response.error.sql}</code>
          <p className="error" role="alert">{err}</p>
        </div>
      )}
    </div>
  )
}
