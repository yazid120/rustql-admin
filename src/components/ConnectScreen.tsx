import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ConnectRequest } from '../../shared/api.ts'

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
    <main className="connect">
      <form className="card connect-card" onSubmit={submit}>
        <h1 className="logo">⬡ RustQL Admin</h1>
        {p.notice && <p className="notice" role="status">{p.notice}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <label>Host<input value={host} onChange={(e) => setHost(e.target.value)} /></label>
        <label>Port<input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} /></label>
        <label>User<input value={user} onChange={(e) => setUser(e.target.value)} /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button type="submit" className="btn-primary" disabled={busy}>Connect</button>
      </form>
    </main>
  )
}
