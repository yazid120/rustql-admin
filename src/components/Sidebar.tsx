import { useEffect, useState } from 'react'
import { countAll } from '../sql/build.ts'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'
import { Button, Message, inputClass } from './ui.tsx'

const itemClass = (current: boolean) =>
  `cursor-pointer rounded-md border-0 px-2.5 py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
    current ? 'bg-accent/10 font-semibold text-accent' : 'bg-transparent text-ink hover:bg-ink/5'
  }`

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

  const kind = p.view?.kind
  const active = p.view?.kind === 'table' ? p.view.table : null
  const nav: { label: string; view: View; current: boolean }[] = [
    { label: 'Databases', view: { kind: 'databases' }, current: kind === 'databases' || kind === 'database' },
    { label: 'Users', view: { kind: 'users' }, current: kind === 'users' || kind === 'user' },
    { label: 'SQL console', view: { kind: 'sql' }, current: kind === 'sql' },
  ]

  return (
    <nav className="flex flex-col gap-4 border-b border-line bg-surface p-3 md:border-r md:border-b-0" aria-label="Tables">
      <div className="flex flex-col gap-2">
        <select
          className={inputClass}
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
        {inTransaction && <Message tone="note">Commit or roll back to switch database.</Message>}
        {switchError && <Message tone="error" role="alert">{switchError}</Message>}
      </div>

      <div className="flex gap-1 md:flex-col">
        {nav.map((n) => (
          <button key={n.label} type="button" aria-current={n.current ? 'page' : undefined} className={itemClass(n.current)} onClick={() => p.onOpen(n.view)}>
            {n.label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-col gap-2 border-t border-line pt-3">
        {database !== null && (
          <Button variant="link" className="max-w-full self-start truncate text-sm font-semibold" title={database} aria-label={`Open database ${database}`} onClick={() => p.onOpen({ kind: 'database', name: database })}>
            {database}
          </Button>
        )}
        <div className="flex flex-wrap gap-2">
          {database !== null && <Button size="sm" onClick={() => p.onOpen({ kind: 'new-table' })}>+ New table</Button>}
          <Button size="sm" onClick={() => setTick((t) => t + 1)}>Refresh</Button>
        </div>
        {database === null && <Message tone="note">Choose a database</Message>}
        {database !== null && tables && tables.length === 0 && <Message tone="note">No tables yet</Message>}
        {/* On a phone the list sits above the page, so it scrolls on its own instead of pushing the page away. */}
        <ul className="flex flex-col gap-0.5 max-md:max-h-48 max-md:overflow-y-auto">
          {database !== null && tables?.map((t) => (
            <li key={t.name}>
              <button
                type="button"
                aria-current={t.name === active ? 'page' : undefined}
                className={`${itemClass(t.name === active)} flex w-full items-center justify-between gap-2`}
                onClick={() => p.onOpen({ kind: 'table', table: t.name, tab: 'browse' })}
              >
                <span className="min-w-0 truncate" title={t.name}>{t.name}</span>{' '}
                <span className="shrink-0 text-xs text-muted tabular-nums">{t.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  )
}
