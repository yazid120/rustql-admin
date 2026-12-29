// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { splitStatements } from './split.ts'

describe('splitStatements', () => {
  it('splits on semicolons', () => {
    expect(splitStatements('SELECT 1; SELECT 2')).toEqual(['SELECT 1', 'SELECT 2'])
    expect(splitStatements('SELECT 1')).toEqual(['SELECT 1'])
  })
  it('ignores semicolons in quoted strings and identifiers', () => {
    expect(splitStatements("SELECT 'a;b'; SELECT \"c;d\"")).toEqual(["SELECT 'a;b'", 'SELECT "c;d"'])
    expect(splitStatements("SELECT 'it''s;', 'x\\';y'")).toEqual(["SELECT 'it''s;', 'x\\';y'"])
    expect(splitStatements('SELECT `a;b` FROM t')).toEqual(['SELECT `a;b` FROM t'])
    expect(splitStatements('SELECT `a``;b` FROM t; SELECT 2')).toEqual(['SELECT `a``;b` FROM t', 'SELECT 2'])
  })
  it('ignores semicolons in comments and keeps the comments', () => {
    expect(splitStatements('SELECT 1 -- c;\n; SELECT 2')).toEqual(['SELECT 1 -- c;', 'SELECT 2'])
    expect(splitStatements('SELECT 1 # c;\n')).toEqual(['SELECT 1 # c;'])
    expect(splitStatements('/* a; */ SELECT 1')).toEqual(['/* a; */ SELECT 1'])
  })
  it('treats -- as a comment only before whitespace or end of input', () => {
    expect(splitStatements('SELECT 5--3; SELECT 2')).toEqual(['SELECT 5--3', 'SELECT 2'])
    expect(splitStatements('SELECT 1 --')).toEqual(['SELECT 1 --'])
  })
  it('returns nothing for empty or comment-only input', () => {
    expect(splitStatements('')).toEqual([])
    expect(splitStatements('  ;; -- only\n /* x */ ;')).toEqual([])
    expect(splitStatements('# only')).toEqual([])
  })
})
