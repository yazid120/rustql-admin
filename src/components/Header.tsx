import { useState } from 'react'
import { useSession } from '../session.tsx'
import { failureText } from '../failure.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { Button, Message } from './ui.tsx'

export function Header() {
  const s = useSession()
  const [confirming, setConfirming] = useState(false)

  const [txError, setTxError] = useState<string | null>(null)

  const tx = (sql: 'COMMIT' | 'ROLLBACK') => () => {
    s.run(sql)
      .then((res) => setTxError(failureText(res)))
      .catch(() => {}) // session-level failures are surfaced by the session itself
  }

  return (
    <header className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-white px-4 py-2">
      <span className="text-lg font-bold whitespace-nowrap text-accent">⬡ RustQL Admin</span>
      <span className="min-w-0 text-sm wrap-anywhere text-muted">{s.info.accountUser}@{s.info.accountHost} · {s.database ?? 'no database'} @ {s.info.server}</span>
      <span className="flex-1" />
      {s.inTransaction && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[13px] font-semibold text-warn">Transaction open</span>
          <Button size="sm" onClick={tx('COMMIT')}>Commit</Button>
          <Button size="sm" onClick={tx('ROLLBACK')}>Rollback</Button>
        </span>
      )}
      {txError && <Message tone="error" role="alert">{txError}</Message>}
      <Button
        size="sm"
        className="ml-auto"
        onClick={() => (s.inTransaction ? setConfirming(true) : void s.disconnect())}
      >
        Disconnect
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Disconnect"
          sql="ROLLBACK"
          warning="Disconnecting rolls back the open transaction."
          confirmLabel="Disconnect"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void s.disconnect()
          }}
        />
      )}
    </header>
  )
}
