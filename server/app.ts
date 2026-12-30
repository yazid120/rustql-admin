import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import type {
  ApiErrorBody,
  ApiErrorKind,
  ConnectRequest,
  QueryResponse,
  SessionInfo,
  SqlFailure,
  UsersResponse,
} from '../shared/api.ts'
import { ConnectError, LostConnection, probeDatabase, SqlError } from './db.ts'
import { maskPasswords, maskPasswordsFound, scrubSecrets } from './mask.ts'
import { checkRequest, isApiPath } from './guard.ts'
import { runBatch } from './run.ts'
import type { Session, SessionStore } from './sessions.ts'

const COOKIE = 'rqa_sid'
const MAX_BODY = 1024 * 1024
const LOST_MESSAGE = 'Lost connection to RustQL'
const COOKIE_ATTRS = 'HttpOnly; SameSite=Strict; Path=/'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
}

class BodyTooLarge extends Error {}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(JSON.stringify(body))
}

function fail(res: ServerResponse, status: number, kind: ApiErrorKind, message: string): void {
  const body: ApiErrorBody = { error: { kind, message } }
  send(res, status, body)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_BODY) {
      req.resume()
      return reject(new BodyTooLarge())
    }
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      if (over) return
      size += chunk.length
      if (size > MAX_BODY) {
        over = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => (over ? reject(new BodyTooLarge()) : resolveBody(Buffer.concat(chunks).toString('utf8'))))
    req.on('error', reject)
  })
}

async function readJson(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  let text: string
  try {
    text = await readBody(req)
  } catch (e) {
    if (e instanceof BodyTooLarge) {
      fail(res, 413, 'bad-request', 'Request body too large')
    } else {
      fail(res, 400, 'bad-request', 'Could not read request body')
    }
    return null
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // fall through
  }
  fail(res, 400, 'bad-request', 'Body must be a JSON object')
  return null
}

function cookieId(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === COOKIE) return part.slice(eq + 1).trim()
  }
  return undefined
}

// Built field by field: a Session holds the password and must never be serialized.
function info(s: Session): SessionInfo {
  return {
    database: s.database,
    server: s.server,
    inTransaction: s.conn.inTransaction(),
    user: s.creds.user,
    accountUser: s.account.user,
    accountHost: s.account.host,
  }
}

function parseConnect(body: Record<string, unknown>): ConnectRequest | null {
  const { host, port, user, password } = body
  if (typeof host !== 'string' || host === '') return null
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null
  if (typeof user !== 'string' || typeof password !== 'string') return null
  return { host, port, user, password }
}

function connectMessage(e: unknown): string {
  if (e instanceof ConnectError) return e.message
  if (e instanceof SqlError) return `ERROR ${e.code} (${e.sqlState}): ${e.message}`
  return 'Connection failed'
}

function setCookie(id: string): Record<string, string> {
  return { 'Set-Cookie': `${COOKIE}=${id}; ${COOKIE_ATTRS}` }
}

export function createApp(opts: {
  store: SessionStore
  allowedHosts: string[]
  staticDir: string | null
}): (req: IncomingMessage, res: ServerResponse) => void {
  const { store, allowedHosts } = opts
  const root = opts.staticDir === null ? null : resolve(opts.staticDir)

  function sessionOr401(req: IncomingMessage, res: ServerResponse): Session | null {
    const found = store.lookup(cookieId(req))
    if (found === 'none') {
      fail(res, 401, 'none', 'No session')
      return null
    }
    if (found === 'expired') {
      fail(res, 401, 'expired', 'Session expired')
      return null
    }
    return found
  }

  const routes: Record<string, { method: string; handle: (req: IncomingMessage, res: ServerResponse) => Promise<void> }> = {
    '/api/session': {
      method: 'GET',
      async handle(req, res) {
        const s = sessionOr401(req, res)
        if (s) send(res, 200, info(s))
      },
    },
    '/api/connect': {
      method: 'POST',
      async handle(req, res) {
        const body = await readJson(req, res)
        if (!body) return
        const creds = parseConnect(body)
        if (!creds) return fail(res, 400, 'bad-request', 'host, port, user and password are required')
        const previous = cookieId(req)
        try {
          const s = await store.create(creds)
          if (previous !== undefined) await store.close(previous)
          send(res, 200, info(s), setCookie(s.id))
        } catch (e) {
          fail(res, 400, 'connect', connectMessage(e))
        }
      },
    },
    '/api/reconnect': {
      method: 'POST',
      async handle(req, res) {
        const s = sessionOr401(req, res)
        if (!s) return
        try {
          await store.reconnect(s)
          send(res, 200, info(s))
        } catch (e) {
          if (e instanceof Error && e.message === 'Session no longer exists') {
            return fail(res, 401, 'none', 'No session')
          }
          fail(res, 400, 'connect', connectMessage(e))
        }
      },
    },
    '/api/disconnect': {
      method: 'POST',
      async handle(req, res) {
        const id = cookieId(req)
        if (id !== undefined) await store.close(id)
        res.writeHead(204, {
          'Cache-Control': 'no-store',
          'Set-Cookie': `${COOKIE}=; Max-Age=0; ${COOKIE_ATTRS}`,
        })
        res.end()
      },
    },
    '/api/users': {
      method: 'GET',
      async handle(req, res) {
        const s = sessionOr401(req, res)
        if (!s) return
        const refusal = (e: SqlError, sql: string): UsersResponse => {
          const error: SqlFailure = { sql, code: e.code, sqlState: e.sqlState, message: e.message }
          return { error }
        }
        let second
        try {
          second = await store.connectTo(s.creds, 'mysql')
        } catch (e) {
          if (e instanceof SqlError) return send(res, 200, refusal(e, ''))
          return fail(res, 400, 'connect', connectMessage(e))
        }
        const sql = 'SELECT User, Host FROM user ORDER BY User, Host'
        try {
          const r = await second.conn.query(sql)
          const rows = r.kind === 'rows' ? r.rows : []
          const out: UsersResponse = { users: rows.map((row) => ({ user: String(row[0]), host: String(row[1]) })) }
          send(res, 200, out)
        } catch (e) {
          if (e instanceof SqlError) return send(res, 200, refusal(e, sql))
          if (e instanceof LostConnection) return fail(res, 503, 'lost', LOST_MESSAGE)
          throw e
        } finally {
          await second.conn.close().catch(() => {})
        }
      },
    },
    '/api/query': {
      method: 'POST',
      async handle(req, res) {
        const s = sessionOr401(req, res)
        if (!s) return
        const body = await readJson(req, res)
        if (!body) return
        if (typeof body.sql !== 'string') return fail(res, 400, 'bad-request', 'sql must be a string')
        if (s.lost) return fail(res, 503, 'lost', LOST_MESSAGE)
        try {
          const { results, error } = await runBatch(s.conn, body.sql)
          const probe = await probeDatabase(s.conn)
          s.database = probe.database
          const masked = results.map((r) => ({ ...r, sql: maskPasswords(r.sql) }))
          let maskedError = null
          if (error !== null) {
            // The engine's message can quote the statement, so hide the password there too.
            const found = maskPasswordsFound(error.sql)
            maskedError = { ...error, sql: found.sql, message: scrubSecrets(error.message, found.secrets) }
          }
          const out: QueryResponse = { results: masked, error: maskedError, inTransaction: probe.inTransaction, database: s.database }
          send(res, 200, out)
        } catch (e) {
          if (e instanceof LostConnection) {
            s.lost = true
            return fail(res, 503, 'lost', LOST_MESSAGE)
          }
          throw e
        }
      },
    },
  }

  async function serveStatic(rawUrl: string, res: ServerResponse): Promise<void> {
    if (root === null) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const index = resolve(root, 'index.html')
    let target = index
    try {
      const decoded = decodeURIComponent(rawUrl.split('?')[0])
      if (!decoded.includes('\0')) {
        const candidate = resolve(root, '.' + decoded)
        if (candidate.startsWith(root + sep) && (await stat(candidate).then((st) => st.isFile(), () => false))) {
          target = candidate
        }
      }
    } catch {
      // malformed escape: serve the app shell
    }
    try {
      const data = await readFile(target)
      res.writeHead(200, { 'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream' })
      res.end(data)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/'
    const blocked = checkRequest({ method: req.method ?? 'GET', url, headers: req.headers }, allowedHosts)
    if (blocked) return fail(res, 403, 'forbidden', blocked.message)

    if (isApiPath(url)) {
      const route = routes[url.split('?')[0]]
      if (!route) return fail(res, 404, 'bad-request', 'Unknown API route')
      if (req.method !== route.method) return fail(res, 405, 'bad-request', 'Method not allowed')
      return route.handle(req, res)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    return serveStatic(url, res)
  }

  return (req, res) => {
    handle(req, res).catch(() => {
      // Never echo internals (or anything that might carry credentials).
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: { kind: 'bad-request', message: 'Internal error' } }))
    })
  }
}
