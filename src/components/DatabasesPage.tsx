import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { createDatabase, dropDatabase, renameDatabase } from '../sql/build.ts'
import { createdLocal, formatBytes, parseDatabaseStatus, validDatabaseName } from '../sql/databases.ts'
import type { DatabaseStatus } from '../sql/databases.ts'
import { useSession } from '../session.tsx'
import { failureText } from './BrowseTab.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'

const NAME_PROBLEM = 'Use 1-64 letters, digits, _ or $.'

function NameForm(p: { label: string; legend: string; build(name: string): string; onDone(): void }) {
  const { run } = useSession()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const valid = validDatabaseName(name)

  async function submit() {
    if (!valid || busy) return
    setBusy(true)
    try {
      const err = failureText(await run(p.build(name)))
      setError(err)
      if (!err) {
        setName('')
        p.onDone()
      }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="db-form"
      aria-label={p.legend}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label>
        {p.label}
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </label>
      {name !== '' && (valid ? <pre className="sql-preview" aria-label="SQL preview">{p.build(name)}</pre> : <p className="muted" role="alert">{NAME_PROBLEM}</p>)}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={!valid || busy}>Run</button>
    </form>
  )
}

export function DatabasesPage(p: { onOpen(name: string): void }) {
  const { run, schemaVersion, database, inTransaction, switchDatabase } = useSession()
  const [list, setList] = useState<DatabaseStatus[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dropping, setDropping] = useState<string | null>(null)
  const [dropError, setDropError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const res = await run('SHOW DATABASE STATUS')
      if (cancelled) return
      const first = res.results[0]
      if (first?.kind === 'rows') {
        setList(parseDatabaseStatus(first))
        setMessage(null)
      } else {
        setMessage(failureText(res))
      }
    })().catch(() => {})
    return () => {
      cancelled = true
    }
  }, [run, schemaVersion])

  async function confirmDrop(name: string) {
    try {
      const err = failureText(await run(dropDatabase(name)))
      setDropError(err)
      if (!err) setDropping(null)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    }
  }

  return (
    <div className="databases-page">
      {message && <p className="error" role="alert">{message}</p>}
      {inTransaction && <p className="muted">Commit or roll back to switch database.</p>}
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              <th>Database</th>
              <th>Tables</th>
              <th>Size</th>
              <th>Created</th>
              <th>Format</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {list?.map((d) => {
              const current = d.name === database
              const system = d.name.toLowerCase() === 'mysql'
              return (
                <tr key={d.name} aria-current={current ? 'true' : undefined}>
                  <td>
                    <button type="button" className="link-button" onClick={() => p.onOpen(d.name)}>{d.name}</button>
                    {current && <span className="current-tag">current</span>}
                    {system && <span className="current-tag">system</span>}
                  </td>
                  <td>{d.tables}</td>
                  <td><span title={`${d.totalLength} bytes`}>{formatBytes(d.totalLength)}</span></td>
                  <td>{createdLocal(d.created)}</td>
                  <td>{d.format}</td>
                  <td>
                    <div className="row-actions">
                      <button type="button" disabled={current || inTransaction} onClick={() =>
                          void switchDatabase(d.name).then((f) =>
                            setMessage(f ? `ERROR ${f.code} (${f.sqlState}): ${f.message}` : null),
                          ).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Could not switch database'))
                        }>Use</button>
                      {!system && (
                        <>
                          <button type="button" onClick={() => setRenaming(renaming === d.name ? null : d.name)}>Rename</button>
                          <button
                            type="button"
                            onClick={() => {
                              setDropError(null)
                              setDropping(d.name)
                            }}
                          >
                            Drop
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <h3>New database</h3>
      <NameForm label="Database name" legend="New database" build={createDatabase} onDone={() => {}} />

      {renaming !== null && (
        <>
          <h3>Rename {renaming}</h3>
          <p className="muted">Privileges granted on {renaming} stay with the old name.</p>
          <NameForm
            key={renaming}
            label="New name"
            legend={`Rename ${renaming}`}
            build={(to) => renameDatabase(renaming, to)}
            onDone={() => setRenaming(null)}
          />
        </>
      )}

      {dropping !== null && (
        <ConfirmDialog
          title={`Drop ${dropping}`}
          sql={dropDatabase(dropping)}
          warning={`This drops every table in ${dropping}.`}
          note={inTransaction ? 'This commits the open transaction first.' : undefined}
          error={dropError}
          confirmText={dropping}
          confirmLabel="Drop"
          onConfirm={() => void confirmDrop(dropping)}
          onCancel={() => setDropping(null)}
        />
      )}
    </div>
  )
}
