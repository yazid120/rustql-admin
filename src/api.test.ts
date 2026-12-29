import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, httpApi } from './api.ts'

function stubFetch(status: number, body?: unknown) {
  const fn = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('httpApi', () => {
  it('sends the admin header on every call', async () => {
    const fn = stubFetch(200, { database: 'd', server: 's', inTransaction: false })
    await httpApi().session()
    const init = (fn.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>)['X-RustQL-Admin']).toBe('1')
  })

  it('posts the sql as JSON', async () => {
    const fn = stubFetch(200, { results: [], error: null, inTransaction: false })
    await httpApi().query('SELECT 1')
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/query')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"sql":"SELECT 1"}')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })

  it('maps a 503 lost body to ApiError', async () => {
    stubFetch(503, { error: { kind: 'lost', message: 'Lost connection to RustQL' } })
    const err = await httpApi().query('SELECT 1').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).kind).toBe('lost')
    expect((err as ApiError).message).toBe('Lost connection to RustQL')
  })

  it('maps a 401 expired body to ApiError', async () => {
    stubFetch(401, { error: { kind: 'expired', message: 'x' } })
    await expect(httpApi().session()).rejects.toMatchObject({ kind: 'expired' })
  })

  it('resolves disconnect on 204', async () => {
    stubFetch(204)
    await expect(httpApi().disconnect()).resolves.toBeUndefined()
  })
})
