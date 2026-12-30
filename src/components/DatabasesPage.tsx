import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { createDatabase, dropDatabase, renameDatabase } from '../sql/build.ts'
import { createdLocal, formatBytes, parseDatabaseStatus, validDatabaseName } from '../sql/databases.ts'
import type { DatabaseStatus } from '../sql/databases.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { TableFrame, Td, Th } from './DataTable.tsx'
import { Button, Message, SqlPreview, cardClass, inputClass, labelClass } from './ui.tsx'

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
      className={`${cardClass} flex w-full max-w-lg flex-col items-start gap-3 *:max-w-full`}
      aria-label={p.legend}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label className={labelClass}>
        {p.label}
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
      </label>
      {name !== '' && (valid ? <SqlPreview aria-label="SQL preview">{p.build(name)}</SqlPreview> : <Message tone="note" role="alert">{NAME_PROBLEM}</Message>)}
      {error && <Message tone="error" role="alert">{error}</Message>}
      <Button type="submit" variant="primary" disabled={!valid || busy}>Run</Button>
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
    <div className="flex flex-col gap-3">
      {message && <Message tone="error" role="alert">{message}</Message>}
      {inTransaction && <Message tone="note">Commit or roll back to switch database.</Message>}
      <TableFrame>
        <thead>
          <tr>
            <Th>Database</Th>
            <Th numeric>Tables</Th>
            <Th numeric>Size</Th>
            <Th>Created</Th>
            <Th>Format</Th>
            <Th>Actions</Th>
          </tr>
        </thead>
        <tbody>
          {list?.map((d) => {
            const current = d.name === database
            const system = d.name.toLowerCase() === 'mysql'
            return (
              <tr key={d.name} aria-current={current ? 'true' : undefined} className="aria-[current=true]:bg-accent/5">
                <Td>
                  <Button variant="link" className="font-semibold" onClick={() => p.onOpen(d.name)}>{d.name}</Button>
                  {current && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">current</span>}
                  {system && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">system</span>}
                </Td>
                <Td numeric>{d.tables}</Td>
                <Td numeric><span title={`${d.totalLength} bytes`}>{formatBytes(d.totalLength)}</span></Td>
                <Td>{createdLocal(d.created)}</Td>
                <Td>{d.format}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" disabled={current || inTransaction} onClick={() =>
                        void switchDatabase(d.name).then((f) =>
                          setMessage(f ? `ERROR ${f.code} (${f.sqlState}): ${f.message}` : null),
                        ).catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Could not switch database'))
                      }>Use</Button>
                    {!system && (
                      <>
                        <Button size="sm" onClick={() => setRenaming(renaming === d.name ? null : d.name)}>Rename</Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setDropError(null)
                            setDropping(d.name)
                          }}
                        >
                          Drop
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            )
          })}
        </tbody>
      </TableFrame>

      <h3 className="text-base font-semibold wrap-anywhere">New database</h3>
      <NameForm label="Database name" legend="New database" build={createDatabase} onDone={() => {}} />

      {renaming !== null && (
        <>
          <h3 className="text-base font-semibold wrap-anywhere">Rename {renaming}</h3>
          <Message tone="note">Privileges granted on {renaming} stay with the old name.</Message>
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
