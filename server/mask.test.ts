// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { maskPasswords, maskPasswordsFound, scrubSecrets } from './mask.ts'

const CREATE = "CREATE USER 'a'@'%' IDENTIFIED BY"

describe('maskPasswords', () => {
  it('masks after IDENTIFIED BY', () => {
    expect(maskPasswords(`${CREATE} 'pw'`)).toBe(`${CREATE} '•••'`)
  })
  it('honours doubled quotes and any whitespace and case', () => {
    expect(maskPasswords("alter user a identified   by 'it''s\\\\'")).toBe("alter user a identified   by '•••'")
  })
  it('masks a double-quoted SET PASSWORD', () => {
    expect(maskPasswords('SET PASSWORD = "x"')).toBe("SET PASSWORD = '•••'")
  })
  it('masks SET PASSWORD FOR and leaves other literals', () => {
    expect(maskPasswords("SET PASSWORD FOR 'a'@'localhost' = 'x'; SELECT 'IDENTIFIED BY'")).toBe(
      "SET PASSWORD FOR 'a'@'localhost' = '•••'; SELECT 'IDENTIFIED BY'",
    )
  })
  it('leaves plain SQL alone', () => {
    expect(maskPasswords('SELECT 1')).toBe('SELECT 1')
  })
  it('handles a backslash-escaped quote', () => {
    expect(maskPasswords("CREATE USER a IDENTIFIED BY 'it\\'s'; SELECT 1")).toBe("CREATE USER a IDENTIFIED BY '•••'; SELECT 1")
  })
  it('masks an unterminated literal to the end', () => {
    expect(maskPasswords("X IDENTIFIED BY 'oops")).toBe("X IDENTIFIED BY '•••'")
  })

  describe('comments', () => {
    it('skips a # comment holding an apostrophe', () => {
      expect(maskPasswords(`# don't\n${CREATE} 'pw'`)).toBe(`# don't\n${CREATE} '•••'`)
    })
    it('skips a -- comment holding an apostrophe', () => {
      expect(maskPasswords(`-- don't\n${CREATE} 'pw'`)).toBe(`-- don't\n${CREATE} '•••'`)
    })
    it('skips a block comment holding an apostrophe', () => {
      expect(maskPasswords(`/* don't */ ${CREATE} 'pw'`)).toBe(`/* don't */ ${CREATE} '•••'`)
    })
    it('treats -- not followed by whitespace as no comment', () => {
      expect(maskPasswords(`SELECT 1--'x'; ${CREATE} 'pw'`)).toBe(`SELECT 1--'x'; ${CREATE} '•••'`)
    })
    it('ignores IDENTIFIED BY inside comments', () => {
      const sql = "# IDENTIFIED BY 'a'\n-- IDENTIFIED BY 'b'\n/* IDENTIFIED BY 'c' */ SELECT 1"
      expect(maskPasswords(sql)).toBe(sql)
    })
    it('masks across a block comment before the literal', () => {
      expect(maskPasswords("IDENTIFIED BY /*x*/ 'pw'")).toBe("IDENTIFIED BY /*x*/ '•••'")
    })
    it('masks across a comment between the keywords', () => {
      expect(maskPasswords("IDENTIFIED /**/ BY 'pw'")).toBe("IDENTIFIED /**/ BY '•••'")
    })
    it('masks across a # comment after SET PASSWORD =', () => {
      expect(maskPasswords("SET PASSWORD = # c\n 'pw'")).toBe("SET PASSWORD = # c\n '•••'")
    })
    it('masks across a -- comment before the =', () => {
      expect(maskPasswords("SET PASSWORD FOR 'a'@'%' -- c\n= 'pw'")).toBe("SET PASSWORD FOR 'a'@'%' -- c\n= '•••'")
    })
    it('fails closed on an unterminated comment in the gap', () => {
      expect(maskPasswords("IDENTIFIED BY /* 'pw'")).toBe('IDENTIFIED BY /*•••')
    })
    it('masks the rest after an unterminated block comment', () => {
      expect(maskPasswords(`SELECT 1 /* open ${CREATE} 'pw'`)).toBe('SELECT 1 /*•••')
    })
  })
})

describe('maskPasswordsFound', () => {
  it('reports the raw literal and the unescaped value', () => {
    const r = maskPasswordsFound("CREATE USER a IDENTIFIED BY 'it''s\\\\'")
    expect(r.sql).toBe("CREATE USER a IDENTIFIED BY '•••'")
    expect(r.secrets).toContain("it''s\\\\")
    expect(r.secrets).toContain("it's\\")
  })
  it('reports SET PASSWORD literals and nothing for plain statements', () => {
    expect(maskPasswordsFound('SET PASSWORD = "x1"').secrets).toContain('x1')
    expect(maskPasswordsFound('SELECT 1').secrets).toEqual([])
  })
  it('scrubs every occurrence of every secret from a message', () => {
    const { secrets } = maskPasswordsFound("GRANT ALL TO a IDENTIFIED BY 'it''s'")
    expect(scrubSecrets("near 'IDENTIFIED BY 'it''s'' and it's again", secrets)).toBe("near 'IDENTIFIED BY '•••'' and ••• again")
  })
})
