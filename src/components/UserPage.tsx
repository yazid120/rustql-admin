import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'
import { parseGrants, showGrants } from '../sql/users.ts'
import type { AccountName, Grant } from '../sql/users.ts'
import { failureText } from '../failure.ts'
import { DropUserDialog, PasswordDialog, RenameUserDialog } from './AccountDialogs.tsx'
import { GrantsEditor } from './GrantsEditor.tsx'

type Dialog = 'rename' | 'password' | 'drop'

export function UserPage(p: { user: string; host: string; onOpen(v: View): void }) {
  const { run, endSession } = useSession()
  const account: AccountName = useMemo(() => ({ user: p.user, host: p.host }), [p.user, p.host])
  const [lines, setLines] = useState<string[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState<Dialog | null>(null)

  useEffect(() => {
    let cancelled = false
    run(showGrants(account))
      .then((res) => {
        if (cancelled) return
        const first = res.results[0]
        if (first?.kind === 'rows') {
          setLines(first.rows.map((r) => String(r[0])))
          setMessage(null)
        } else {
          setLines([])
          setMessage(failureText(res))
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setMessage(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [run, account, reload])

  const onApplied = useCallback(() => setReload((n) => n + 1), [])
  const grants: Grant[] = parseGrants(lines).grants

  function done(changedSelf: boolean, then?: () => void) {
    setDialog(null)
    if (changedSelf) {
      void endSession('account-changed')
      return
    }
    then?.()
  }

  return (
    <div className="user-page">
      <h2>{account.user}@{account.host}</h2>
      <p className="row-actions">
        <button type="button" onClick={() => setDialog('rename')}>Rename</button>
        <button type="button" onClick={() => setDialog('password')}>Change password</button>
        <button type="button" onClick={() => setDialog('drop')}>Drop</button>
      </p>
      {message && <p className="error" role="alert">{message}</p>}
      <pre className="grants-lines">{lines.join('\n')}</pre>
      <GrantsEditor account={account} grants={grants} onApplied={onApplied} />

      {dialog === 'rename' && (
        <RenameUserDialog
          account={account}
          onRenamed={(to) => p.onOpen({ kind: 'user', user: to.user, host: to.host })}
          onCancel={() => setDialog(null)}
          onDone={(self) => done(self)}
        />
      )}
      {dialog === 'password' && <PasswordDialog account={account} onCancel={() => setDialog(null)} onDone={(self) => done(self)} />}
      {dialog === 'drop' && (
        <DropUserDialog
          account={account}
          onCancel={() => setDialog(null)}
          onDone={(self) => done(self, () => p.onOpen({ kind: 'users' }))}
        />
      )}
    </div>
  )
}
