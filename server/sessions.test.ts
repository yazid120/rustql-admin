// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ConnectRequest } from '../shared/api.ts'
import { SqlError, type DbConn } from './db.ts'
import { SessionStore } from './sessions.ts'

const creds: ConnectRequest = { host: '127.0.0.1', port: 3306, user: 'root', password: 'pw' }

function fakeConn(onQuery?: (sql: string) => void) {
  const fake = {
    closed: 0,
    lost: [] as Array<() => void>,
    conn: {
      query: async (sql: string) => {
        onQuery?.(sql)
        return { kind: 'ok', affectedRows: 0, insertId: 0 }
      },
      inTransaction: () => false,
      onLost: (cb: () => void) => { fake.lost.push(cb) },
      close: async () => { fake.closed++ },
    } as unknown as DbConn,
  }
  return fake
}

function setup(idleMs?: number) {
  let t = 1000
  const conns: ReturnType<typeof fakeConn>[] = []
  const calls: ConnectRequest[] = []
  const accounts = [{ user: 'ana', host: '%' }, { user: 'bo', host: 'localhost' }]
  const store = new SessionStore({
    connect: async (c) => {
      calls.push(c)
      const f = fakeConn()
      conns.push(f)
      return { conn: f.conn, database: 'db', account: accounts[Math.min(conns.length - 1, 1)] }
    },
    now: () => t,
    idleMs,
  })
  return { store, conns, calls, advance: (ms: number) => { t += ms } }
}

const MIN = 60_000

describe('SessionStore', () => {
  it('creates a 43-char base64url id and looks it up', async () => {
    const { store } = setup()
    const s = await store.create(creds)
    expect(s.id).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(s.server).toBe('127.0.0.1:3306')
    expect(s.database).toBe('db')
    expect(store.lookup(s.id)).toBe(s)
  })

  it('returns none for unknown ids', () => {
    const { store } = setup()
    expect(store.lookup(undefined)).toBe('none')
    expect(store.lookup('zzz')).toBe('none')
  })

  it('sweeps idle sessions and tombstones them', async () => {
    const { store, conns, advance } = setup()
    const s = await store.create(creds)
    advance(30 * MIN + 1)
    await store.sweep()
    expect(conns[0].closed).toBe(1)
    expect(store.lookup(s.id)).toBe('expired')
  })

  it('lookup touches lastUsed so active sessions survive', async () => {
    const { store, conns, advance } = setup()
    const s = await store.create(creds)
    advance(29 * MIN)
    expect(store.lookup(s.id)).toBe(s)
    advance(29 * MIN)
    await store.sweep()
    expect(conns[0].closed).toBe(0)
    expect(store.lookup(s.id)).toBe(s)
  })

  it('close closes the connection and forgets the session without a tombstone', async () => {
    const { store, conns } = setup()
    const s = await store.create(creds)
    await store.close(s.id)
    expect(conns[0].closed).toBe(1)
    expect(store.lookup(s.id)).toBe('none')
  })

  it('marks the session lost when the connection reports loss', async () => {
    const { store, conns } = setup()
    const s = await store.create(creds)
    conns[0].lost.forEach((cb) => cb())
    expect(s.lost).toBe(true)
  })

  it('reconnect reuses creds, clears lost and ignores the old connection', async () => {
    const { store, conns, calls } = setup()
    const s = await store.create(creds)
    conns[0].lost.forEach((cb) => cb())
    await store.reconnect(s)
    expect(calls).toEqual([creds, creds])
    expect(s.lost).toBe(false)
    expect(s.conn).toBe(conns[1].conn)
    expect(conns[0].closed).toBe(1)
    conns[0].lost.forEach((cb) => cb())
    expect(s.lost).toBe(false)
    conns[1].lost.forEach((cb) => cb())
    expect(s.lost).toBe(true)
  })

  it('reconnect refreshes the account', async () => {
    const { store } = setup()
    const s = await store.create(creds)
    expect(s.account).toEqual({ user: 'ana', host: '%' })
    await store.reconnect(s)
    expect(s.account).toEqual({ user: 'bo', host: 'localhost' })
  })

  it('create rejects with the connector error and stores nothing', async () => {
    const err = new Error('nope')
    const store = new SessionStore({ connect: async () => { throw err } })
    await expect(store.create(creds)).rejects.toBe(err)
    expect(store.lookup('anything')).toBe('none')
  })

  it('concurrent reconnects close every superseded connection', async () => {
    const { store, conns } = setup()
    const s = await store.create(creds)
    await Promise.all([store.reconnect(s), store.reconnect(s)])
    expect(conns).toHaveLength(3)
    const open = conns.filter((c) => c.closed === 0)
    expect(open).toHaveLength(1)
    expect(open[0].conn).toBe(s.conn)
  })

  it('reconnect on a session closed meanwhile closes the new connection and throws', async () => {
    const { store, conns } = setup()
    const s = await store.create(creds)
    const p = store.reconnect(s)
    await store.close(s.id)
    await expect(p).rejects.toThrow()
    expect(conns[1].closed).toBe(1)
  })

  describe('reconnect and the current database', () => {
    function setupDb(dbName: string | null, useError?: Error) {
      const sql: string[] = []
      const store = new SessionStore({
        connect: async () => ({
          conn: fakeConn((q) => {
            sql.push(q)
            if (useError && q.startsWith('USE')) throw useError
          }).conn,
          database: null,
          account: { user: 'a', host: '%' },
        }),
      })
      return { store, sql, dbName }
    }

    it('reconnect re-selects the remembered database', async () => {
      const { store, sql } = setupDb('shop')
      const s = await store.create(creds)
      s.database = 'shop'
      await store.reconnect(s)
      expect(sql).toEqual(['USE `shop`'])
      expect(s.database).toBe('shop')
    })

    it('reconnect after the database was dropped continues with none', async () => {
      const { store } = setupDb('shop', new SqlError(1049, '42000', 'Unknown database'))
      const s = await store.create(creds)
      s.database = 'shop'
      await store.reconnect(s)
      expect(s.database).toBeNull()
    })

    it('reconnect reports the database the new connection is really in', async () => {
      const store = new SessionStore({
        connect: async () => ({ conn: fakeConn((q) => {
          if (q.startsWith('USE')) throw new SqlError(1049, '42000', 'Unknown database')
        }).conn, database: 'start', account: { user: 'a', host: '%' } }),
      })
      const s = await store.create(creds)
      s.database = 'shop'
      await store.reconnect(s)
      expect(s.database).toBe('start')
      s.database = null
      await store.reconnect(s)
      expect(s.database).toBe('start')
    })

    it('reconnect with no database sends no USE', async () => {
      const { store, sql } = setupDb(null)
      const s = await store.create(creds)
      await store.reconnect(s)
      expect(sql).toEqual([])
      expect(s.database).toBeNull()
    })
  })
})
