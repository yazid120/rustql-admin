import { randomBytes } from 'node:crypto'
import type { ConnectRequest } from '../shared/api.ts'
import { SqlError, type Account, type Connected, type DbConn } from './db.ts'
import { quoteIdent } from '../src/sql/quote.ts'

export interface Session {
  id: string
  conn: DbConn
  creds: ConnectRequest
  database: string | null
  account: Account
  server: string
  lastUsed: number
  lost: boolean
}

export type Connector = (c: ConnectRequest, database?: string) => Promise<Connected>

const MAX_TOMBSTONES = 1000

export class SessionStore {
  private connect: Connector
  private now: () => number
  private idleMs: number
  private sessions = new Map<string, Session>()
  private tombstones = new Set<string>()

  constructor(opts: { connect: Connector; now?: () => number; idleMs?: number }) {
    this.connect = opts.connect
    this.now = opts.now ?? Date.now
    this.idleMs = opts.idleMs ?? 1_800_000
  }

  async create(creds: ConnectRequest): Promise<Session> {
    const { conn, database, account } = await this.connect(creds)
    const session: Session = {
      id: randomBytes(32).toString('base64url'),
      conn,
      creds,
      database,
      account,
      server: `${creds.host}:${creds.port}`,
      lastUsed: this.now(),
      lost: false,
    }
    this.watch(session, conn)
    this.sessions.set(session.id, session)
    return session
  }

  // A short-lived extra connection with the session's credentials; the caller closes it.
  connectTo(creds: ConnectRequest, database: string): Promise<Connected> {
    return this.connect(creds, database)
  }

  lookup(id: string | undefined): Session | 'expired' | 'none' {
    if (id === undefined) return 'none'
    const s = this.sessions.get(id)
    if (s) {
      s.lastUsed = this.now()
      return s
    }
    return this.tombstones.has(id) ? 'expired' : 'none'
  }

  async reconnect(s: Session): Promise<void> {
    const { conn, database: landed, account } = await this.connect(s.creds)
    // A new connection starts in the server's own choice; report that unless
    // the remembered database can be re-selected.
    let database = landed
    if (s.database !== null) {
      try {
        await conn.query(`USE ${quoteIdent(s.database)}`)
        database = s.database
      } catch (e) {
        if (e instanceof SqlError && e.code === 1049) database = landed
        else if (!(e instanceof SqlError)) {
          await conn.close().catch(() => {})
          throw e
        }
      }
    }
    if (this.sessions.get(s.id) !== s) {
      await conn.close().catch(() => {})
      throw new Error('Session no longer exists')
    }
    const old = s.conn
    s.conn = conn
    s.database = database
    s.account = account
    s.lost = false
    this.watch(s, conn)
    await old.close().catch(() => {})
  }

  async close(id: string): Promise<void> {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    await s.conn.close().catch(() => {})
  }

  async sweep(): Promise<void> {
    const cutoff = this.now() - this.idleMs
    for (const s of [...this.sessions.values()]) {
      if (s.lastUsed >= cutoff) continue
      this.sessions.delete(s.id)
      this.tombstone(s.id)
      await s.conn.close().catch(() => {})
    }
  }

  private watch(s: Session, conn: DbConn): void {
    conn.onLost(() => {
      if (s.conn === conn) s.lost = true
    })
  }

  private tombstone(id: string): void {
    this.tombstones.add(id)
    if (this.tombstones.size > MAX_TOMBSTONES) {
      const oldest = this.tombstones.values().next().value
      if (oldest !== undefined) this.tombstones.delete(oldest)
    }
  }
}
