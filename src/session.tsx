import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError } from './api.ts'
import type { Api } from './api.ts'
import type { QueryResponse, SessionInfo, SqlFailure, UsersResponse } from '../shared/api.ts'
import { selectDatabaseSql } from './sql/build.ts'

export type View =
  | { kind: 'table'; table: string; tab: 'browse' | 'structure' | 'sql' }
  | { kind: 'new-table' }
  | { kind: 'sql' }
  | { kind: 'databases' }
  | { kind: 'database'; name: string }
  | { kind: 'users' }
  | { kind: 'user'; user: string; host: string }

export type EndReason = 'none' | 'expired' | 'disconnected' | 'account-changed'

export interface SessionValue {
  info: SessionInfo
  inTransaction: boolean
  /** The current database, or null. Follows every response. */
  database: string | null
  /** Runs USE; returns the failure, if any. */
  switchDatabase(name: string): Promise<SqlFailure | null>
  /** Runs SQL. Tracks transaction and schema changes; rethrows failures. */
  run(sql: string): Promise<QueryResponse>
  /** Lists accounts (read-only route). */
  users(): Promise<UsersResponse>
  schemaVersion: number
  lost: boolean
  reconnect(): Promise<void>
  disconnect(): Promise<void>
  /** Disconnects, then ends the session with the given reason. */
  endSession(reason: EndReason): Promise<void>
}

const Ctx = createContext<SessionValue | null>(null)

// oxlint-disable-next-line react/only-export-components -- the plan puts the hook beside its provider
export function useSession(): SessionValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSession outside SessionProvider')
  return v
}

// leading whitespace and comments (-- , #, /* */) may come before the keyword
const SCHEMA_CHANGE = /^(?:\s|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(?:CREATE|DROP|RENAME|ALTER\s+TABLE)\b/i

interface Db {
  name: string | null
  moves: number
}

function moveTo(cur: Db, name: string | null): Db {
  return cur.name === name ? cur : { name, moves: cur.moves + 1 }
}

export function SessionProvider(p: {
  api: Api
  info: SessionInfo
  onEnded(reason: EndReason): void
  children: ReactNode
}) {
  const { api, info } = p
  const [inTransaction, setInTransaction] = useState(info.inTransaction)
  const [schemaVersion, setSchemaVersion] = useState(0)
  // `moves` counts database changes; they refresh the sidebar like schema changes do
  const [db, setDb] = useState({ name: info.database, moves: 0 })
  const [lost, setLost] = useState(false)
  const onEnded = useRef(p.onEnded)
  useEffect(() => {
    onEnded.current = p.onEnded
  })

  // Every API call goes through here: a lost or ended session is recorded, the error rethrown.
  const guard = useCallback(async <T,>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call()
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.kind === 'lost') setLost(true)
        else if (e.kind === 'none' || e.kind === 'expired') onEnded.current(e.kind)
      }
      throw e
    }
  }, [])

  const run = useCallback(
    async (sql: string) => {
      const res = await guard(() => api.query(sql))
      setInTransaction(res.inTransaction)
      const executed = res.results.map((r) => r.sql)
      if (res.error) executed.push(res.error.sql)
      setDb((cur) => moveTo(cur, res.database))
      if (executed.some((s) => SCHEMA_CHANGE.test(s))) setSchemaVersion((v) => v + 1)
      return res
    },
    [api, guard],
  )

  const reconnect = useCallback(async () => {
    try {
      const next = await api.reconnect()
      setLost(false)
      setInTransaction(next.inTransaction)
      setDb((cur) => moveTo(cur, next.database))
      setSchemaVersion((v) => v + 1)
    } catch (e) {
      if (e instanceof ApiError && (e.kind === 'none' || e.kind === 'expired')) onEnded.current(e.kind)
      // a failed reconnect leaves the lost banner up
    }
  }, [api])

  const endSession = useCallback(
    async (reason: EndReason) => {
      try {
        await api.disconnect()
      } catch {
        // the browser session ends either way; the backend drops the idle session on its own
      } finally {
        onEnded.current(reason)
      }
    },
    [api],
  )

  const disconnect = useCallback(() => endSession('disconnected'), [endSession])

  const switchDatabase = useCallback(
    (name: string) => run(selectDatabaseSql(name)).then((res) => res.error),
    [run],
  )

  const { name: database, moves } = db
  const version = schemaVersion + moves
  const users = useCallback(() => guard(() => api.users()), [api, guard])
  const value = useMemo(
    () => ({ info, users, inTransaction, database, switchDatabase, run, schemaVersion: version, lost, reconnect, disconnect, endSession }),
    [info, users, inTransaction, database, switchDatabase, run, version, lost, reconnect, disconnect, endSession],
  )
  return <Ctx.Provider value={value}>{p.children}</Ctx.Provider>
}
