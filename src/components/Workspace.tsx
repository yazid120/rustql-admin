import { useState } from 'react'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'
import { BrowseTab } from './BrowseTab.tsx'
import { StructureTab } from './StructureTab.tsx'
import { SqlTab } from './SqlTab.tsx'
import { NewTableForm } from './NewTableForm.tsx'
import { DatabasePage } from './DatabasePage.tsx'
import { DatabasesPage } from './DatabasesPage.tsx'
import { UserPage } from './UserPage.tsx'
import { UsersPage } from './UsersPage.tsx'
import { Header } from './Header.tsx'
import { Sidebar } from './Sidebar.tsx'

type Tab = 'browse' | 'structure' | 'sql'
const TABS: { id: Tab; label: string }[] = [
  { id: 'browse', label: 'Browse' },
  { id: 'structure', label: 'Structure' },
  { id: 'sql', label: 'SQL' },
]

function MainPane(p: { view: View | null; onOpen(v: View): void; onTab(tab: Tab): void; onDropped(): void; onCreated(table: string): void }) {
  const v = p.view
  if (!v) return <p className="muted">Select a table, or create a new one.</p>
  // Tasks 8-11 replace each placeholder body below.
  if (v.kind === 'new-table') return <section><h2>New table</h2><NewTableForm onCreated={p.onCreated} /></section>
  if (v.kind === 'sql') return <section><h2>SQL console</h2><SqlTab /></section>
  if (v.kind === 'databases') return <section><h2>Databases</h2><DatabasesPage onOpen={(name) => p.onOpen({ kind: 'database', name })} /></section>
  if (v.kind === 'database') return <section><h2>{v.name}</h2><DatabasePage name={v.name} /></section>
  if (v.kind === 'users') return <section><h2>Users</h2><UsersPage onOpen={p.onOpen} /></section>
  if (v.kind === 'user') return <section><UserPage key={`${v.user}@${v.host}`} user={v.user} host={v.host} onOpen={p.onOpen} /></section>
  return (
    <section>
      <h2>{v.table}</h2>
      <div role="tablist" className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={v.tab === t.id}
            className={v.tab === t.id ? 'tab active' : 'tab'}
            onClick={() => p.onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="tab-body">
        {v.tab === 'browse' ? (
          <BrowseTab key={v.table} table={v.table} />
        ) : v.tab === 'structure' ? (
          <StructureTab key={v.table} table={v.table} onDropped={p.onDropped} />
        ) : (
          <SqlTab key={v.table} table={v.table} />
        )}
      </div>
    </section>
  )
}

export function Workspace() {
  const s = useSession()
  const [view, setView] = useState<View | null>(null)
  const [seenDb, setSeenDb] = useState(s.database)
  if (seenDb !== s.database) {
    setSeenDb(s.database)
    if (view?.kind === 'table' || view?.kind === 'new-table') setView(null)
  }
  return (
    <div className="workspace">
      <Header />
      {s.lost && (
        <div className="banner" role="alert">
          <span>Lost connection to RustQL</span>
          <button type="button" onClick={() => void s.reconnect()}>Reconnect</button>
        </div>
      )}
      <div className="layout">
        <Sidebar view={view} onOpen={setView} />
        <main className="main">
          <MainPane
            view={view}
            onOpen={setView}
            onTab={(tab) => setView((cur) => (cur?.kind === 'table' ? { ...cur, tab } : cur))}
            onDropped={() => setView({ kind: 'sql' })}
            onCreated={(table) => setView({ kind: 'table', table, tab: 'structure' })}
          />
        </main>
      </div>
    </div>
  )
}
