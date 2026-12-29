import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError } from './api.ts'
import type { Api } from './api.ts'
import type { QueryResponse, SessionInfo } from '../shared/api.ts'

export type View =
  | { kind: 'table'; table: string; tab: 'browse' | 'structure' | 'sql' }
  | { kind: 'new-table' }
  | { kind: 'sql' }

export type EndReason = 'none' | 'expired' | 'disconnected'

export interface SessionValue {
  info: SessionInfo
  inTransaction: boolean
  /** Runs SQL. Tracks transaction and schema changes; rethrows failures. */
  run(sql: string): Promise<QueryResponse>
  schemaVersion: number
  lost: boolean
  reconnect(): Promise<void>
  disconnect(): Promise<void>
}

const Ctx = createContext<SessionValue | null>(null)

// oxlint-disable-next-line react/only-export-components -- the plan puts the hook beside its provider
export function useSession(): SessionValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSession outside SessionProvider')
  return v
}

// leading whitespace and comments (-- , #, /* */) may come before the keyword
const SCHEMA_CHANGE = /^(?:\s|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(?:CREATE|DROP)\b/i

export function SessionProvider(p: {
  api: Api
  info: SessionInfo
  onEnded(reason: EndReason): void
  children: ReactNode
}) {
  const { api, info } = p
  const [inTransaction, setInTransaction] = useState(info.inTransaction)
  const [schemaVersion, setSchemaVersion] = useState(0)
  const [lost, setLost] = useState(false)
  const onEnded = useRef(p.onEnded)
  useEffect(() => {
    onEnded.current = p.onEnded
  })

  const run = useCallback(
    async (sql: string) => {
      let res: QueryResponse
      try {
        res = await api.query(sql)
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.kind === 'lost') setLost(true)
          else if (e.kind === 'none' || e.kind === 'expired') onEnded.current(e.kind)
        }
        throw e
      }
      setInTransaction(res.inTransaction)
      const executed = res.results.map((r) => r.sql)
      if (res.error) executed.push(res.error.sql)
      if (executed.some((s) => SCHEMA_CHANGE.test(s))) setSchemaVersion((v) => v + 1)
      return res
    },
    [api],
  )

  const reconnect = useCallback(async () => {
    try {
      const next = await api.reconnect()
      setLost(false)
      setInTransaction(next.inTransaction)
      setSchemaVersion((v) => v + 1)
    } catch (e) {
      if (e instanceof ApiError && (e.kind === 'none' || e.kind === 'expired')) onEnded.current(e.kind)
      // a failed reconnect leaves the lost banner up
    }
  }, [api])

  const disconnect = useCallback(async () => {
    try {
      await api.disconnect()
    } catch {
      // the browser session ends either way; the backend drops the idle session on its own
    } finally {
      onEnded.current('disconnected')
    }
  }, [api])

  const value = useMemo(
    () => ({ info, inTransaction, run, schemaVersion, lost, reconnect, disconnect }),
    [info, inTransaction, run, schemaVersion, lost, reconnect, disconnect],
  )
  return <Ctx.Provider value={value}>{p.children}</Ctx.Provider>
}
