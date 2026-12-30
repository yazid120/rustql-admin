import { useCallback, useEffect, useState } from 'react'
import { ApiError } from './api.ts'
import type { Api } from './api.ts'
import { ConnectScreen } from './components/ConnectScreen.tsx'
import { Workspace } from './components/Workspace.tsx'
import { SessionProvider } from './session.tsx'
import type { EndReason } from './session.tsx'
import type { ConnectRequest, SessionInfo } from '../shared/api.ts'

const EXPIRED = 'Your session ended after 30 minutes idle; any open transaction was rolled back.'

const ACCOUNT_CHANGED = 'Your account changed; log in again.'

type Phase = { kind: 'loading' } | { kind: 'connect'; notice?: string } | { kind: 'ready'; info: SessionInfo }

export function App({ api }: { api: Api }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })

  const ended = useCallback((reason: EndReason) => {
    setPhase({ kind: 'connect', notice: reason === 'expired' ? EXPIRED : reason === 'account-changed' ? ACCOUNT_CHANGED : undefined })
  }, [])

  useEffect(() => {
    let cancelled = false
    api.session().then(
      (info) => !cancelled && setPhase({ kind: 'ready', info }),
      (e: unknown) => {
        if (!cancelled) ended(e instanceof ApiError && e.kind === 'expired' ? 'expired' : 'none')
      },
    )
    return () => {
      cancelled = true
    }
  }, [api, ended])

  const connect = async (r: ConnectRequest): Promise<string | null> => {
    try {
      setPhase({ kind: 'ready', info: await api.connect(r) })
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }

  if (phase.kind === 'loading') return null
  if (phase.kind === 'connect') return <ConnectScreen notice={phase.notice} onConnect={connect} />
  return (
    <SessionProvider api={api} info={phase.info} onEnded={ended}>
      <Workspace />
    </SessionProvider>
  )
}
