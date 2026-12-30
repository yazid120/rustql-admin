import { useEffect, useState } from 'react'
import { ApiError } from '../api.ts'
import { useSession } from '../session.tsx'
import { failureMessage, failureText } from '../failure.ts'
import { quoteIdent } from '../sql/quote.ts'
import { grantChanges, privsFor } from '../sql/users.ts'
import type { AccountName, Grant, GrantLevel, Priv } from '../sql/users.ts'
import { levelKey, stateAt } from '../sql/grantLevels.ts'
import { Button, Message, SqlPreview, cardClass, checkLabelClass, inputClass, labelClass } from './ui.tsx'

type Kind = GrantLevel['kind']

function useNames(sql: string | null): { list: string[]; error: string | null } {
  const { run } = useSession()
  const [got, setGot] = useState<{ sql: string; list: string[]; error: string | null } | null>(null)
  useEffect(() => {
    if (!sql) return
    let cancelled = false
    run(sql)
      .then((res) => {
        if (cancelled) return
        const first = res.results[0]
        if (first?.kind === 'rows') setGot({ sql, list: first.rows.map((r) => String(r[0])), error: null })
        else setGot({ sql, list: [], error: res.error ? failureMessage(res.error) : null })
      })
      .catch((e: unknown) => {
        if (!cancelled) setGot({ sql, list: [], error: e instanceof Error ? e.message : String(e) })
      })
    return () => {
      cancelled = true
    }
  }, [sql, run])
  return got && got.sql === sql ? got : { list: [], error: null }
}

export function GrantsEditor(p: { account: AccountName; grants: Grant[]; onApplied(): void }) {
  const { run, inTransaction } = useSession()
  const [kind, setKind] = useState<Kind>('global')
  const [db, setDb] = useState('')
  const [table, setTable] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resets, setResets] = useState(0)

  const dbNames = useNames(kind === 'global' ? null : 'SHOW DATABASES')
  const tableNames = useNames(kind === 'table' && db ? `SHOW TABLES FROM ${quoteIdent(db)}` : null)

  const databases = dbNames.list
  const tables = tableNames.list
  const pickerError = tableNames.error ?? dbNames.error
  const level: GrantLevel | null =
    kind === 'global' ? { kind } : kind === 'database' ? (db ? { kind, db } : null) : db && table ? { kind, db, table } : null
  const before = level ? stateAt(p.grants, level) : { privs: [], grantOption: false }

  // Re-tick from the grants whenever the target level or the grants change.
  const sig = levelKey(level) + '|' + JSON.stringify(p.grants) + '|' + resets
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
      setResets((n) => n + 1)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={`${cardClass} flex flex-col items-start gap-4 *:max-w-full`}
      aria-label="Edit privileges"
      onSubmit={(e) => {
        e.preventDefault()
        void apply()
      }}
    >
      <label className={labelClass}>
        Level
        <select className={inputClass}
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
        <label className={labelClass}>
          Database
          <select className={inputClass}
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
        <label className={labelClass}>
          Table
          <select className={inputClass} value={table} onChange={(e) => setTable(e.target.value)}>
            <option value="">—</option>
            {tables.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      {level && (
        <>
          <fieldset className="grid w-full grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
            <legend className="mb-2 text-sm font-medium">Privileges</legend>
            <label className={checkLabelClass}>
              <input
                type="checkbox"
                checked={allTicked}
                onChange={() => setAfter((a) => ({ ...a, privs: allTicked ? [] : [...shown] }))}
              />
              All
            </label>
            {shown.map((priv) => (
              <label className={checkLabelClass} key={priv}>
                <input type="checkbox" checked={after.privs.includes(priv)} onChange={() => toggle(priv)} />
                {priv}
              </label>
            ))}
            <label className={checkLabelClass}>
              <input type="checkbox" checked={after.grantOption} onChange={() => setAfter((a) => ({ ...a, grantOption: !a.grantOption }))} />
              GRANT OPTION
            </label>
          </fieldset>
          {sql && <SqlPreview aria-label="SQL preview">{sql}</SqlPreview>}
        </>
      )}
      {pickerError && <Message tone="error" role="alert">{pickerError}</Message>}
      {inTransaction && <Message tone="note">This commits the open transaction first.</Message>}
      {error && <Message tone="error" role="alert">{error}</Message>}
      <Button type="submit" variant="primary" disabled={!sql || busy}>Apply</Button>
    </form>
  )
}
