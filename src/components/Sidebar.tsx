import { useEffect, useState } from 'react'
import { countAll } from '../sql/build.ts'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'

export function Sidebar(p: { view: View | null; onOpen(v: View): void }) {
  const { run, schemaVersion } = useSession()
  const [tick, setTick] = useState(0)
  const [tables, setTables] = useState<{ name: string; count: string | null }[] | null>(null)

  useEffect(() => {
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
  }, [run, schemaVersion, tick])

  const active = p.view?.kind === 'table' ? p.view.table : null

  return (
    <nav className="sidebar" aria-label="Tables">
      <div className="sidebar-actions">
        <button type="button" onClick={() => p.onOpen({ kind: 'new-table' })}>+ New table</button>
        <button type="button" onClick={() => p.onOpen({ kind: 'sql' })}>SQL console</button>
        <button type="button" onClick={() => setTick((t) => t + 1)}>Refresh</button>
      </div>
      {tables && tables.length === 0 && <p className="muted">No tables yet</p>}
      <ul>
        {tables?.map((t) => (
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
