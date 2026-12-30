import { useState } from 'react'
import { useSession } from '../session.tsx'
import { failureText } from './BrowseTab.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'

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
    <header className="app-header">
      <span className="logo">⬡ RustQL Admin</span>
      <span className="muted conn">{s.info.accountUser}@{s.info.accountHost} · {s.database ?? 'no database'} @ {s.info.server}</span>
      <span className="spacer" />
      {s.inTransaction && (
        <span className="tx">
          <span className="badge">Transaction open</span>
          <button type="button" onClick={tx('COMMIT')}>Commit</button>
          <button type="button" onClick={tx('ROLLBACK')}>Rollback</button>
        </span>
      )}
      {txError && <span className="error" role="alert">{txError}</span>}
      <button
        type="button"
        onClick={() => (s.inTransaction ? setConfirming(true) : void s.disconnect())}
      >
        Disconnect
      </button>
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
