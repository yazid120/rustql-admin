import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError } from '../api.ts'
import { useSession } from '../session.tsx'
import { alterPassword, createUser, dropUser, renameUser, validUser } from '../sql/users.ts'
import type { AccountName, Host } from '../sql/users.ts'
import { failureText } from '../failure.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { Button, DialogShell, Message, SqlPreview, inputClass, labelClass } from './ui.tsx'

const USER_PROBLEM = 'User must be 1-32 characters.'
const MISMATCH = "Passwords don't match."

/** Session errors are handled by the session; anything else is returned for the dialog to show. */
function otherError(e: unknown): string | null {
  if (e instanceof ApiError) return null
  return e instanceof Error ? e.message : String(e)
}

interface Done {
  onDone(changedSelf: boolean): void
  onCancel(): void
}

function useIsSelf() {
  const { info } = useSession()
  return (a: AccountName) => a.user === info.accountUser && a.host === info.accountHost
}

/** The shared dialog shell: title, fields, preview, transaction note, engine error, Run. */
function FormDialog(p: {
  title: string
  preview: string
  children: ReactNode
  problem: string | null
  /** Runs the real statement; returns the engine error text, if any. */
  send(): Promise<string | null>
  onSuccess(): void
  onCancel(): void
}) {
  const { inTransaction } = useSession()
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLDivElement>(null)
  useEffect(() => first.current?.querySelector('input')?.focus(), [])

  async function submit() {
    setShown(true)
    if (p.problem || busy) return
    setBusy(true)
    try {
      const err = await p.send()
      setError(err)
      if (!err) p.onSuccess()
    } catch (e) {
      const shown = otherError(e)
      if (shown !== null) setError(shown)
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell titleId="account-title" title={p.title} onCancel={p.onCancel}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div ref={first} className="flex flex-col gap-3">{p.children}</div>
        {inTransaction && <Message tone="warning">This commits the open transaction first.</Message>}
        <SqlPreview aria-label="SQL preview">{p.preview}</SqlPreview>
        {shown && p.problem && <Message tone="error" role="alert">{p.problem}</Message>}
        {error && <Message tone="error" role="alert">{error}</Message>}
        <div className="flex justify-end gap-2">
          <Button onClick={p.onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>Run</Button>
        </div>
      </form>
    </DialogShell>
  )
}

function HostSelect(p: { value: Host; onChange(h: Host): void }) {
  return (
    <label className={labelClass}>
      Host
      <select className={inputClass} value={p.value} onChange={(e) => p.onChange(e.target.value as Host)}>
        <option value="%">%</option>
        <option value="localhost">localhost</option>
      </select>
    </label>
  )
}

function PasswordFields(p: { password: string; repeat: string; setPassword(v: string): void; setRepeat(v: string): void }) {
  return (
    <>
      <label className={labelClass}>
        Password
        <input className={inputClass} type="password" value={p.password} onChange={(e) => p.setPassword(e.target.value)} autoComplete="new-password" />
      </label>
      <label className={labelClass}>
        Confirm password
        <input className={inputClass} type="password" value={p.repeat} onChange={(e) => p.setRepeat(e.target.value)} autoComplete="new-password" />
      </label>
    </>
  )
}

export function NewUserDialog(p: Done & { onCreated?(a: AccountName): void }) {
  const { run } = useSession()
  const [user, setUser] = useState('')
  const [host, setHost] = useState<Host>('%')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const account = { user, host }
  const problem = !validUser(user) ? USER_PROBLEM : password !== repeat ? MISMATCH : null
  return (
    <FormDialog
      title="New user"
      preview={createUser(account, password, { mask: true })}
      problem={problem}
      send={async () => failureText(await run(createUser(account, password)))}
      onSuccess={() => {
        p.onCreated?.(account)
        // a new account is never the session's own, so changedSelf is false
        p.onDone(false)
      }}
      onCancel={p.onCancel}
    >
      <label className={labelClass}>
        User
        <input className={inputClass} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" />
      </label>
      <HostSelect value={host} onChange={setHost} />
      <PasswordFields password={password} repeat={repeat} setPassword={setPassword} setRepeat={setRepeat} />
    </FormDialog>
  )
}

export function RenameUserDialog(p: Done & { account: AccountName; onRenamed?(to: AccountName): void }) {
  const { run } = useSession()
  const isSelf = useIsSelf()
  const [user, setUser] = useState(p.account.user)
  const [host, setHost] = useState<Host>(p.account.host === 'localhost' ? 'localhost' : '%')
  const to = { user, host }
  return (
    <FormDialog
      title={`Rename ${p.account.user}@${p.account.host}`}
      preview={renameUser(p.account, to)}
      problem={validUser(user) ? null : USER_PROBLEM}
      send={async () => failureText(await run(renameUser(p.account, to)))}
      onSuccess={() => {
        p.onRenamed?.(to)
        p.onDone(isSelf(p.account))
      }}
      onCancel={p.onCancel}
    >
      <label className={labelClass}>
        New user
        <input className={inputClass} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" />
      </label>
      <HostSelect value={host} onChange={setHost} />
    </FormDialog>
  )
}

export function PasswordDialog(p: Done & { account: AccountName }) {
  const { run } = useSession()
  const isSelf = useIsSelf()
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  return (
    <FormDialog
      title={`Change password for ${p.account.user}@${p.account.host}`}
      preview={alterPassword(p.account, password, { mask: true })}
      problem={password !== repeat ? MISMATCH : null}
      send={async () => failureText(await run(alterPassword(p.account, password)))}
      onSuccess={() => p.onDone(isSelf(p.account))}
      onCancel={p.onCancel}
    >
      <PasswordFields password={password} repeat={repeat} setPassword={setPassword} setRepeat={setRepeat} />
    </FormDialog>
  )
}

export function DropUserDialog(p: Done & { account: AccountName }) {
  const { run, inTransaction } = useSession()
  const isSelf = useIsSelf()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = `${p.account.user}@${p.account.host}`

  async function confirm() {
    if (busy) return
    setBusy(true)
    try {
      const err = failureText(await run(dropUser(p.account)))
      setError(err)
      if (!err) p.onDone(isSelf(p.account))
    } catch (e) {
      const shown = otherError(e)
      if (shown !== null) setError(shown)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      title={`Drop ${name}`}
      sql={dropUser(p.account)}
      warning={`This drops the account ${name} and all its privileges.`}
      extraWarning={isSelf(p.account) ? 'This is the account you are logged in as.' : undefined}
      note={inTransaction ? 'This commits the open transaction first.' : undefined}
      error={error}
      confirmText={name}
      confirmLabel="Drop"
      onConfirm={() => void confirm()}
      onCancel={p.onCancel}
    />
  )
}
