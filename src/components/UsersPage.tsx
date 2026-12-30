import { useEffect, useState } from 'react'
import type { UserRef } from '../../shared/api.ts'
import { useSession } from '../session.tsx'
import type { View } from '../session.tsx'
import { parseGrants, showGrants, summarize } from '../sql/users.ts'
import { DropUserDialog, NewUserDialog, PasswordDialog, RenameUserDialog } from './AccountDialogs.tsx'
import { failureMessage, failureText } from '../failure.ts'
import { TableFrame, Td, Th } from './DataTable.tsx'
import { Button, Message } from './ui.tsx'

interface Summary {
  text: string
  title?: string
}
type Dialog =
  | { kind: 'new' }
  | { kind: 'rename' | 'password' | 'drop'; account: UserRef }
const key = (u: UserRef) => `${u.user}@${u.host}`

export function UsersPage(p: { onOpen(v: View): void }) {
  const { run, users, endSession } = useSession()
  const [list, setList] = useState<UserRef[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [summaries, setSummaries] = useState<Record<string, Summary>>({})
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const res = await users()
      if (cancelled) return
      if ('error' in res) {
        setList(null)
        setMessage(failureMessage(res.error))
        return
      }
      setMessage(null)
      setList(res.users)
      for (const u of res.users) {
        let s: Summary
        try {
          const r = await run(showGrants(u))
          const first = r.results[0]
          s =
            first?.kind === 'rows'
              ? { text: summarize(parseGrants(first.rows.map((row) => String(row[0]))).grants) }
              : { text: '—', title: failureText(r) ?? undefined }
        } catch (e) {
          s = { text: '—', title: e instanceof Error ? e.message : String(e) }
        }
        if (cancelled) return
        setSummaries((cur) => ({ ...cur, [key(u)]: s }))
      }
    })().catch((e: unknown) => {
      if (!cancelled) setMessage(e instanceof Error ? e.message : String(e))
    })
    return () => {
      cancelled = true
    }
  }, [users, run, reload])

  function done(changedSelf: boolean, then?: () => void) {
    setDialog(null)
    if (changedSelf) {
      void endSession('account-changed')
      return
    }
    setSummaries({})
    setReload((n) => n + 1)
    then?.()
  }

  return (
    <div className="flex flex-col gap-3">
      <p>
        <Button variant="primary" onClick={() => setDialog({ kind: 'new' })}>New user</Button>
      </p>
      {message && <Message tone="error" role="alert">{message}</Message>}
      {list && (
        <TableFrame>
          <thead>
            <tr>
              <Th>User</Th>
              <Th>Host</Th>
              <Th>Privileges</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => {
              const s = summaries[key(u)]
              return (
                <tr key={key(u)}>
                  <Td>
                    <Button variant="link" className="font-semibold" onClick={() => p.onOpen({ kind: 'user', user: u.user, host: u.host })}>{u.user}</Button>
                  </Td>
                  <Td>{u.host}</Td>
                  <Td>{s ? <span title={s.title}>{s.text}</span> : ''}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" onClick={() => setDialog({ kind: 'rename', account: u })}>Rename</Button>
                      <Button size="sm" onClick={() => setDialog({ kind: 'password', account: u })}>Change password</Button>
                      <Button size="sm" variant="danger" onClick={() => setDialog({ kind: 'drop', account: u })}>Drop</Button>
                    </div>
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </TableFrame>
      )}

      {dialog?.kind === 'new' && (
        <NewUserDialog onCancel={() => setDialog(null)} onDone={() => done(false)} onCreated={(a) => p.onOpen({ kind: 'user', user: a.user, host: a.host })} />
      )}
      {dialog?.kind === 'rename' && (
        <RenameUserDialog account={dialog.account} onCancel={() => setDialog(null)} onDone={(self) => done(self)} />
      )}
      {dialog?.kind === 'password' && (
        <PasswordDialog account={dialog.account} onCancel={() => setDialog(null)} onDone={(self) => done(self)} />
      )}
      {dialog?.kind === 'drop' && (
        <DropUserDialog account={dialog.account} onCancel={() => setDialog(null)} onDone={(self) => done(self)} />
      )}
    </div>
  )
}
