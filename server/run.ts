import type { SqlFailure, StatementResult } from '../shared/api.ts'
import { SqlError, type DbConn } from './db.ts'
import { splitStatements } from '../shared/split.ts'

// Runs statements one at a time, stopping at the first SQL error. A lost
// connection is not a SQL error: it propagates to the caller.
export async function runBatch(
  conn: DbConn,
  sql: string,
): Promise<{ results: StatementResult[]; error: SqlFailure | null }> {
  const results: StatementResult[] = []
  for (const stmt of splitStatements(sql)) {
    try {
      const raw = await conn.query(stmt)
      results.push({ sql: stmt, ...raw })
    } catch (e) {
      if (e instanceof SqlError) {
        return { results, error: { sql: stmt, code: e.code, sqlState: e.sqlState, message: e.message } }
      }
      throw e
    }
  }
  return { results, error: null }
}
