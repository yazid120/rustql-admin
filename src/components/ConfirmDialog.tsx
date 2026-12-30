import { useEffect, useRef, useState } from 'react'

export function ConfirmDialog(p: {
  title: string
  sql: string
  warning?: string
  note?: string
  /** A second warning line. */
  extraWarning?: string
  /** When set, the confirm button stays disabled until this exact text is typed. */
  confirmText?: string
  error?: string | null
  confirmLabel: string
  onConfirm(): void
  onCancel(): void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [typed, setTyped] = useState('')
  useEffect(() => cancelRef.current?.focus(), [])
  return (
    <div className="backdrop">
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') p.onCancel()
        }}
      >
        <h2 id="confirm-title">{p.title}</h2>
        {p.warning && <p className="warning">{p.warning}</p>}
        {p.extraWarning && <p className="warning">{p.extraWarning}</p>}
        {p.note && <p className="warning">{p.note}</p>}
        <pre className="sql-preview">{p.sql}</pre>
        {p.confirmText !== undefined && (
          <label>
            Type {p.confirmText} to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
        )}
        {p.error && <p className="error" role="alert">{p.error}</p>}
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} onClick={p.onCancel}>Cancel</button>
          <button type="button" className="btn-primary" disabled={p.confirmText !== undefined && typed !== p.confirmText} onClick={p.onConfirm}>{p.confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
