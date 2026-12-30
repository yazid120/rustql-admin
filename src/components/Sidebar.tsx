import { useEffect, useState } from 'react'
import { countAll } from '../sql/build.ts'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'

export function Sidebar(p: { view: View | null; onOpen(v: View): void }) {
  const { run, schemaVersion, database, inTransaction, switchDatabase } = useSession()
  const [databases, setDatabases] = useState<string[]>([])
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [tables, setTables] = useState<{ name: string; count: string | null }[] | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const shown = await run('SHOW DATABASES')
      const first = shown.results[0]
      if (!cancelled && first?.kind === 'rows') setDatabases(first.rows.map((r) => String(r[0])))
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [run, schemaVersion, tick])

  useEffect(() => {
    if (database === null) return
    let cancelled = false
    ;(async () => {
      const shown = await run('SHOW TABLES')
      const first = shown.results[0]
      const names = first?.kind === 'rows' ? first.rows.map((r) => String(r[0])) : []
      if (cancelled) return
      const sql = countAll(names)
      let counts: (string | null)[] = names.map(() => null)
      if (sql !== '') {
        const res = await run(sql)
        counts = names.map((_, i) => {
          const r = res.results[i]
          return r?.kind === 'rows' ? String(r.rows[0]?.[0] ?? '') : null
        })
      }
      if (!cancelled) setTables(names.map((name, i) => ({ name, count: counts[i] ?? null })))
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [run, schemaVersion, tick, database])

  const active = p.view?.kind === 'table' ? p.view.table : null

  return (
    <nav className="sidebar" aria-label="Tables">
      <div className="db-picker">
        <select
          aria-label="Database"
          value={database ?? ''}
          disabled={inTransaction}
          onChange={(e) => {
            setSwitchError(null)
            void switchDatabase(e.target.value).then((f) =>
              setSwitchError(f ? `ERROR ${f.code} (${f.sqlState}): ${f.message}` : null),
            ).catch((e: unknown) => setSwitchError(e instanceof Error ? e.message : 'Could not switch database'))
          }}
        >
          {database === null && <option value="">No database</option>}
          {databases.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        {inTransaction && <span className="muted">Commit or roll back to switch database.</span>}
        {switchError && <p className="error" role="alert">{switchError}</p>}
        <button type="button" onClick={() => p.onOpen({ kind: 'databases' })}>Databases</button>
        <button type="button" onClick={() => p.onOpen({ kind: 'users' })}>Users</button>
      </div>
      <div className="sidebar-actions">
        {database !== null && <button type="button" onClick={() => p.onOpen({ kind: 'new-table' })}>+ New table</button>}
        <button type="button" onClick={() => p.onOpen({ kind: 'sql' })}>SQL console</button>
        <button type="button" onClick={() => setTick((t) => t + 1)}>Refresh</button>
      </div>
      {database === null && <p className="muted">Choose a database</p>}
      {database !== null && (
        <button type="button" className="link-button db-name" aria-label={`Open database ${database}`} onClick={() => p.onOpen({ kind: 'database', name: database })}>
          {database}
        </button>
      )}
      {database !== null && tables && tables.length === 0 && <p className="muted">No tables yet</p>}
      <ul>
        {database !== null && tables?.map((t) => (
          <li key={t.name}>
            <button
              type="button"
              className={t.name === active ? 'table-link active' : 'table-link'}
              onClick={() => p.onOpen({ kind: 'table', table: t.name, tab: 'browse' })}
            >
              <span>{t.name}</span>{' '}
              <span className="muted count">{t.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
