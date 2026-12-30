// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { maskPasswords } from './mask.ts'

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
    it('masks the rest after an unterminated block comment', () => {
      expect(maskPasswords(`SELECT 1 /* open ${CREATE} 'pw'`)).toBe('SELECT 1 /*•••')
    })
  })
})
