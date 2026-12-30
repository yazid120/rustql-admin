export type Cell = string | number | null
export type RowsResult = { sql: string; kind: 'rows'; columns: string[]; rows: Cell[][] }
export type OkResult = { sql: string; kind: 'ok'; affectedRows: number; insertId: number }
export type StatementResult = RowsResult | OkResult
export interface SqlFailure { sql: string; code: number; sqlState: string; message: string }
export interface QueryResponse { results: StatementResult[]; error: SqlFailure | null; inTransaction: boolean; database: string | null }
export interface SessionInfo {
  database: string | null
  server: string
  inTransaction: boolean
  user: string
  accountUser: string
  accountHost: string
}
export interface UserRef { user: string; host: string }
export type UsersResponse = { users: UserRef[] } | { error: SqlFailure }
export interface ConnectRequest { host: string; port: number; user: string; password: string }
export type ApiErrorKind = 'none' | 'expired' | 'lost' | 'connect' | 'forbidden' | 'bad-request'
export interface ApiErrorBody { error: { kind: ApiErrorKind; message: string } }
