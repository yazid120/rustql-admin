import { describe, expect, it } from 'vitest'
import { sameLevel, stateAt } from './grantLevels.ts'
import type { Grant } from './users.ts'

const grant = (level: Grant['level']): Grant => ({ level, privs: ['SELECT'], grantOption: false })

describe('sameLevel', () => {
  it('matches database names with ASCII case folding', () => {
    expect(sameLevel({ kind: 'database', db: 'shop' }, { kind: 'database', db: 'Shop' })).toBe(true)
  })
  it('matches table names with ASCII case folding', () => {
    expect(sameLevel({ kind: 'table', db: 'shop', table: 'orders' }, { kind: 'table', db: 'Shop', table: 'Orders' })).toBe(true)
  })
  it('does not fold non-ASCII letters', () => {
    expect(sameLevel({ kind: 'database', db: 'é' }, { kind: 'database', db: 'É' })).toBe(false)
    expect(sameLevel({ kind: 'table', db: 'a', table: 'ñ' }, { kind: 'table', db: 'a', table: 'Ñ' })).toBe(false)
  })
  it('still tells different names and kinds apart', () => {
    expect(sameLevel({ kind: 'database', db: 'a' }, { kind: 'database', db: 'b' })).toBe(false)
    expect(sameLevel({ kind: 'database', db: 'a' }, { kind: 'table', db: 'a', table: 't' })).toBe(false)
  })
})

describe('stateAt', () => {
  it('pre-ticks a mixed-case picker value from the lowercase grant line', () => {
    const grants = [grant({ kind: 'database', db: 'shop' }), grant({ kind: 'table', db: 'shop', table: 'orders' })]
    expect(stateAt(grants, { kind: 'database', db: 'Shop' }).privs).toEqual(['SELECT'])
    expect(stateAt(grants, { kind: 'table', db: 'Shop', table: 'Orders' }).privs).toEqual(['SELECT'])
  })
})
