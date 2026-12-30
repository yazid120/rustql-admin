import type { QueryResponse, SqlFailure } from '../shared/api.ts'

export function failureMessage(f: SqlFailure): string {
  return `ERROR ${f.code} (${f.sqlState}): ${f.message}`
}

export function failureText(res: QueryResponse): string | null {
  return res.error ? failureMessage(res.error) : null
}
