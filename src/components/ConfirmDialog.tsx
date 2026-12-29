import { useEffect, useRef } from 'react'

export function ConfirmDialog(p: {
  title: string
  sql: string
  warning?: string
  error?: string | null
  confirmLabel: string
  onConfirm(): void
  onCancel(): void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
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
        <pre className="sql-preview">{p.sql}</pre>
        {p.error && <p className="error" role="alert">{p.error}</p>}
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} onClick={p.onCancel}>Cancel</button>
          <button type="button" className="btn-primary" onClick={p.onConfirm}>{p.confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
