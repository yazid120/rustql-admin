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
import { Button, Message } from './ui.tsx'

type Tab = 'browse' | 'structure' | 'sql'
const TABS: { id: Tab; label: string }[] = [
  { id: 'browse', label: 'Browse' },
  { id: 'structure', label: 'Structure' },
  { id: 'sql', label: 'SQL' },
]

const HEADING = 'mb-3 text-xl font-semibold wrap-anywhere'

function MainPane(p: { view: View | null; onOpen(v: View): void; onTab(tab: Tab): void; onDropped(): void; onCreated(table: string): void; onRenamed(table: string): void }) {
  const v = p.view
  if (!v) return <Message tone="note">Select a table, or create a new one.</Message>
  if (v.kind === 'new-table') return <section><h2 className={HEADING}>New table</h2><NewTableForm onCreated={p.onCreated} /></section>
  if (v.kind === 'sql') return <section><h2 className={HEADING}>SQL console</h2><SqlTab /></section>
  if (v.kind === 'databases') return <section><h2 className={HEADING}>Databases</h2><DatabasesPage onOpen={(name) => p.onOpen({ kind: 'database', name })} /></section>
  if (v.kind === 'database') return <section><h2 className={HEADING}>{v.name}</h2><DatabasePage name={v.name} /></section>
  if (v.kind === 'users') return <section><h2 className={HEADING}>Users</h2><UsersPage onOpen={p.onOpen} /></section>
  if (v.kind === 'user') return <section><UserPage key={`${v.user}@${v.host}`} user={v.user} host={v.host} onOpen={p.onOpen} /></section>
  return (
    <section>
      <h2 className={HEADING}>{v.table}</h2>
      <div role="tablist" className="mb-4 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={v.tab === t.id}
            className={`-mb-px cursor-pointer rounded-none border-0 border-b-2 bg-transparent px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent ${v.tab === t.id ? 'border-accent font-semibold text-accent' : 'border-transparent text-muted hover:border-line hover:text-ink'}`}
            onClick={() => p.onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {v.tab === 'browse' ? (
          <BrowseTab key={v.table} table={v.table} />
        ) : v.tab === 'structure' ? (
          <StructureTab key={v.table} table={v.table} onDropped={p.onDropped} onRenamed={p.onRenamed} />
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
    <div className="flex min-h-dvh flex-col bg-white text-ink">
      <Header />
      {s.lost && (
        <div className="flex flex-wrap items-center gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-danger" role="alert">
          <span>Lost connection to RustQL</span>
          <Button size="sm" onClick={() => void s.reconnect()}>Reconnect</Button>
        </div>
      )}
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] md:grid-cols-[256px_minmax(0,1fr)] md:grid-rows-1">
        <Sidebar view={view} onOpen={setView} />
        <main className="min-w-0 p-4 md:p-6">
          <MainPane
            view={view}
            onOpen={setView}
            onTab={(tab) => setView((cur) => (cur?.kind === 'table' ? { ...cur, tab } : cur))}
            onDropped={() => setView({ kind: 'sql' })}
            onCreated={(table) => setView({ kind: 'table', table, tab: 'structure' })}
            onRenamed={(table) => setView({ kind: 'table', table, tab: 'structure' })}
          />
        </main>
      </div>
    </div>
  )
}
