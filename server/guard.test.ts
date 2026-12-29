// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkRequest } from './guard.ts'

const allowed = ['localhost:5174', '127.0.0.1:5174']
const base = { 'x-rustql-admin': '1', host: 'localhost:5174' }
const get = (headers: Record<string, string>, url = '/api/session') =>
  checkRequest({ method: 'GET', url, headers }, allowed)
const post = (headers: Record<string, string>) =>
  checkRequest({ method: 'POST', url: '/api/query', headers }, allowed)

describe('checkRequest', () => {
  it('passes a GET with the header and an allowed host', () => {
    expect(get(base)).toBeNull()
    expect(get({ ...base, host: '127.0.0.1:5174' })).toBeNull()
    expect(get({ ...base, host: 'LocalHost:5174' })).toBeNull()
  })

  it('rejects a missing header', () => {
    expect(get({ host: 'localhost:5174' })?.status).toBe(403)
  })

  it('rejects a foreign Host', () => {
    expect(get({ ...base, host: 'evil.example:5174' })?.status).toBe(403)
  })

  it('rejects a missing Host', () => {
    expect(get({ 'x-rustql-admin': '1' })?.status).toBe(403)
  })

  it('rejects a foreign Origin and accepts an allowed one', () => {
    expect(get({ ...base, origin: 'http://evil.example' })?.status).toBe(403)
    expect(get({ ...base, origin: 'https://localhost:5174' })?.status).toBe(403)
    expect(get({ ...base, origin: 'http://localhost:5174' })).toBeNull()
  })

  it('rejects a text/plain POST', () => {
    expect(post({ ...base, 'content-type': 'text/plain' })?.status).toBe(403)
    expect(post(base)?.status).toBe(403)
  })

  it('accepts a JSON POST', () => {
    expect(post({ ...base, 'content-type': 'application/json; charset=utf-8' })).toBeNull()
  })

  it('needs no header for static files, but still checks Host', () => {
    expect(get({ host: 'localhost:5174' }, '/')).toBeNull()
    expect(get({ host: 'evil.example:5174' }, '/')?.status).toBe(403)
  })
})
