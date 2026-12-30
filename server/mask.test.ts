// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { maskPasswords } from './mask.ts'

describe('maskPasswords', () => {
  it('masks the literal after IDENTIFIED BY and SET PASSWORD', () => {
    expect(maskPasswords("CREATE USER 'a'@'%' IDENTIFIED BY 'pw'")).toBe("CREATE USER 'a'@'%' IDENTIFIED BY '•••'")
    expect(maskPasswords("alter user a identified   by 'it''s\\\\'")).toBe("alter user a identified   by '•••'")
    expect(maskPasswords('SET PASSWORD = "x"')).toBe("SET PASSWORD = '•••'")
    expect(maskPasswords("SET PASSWORD FOR 'a'@'localhost' = 'x'; SELECT 'IDENTIFIED BY'")).toBe(
      "SET PASSWORD FOR 'a'@'localhost' = '•••'; SELECT 'IDENTIFIED BY'",
    )
    expect(maskPasswords('SELECT 1')).toBe('SELECT 1')
  })

  it('handles a backslash-escaped quote and an unterminated literal', () => {
    expect(maskPasswords("CREATE USER a IDENTIFIED BY 'it\\'s'; SELECT 1")).toBe("CREATE USER a IDENTIFIED BY '•••'; SELECT 1")
    expect(maskPasswords("X IDENTIFIED BY 'oops")).toBe("X IDENTIFIED BY '•••'")
  })
})
