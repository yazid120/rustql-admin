import { describe, expect, it } from 'vitest'
import { quoteIdent, quoteString } from './quote.ts'

describe('quoteIdent', () => {
  it('wraps in backticks and doubles embedded backticks', () => {
    expect(quoteIdent('users')).toBe('`users`')
    expect(quoteIdent('se`lect')).toBe('`se``lect`')
    expect(quoteIdent('order item')).toBe('`order item`')
  })
})

describe('quoteString', () => {
  it('escapes only backslash, single quote and NUL', () => {
    expect(quoteString("it's")).toBe("'it''s'")
    expect(quoteString('a\\b')).toBe("'a\\\\b'")
    expect(quoteString('nul\0x')).toBe("'nul\\0x'")
    expect(quoteString('cr\r\nlf\ttab')).toBe("'cr\r\nlf\ttab'") // raw: RustQL has no \r escape
    expect(quoteString('"`😀')).toBe("'\"`😀'")
  })
})
