// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { LostConnection, SqlError, type DbConn, type RawResult } from './db.ts'
import { runBatch } from './run.ts'

function fake(script: (sql: string) => RawResult | Error) {
  const sent: string[] = []
  const conn = {
    query: async (sql: string) => {
      sent.push(sql)
      const r = script(sql)
      if (r instanceof Error) throw r
      return r
    },
  } as unknown as DbConn
  return { conn, sent }
}

const rows = (n: number): RawResult => ({ kind: 'rows', columns: ['n'], rows: [[n]] })

describe('runBatch', () => {
  it('runs every statement and tags each result with its sql', async () => {
    const { conn } = fake((s) => rows(s.endsWith('1') ? 1 : 2))
    const out = await runBatch(conn, 'SELECT 1; SELECT 2')
    expect(out.error).toBeNull()
    expect(out.results.map((r) => r.sql)).toEqual(['SELECT 1', 'SELECT 2'])
    expect(out.results).toHaveLength(2)
  })

  it('stops at the first SQL error', async () => {
    const { conn, sent } = fake((s) =>
      s.includes('nope') ? new SqlError(1146, '42S02', "Table 'nope' doesn't exist") : rows(1),
    )
    const out = await runBatch(conn, 'SELECT 1; SELECT * FROM nope; SELECT 3')
    expect(out.results).toHaveLength(1)
    expect(out.error).toEqual({
      sql: 'SELECT * FROM nope',
      code: 1146,
      sqlState: '42S02',
      message: "Table 'nope' doesn't exist",
    })
    expect(sent).toEqual(['SELECT 1', 'SELECT * FROM nope'])
  })

  it('runs nothing for empty input', async () => {
    const { conn, sent } = fake(() => rows(1))
    expect(await runBatch(conn, '')).toEqual({ results: [], error: null })
    expect(sent).toEqual([])
  })

  it('rejects with LostConnection', async () => {
    const { conn } = fake(() => new LostConnection())
    await expect(runBatch(conn, 'SELECT 1')).rejects.toBeInstanceOf(LostConnection)
  })
})
