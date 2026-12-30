import { useEffect, useRef, useState } from 'react'
import { Button, DialogShell, Message, SqlPreview, inputClass, labelClass } from './ui.tsx'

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
  /** Colour of the confirm button; danger unless the action only adds something. */
  tone?: 'primary' | 'danger'
  onConfirm(): void
  onCancel(): void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [typed, setTyped] = useState('')
  useEffect(() => cancelRef.current?.focus(), [])
  return (
    <DialogShell titleId="confirm-title" title={p.title} onCancel={p.onCancel}>
      {p.warning && <Message tone="warning">{p.warning}</Message>}
      {p.extraWarning && <Message tone="warning">{p.extraWarning}</Message>}
      {p.note && <Message tone="warning">{p.note}</Message>}
      <SqlPreview className="shrink-0">{p.sql}</SqlPreview>
      {p.confirmText !== undefined && (
        <label className={labelClass}>
          <span className="wrap-anywhere">Type {p.confirmText} to confirm</span>
          <input className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </label>
      )}
      {p.error && <Message tone="error" role="alert">{p.error}</Message>}
      <div className="flex justify-end gap-2">
        <Button ref={cancelRef} onClick={p.onCancel}>Cancel</Button>
        <Button variant={p.tone ?? 'danger'} disabled={p.confirmText !== undefined && typed !== p.confirmText} onClick={p.onConfirm}>{p.confirmLabel}</Button>
      </div>
    </DialogShell>
  )
}
