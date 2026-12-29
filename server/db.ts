import mysql from 'mysql2'
import type { Cell, ConnectRequest } from '../shared/api.ts'
import { quoteIdent } from '../src/sql/quote.ts'

export type RawResult =
  | { kind: 'rows'; columns: string[]; rows: Cell[][] }
  | { kind: 'ok'; affectedRows: number; insertId: number }

export interface DbConn {
  query(sql: string): Promise<RawResult>
  inTransaction(): boolean
  onLost(cb: () => void): void
  close(): Promise<void>
}

export class SqlError extends Error {
  declare code: number
  declare sqlState: string
  constructor(code: number, sqlState: string, message: string) {
    super(message)
    this.name = 'SqlError'
    this.code = code
    this.sqlState = sqlState
  }
}

export class LostConnection extends Error {
  constructor(message = 'Lost connection to RustQL') {
    super(message)
    this.name = 'LostConnection'
  }
}

export class ConnectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConnectError'
  }
}

const UNREACHABLE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH'])
const SERVER_STATUS_IN_TRANS = 1

interface MysqlErr {
  code?: string
  errno?: number
  sqlState?: string
  sqlMessage?: string
  fatal?: boolean
  message?: string
}

function toSqlError(e: MysqlErr): SqlError | null {
  if (typeof e.errno === 'number' && typeof e.sqlState === 'string' && e.sqlState !== '') {
    return new SqlError(e.errno, e.sqlState, e.sqlMessage ?? e.message ?? '')
  }
  return null
}

function isLost(e: MysqlErr): boolean {
  return e.fatal === true || e.code === 'PROTOCOL_CONNECTION_LOST'
}

function wrap(raw: mysql.Connection): DbConn {
  const lostCbs: Array<() => void> = []
  let lost = false
  const markLost = () => {
    if (lost) return
    lost = true
    for (const cb of lostCbs) cb()
  }
  // Without a listener, a fatal connection error would be an unhandled 'error' event.
  raw.on('error', (e: MysqlErr) => {
    if (isLost(e)) markLost()
  })

  return {
    query(sql) {
      return new Promise<RawResult>((resolve, reject) => {
        raw.query({ sql, rowsAsArray: true }, (err: MysqlErr | null, result: unknown, fields: unknown) => {
          if (err) {
            const sqlErr = isLost(err) ? null : toSqlError(err)
            if (sqlErr) return reject(sqlErr)
            if (isLost(err)) markLost()
            return reject(new LostConnection())
          }
          if (Array.isArray(fields)) {
            const columns = (fields as Array<{ name: string }>).map((f) => f.name)
            return resolve({ kind: 'rows', columns, rows: result as Cell[][] })
          }
          const ok = result as { affectedRows?: number; insertId?: number }
          resolve({ kind: 'ok', affectedRows: Number(ok.affectedRows ?? 0), insertId: Number(ok.insertId ?? 0) })
        })
      })
    },
    inTransaction() {
      const status = (raw as unknown as { serverStatus?: number }).serverStatus ?? 0
      return (status & SERVER_STATUS_IN_TRANS) !== 0
    },
    onLost(cb) {
      lostCbs.push(cb)
    },
    close() {
      return new Promise<void>((resolve) => {
        raw.end(() => resolve())
      })
    },
  }
}

export async function connectMysql(c: ConnectRequest): Promise<{ conn: DbConn; database: string }> {
  const raw = mysql.createConnection({
    host: c.host,
    port: c.port,
    user: c.user,
    password: c.password,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    rowsAsArray: true,
    multipleStatements: false,
    connectTimeout: 5000,
  })

  try {
    await new Promise<void>((resolve, reject) => {
      raw.connect((err: MysqlErr | null) => (err ? reject(err) : resolve()))
    })
  } catch (e) {
    raw.destroy()
    const err = e as MysqlErr
    if (err.code !== undefined && UNREACHABLE.has(err.code)) {
      throw new ConnectError(`Can't reach ${c.host}:${c.port}. Is the RustQL server running?`)
    }
    throw toSqlError(err) ?? new ConnectError(err.message ?? 'Connection failed')
  }

  const conn = wrap(raw)
  try {
    const dbs = await conn.query('SHOW DATABASES')
    const name = dbs.kind === 'rows' ? dbs.rows[0]?.[0] : null
    if (typeof name !== 'string') throw new ConnectError('RustQL reported no database')
    await conn.query(`USE ${quoteIdent(name)}`)
    return { conn, database: name }
  } catch (e) {
    await conn.close()
    throw e
  }
}
