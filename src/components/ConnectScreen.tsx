import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ConnectRequest } from '../../shared/api.ts'
import { Button, Message, inputClass, labelClass } from './ui.tsx'

export function ConnectScreen(p: {
  notice?: string
  onConnect(r: ConnectRequest): Promise<string | null>
}) {
  const [host, setHost] = useState('127.0.0.1')
  const [port, setPort] = useState('3307')
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const err = await p.onConnect({ host, port: Number(port), user, password })
    setBusy(false)
    if (err) setError(err)
  }

  return (
    <main className="flex min-h-dvh items-start justify-center bg-surface px-4 py-10 sm:pt-24">
      <form className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-line bg-white p-6 shadow-sm" onSubmit={submit}>
        <h1 className="text-xl font-bold text-accent">⬡ RustQL Admin</h1>
        {p.notice && <Message tone="note" role="status">{p.notice}</Message>}
        {error && <Message tone="error" role="alert">{error}</Message>}
        <label className={labelClass}>Host<input className={inputClass} value={host} onChange={(e) => setHost(e.target.value)} /></label>
        <label className={labelClass}>Port<input className={inputClass} value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} /></label>
        <label className={labelClass}>User<input className={inputClass} value={user} onChange={(e) => setUser(e.target.value)} /></label>
        <label className={labelClass}>Password<input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>Connect</Button>
      </form>
    </main>
  )
}
