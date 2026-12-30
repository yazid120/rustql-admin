import { ApiError } from '../api.ts'
import type { Api } from '../api.ts'
import type { Cell, OkResult, QueryResponse, RowsResult, SessionInfo, SqlFailure, StatementResult, UsersResponse } from '../../shared/api.ts'

type Handlers = Partial<{
  session: Api['session']
  connect: Api['connect']
  reconnect: Api['reconnect']
  disconnect: Api["disconnect"]
  query: (sql: string) => QueryResponse | Promise<QueryResponse>
  users: Api['users']
}>

const DEFAULT_INFO: SessionInfo = { database: 'demo',
  server: '127.0.0.1:3307',
  inTransaction: false,
  user: 'root',
  accountUser: 'root',
  accountHost: '%',
}

/** A fake Api for component tests. `sent` records every SQL text passed to query(). */
export function fakeApi(h: Handlers): Api & { sent: string[] } {
  const sent: string[] = []
  return {
    sent,
    session: h.session ?? (() => Promise.reject(new ApiError('none', 'No session'))),
    connect: h.connect ?? (() => Promise.resolve(DEFAULT_INFO)),
    reconnect: h.reconnect ?? (() => Promise.resolve(DEFAULT_INFO)),
    disconnect: h.disconnect ?? (() => Promise.resolve()),
    users: h.users ?? (() => Promise.resolve<UsersResponse>({ users: [] })),
    query: async (sql) => {
      sent.push(sql)
      return h.query ? h.query(sql) : response([])
    },
  }
}

export function rowsResult(sql: string, columns: string[], rows: Cell[][]): RowsResult {
  return { sql, kind: 'rows', columns, rows }
}

export function okResult(sql: string, affectedRows: number, insertId = 0): OkResult {
  return { sql, kind: 'ok', affectedRows, insertId }
}

export function response(
  results: StatementResult[],
  opts: { error?: SqlFailure; inTransaction?: boolean; database?: string | null } = {},
): QueryResponse {
  return { results, error: opts.error ?? null, inTransaction: opts.inTransaction ?? false, database: opts.database === undefined ? 'demo' : opts.database }
}
