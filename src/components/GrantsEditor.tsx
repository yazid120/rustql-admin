import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { quoteIdent } from '../sql/quote.ts'
import { grantChanges, privsFor } from '../sql/users.ts'
import type { AccountName, Grant, GrantLevel, Priv } from '../sql/users.ts'
import { levelKey, stateAt } from '../sql/grantLevels.ts'

type Kind = GrantLevel['kind']

function useNames(sql: string | null): string[] {
  const { run } = useSession()
  const [names, setNames] = useState<{ sql: string; list: string[] } | null>(null)
  useEffect(() => {
    if (!sql) return
    let cancelled = false
    run(sql)
      .then((res) => {
        const first = res.results[0]
        if (!cancelled && first?.kind === 'rows') setNames({ sql, list: first.rows.map((r) => String(r[0])) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [sql, run])
  return names && names.sql === sql ? names.list : []
}

export function GrantsEditor(p: { account: AccountName; grants: Grant[]; onApplied(): void }) {
  const { run, inTransaction } = useSession()
  const [kind, setKind] = useState<Kind>('global')
  const [db, setDb] = useState('')
  const [table, setTable] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const databases = useNames(kind === 'global' ? null : 'SHOW DATABASES')
  const tables = useNames(kind === 'table' && db ? `SHOW TABLES FROM ${quoteIdent(db)}` : null)

  const level: GrantLevel | null =
    kind === 'global' ? { kind } : kind === 'database' ? (db ? { kind, db } : null) : db && table ? { kind, db, table } : null
  const before = level ? stateAt(p.grants, level) : { privs: [], grantOption: false }

  // Re-tick from the grants whenever the target level or the grants change.
  const sig = levelKey(level) + '|' + JSON.stringify(p.grants)
  const [seen, setSeen] = useState(sig)
  const [after, setAfter] = useState(before)
  if (seen !== sig) {
    setSeen(sig)
    setAfter(before)
  }

  const shown: Priv[] = level ? privsFor(level) : []
  const changes = level ? grantChanges(p.account, level, before, after) : []
  const sql = changes.join(';\n')

  function toggle(priv: Priv) {
    setAfter((a) => ({ ...a, privs: a.privs.includes(priv) ? a.privs.filter((x) => x !== priv) : [...a.privs, priv] }))
  }
  const allTicked = shown.length > 0 && shown.every((x) => after.privs.includes(x))

  async function apply() {
    if (!sql || busy) return
    setBusy(true)
    try {
      setError(failureText(await run(sql)))
      p.onApplied()
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="grants-editor"
      aria-label="Edit privileges"
      onSubmit={(e) => {
        e.preventDefault()
        void apply()
      }}
    >
      <label>
        Level
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as Kind)
            setTable('')
          }}
        >
          <option value="global">Global</option>
          <option value="database">Database</option>
          <option value="table">Table</option>
        </select>
      </label>
      {kind !== 'global' && (
        <label>
          Database
          <select
            value={db}
            onChange={(e) => {
              setDb(e.target.value)
              setTable('')
            }}
          >
            <option value="">—</option>
            {databases.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </label>
      )}
      {kind === 'table' && (
        <label>
          Table
          <select value={table} onChange={(e) => setTable(e.target.value)}>
            <option value="">—</option>
            {tables.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      {level && (
        <>
          <fieldset className="priv-boxes">
            <legend>Privileges</legend>
            <label>
              <input
                type="checkbox"
                checked={allTicked}
                onChange={() => setAfter((a) => ({ ...a, privs: allTicked ? [] : [...shown] }))}
              />
              All
            </label>
            {shown.map((priv) => (
              <label key={priv}>
                <input type="checkbox" checked={after.privs.includes(priv)} onChange={() => toggle(priv)} />
                {priv}
              </label>
            ))}
            <label>
              <input type="checkbox" checked={after.grantOption} onChange={() => setAfter((a) => ({ ...a, grantOption: !a.grantOption }))} />
              GRANT OPTION
            </label>
          </fieldset>
          {sql && <pre className="sql-preview" aria-label="SQL preview">{sql}</pre>}
        </>
      )}
      {inTransaction && <p className="muted">This commits the open transaction first.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={!sql || busy}>Apply</button>
    </form>
  )
}
