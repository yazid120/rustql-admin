import type { RowsResult } from '../../shared/api.ts'

export function validDatabaseName(name: string): boolean {
  return /^[A-Za-z0-9_$]{1,64}$/.test(name)
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export interface DatabaseStatus {
  name: string
  tables: number
  dataLength: number
  logLength: number
  totalLength: number
  created: string | null
  format: number
}

export function parseDatabaseStatus(r: RowsResult): DatabaseStatus[] {
  const idx = (col: string) => r.columns.indexOf(col)
  const iName = idx('Database')
  const iTables = idx('Tables')
  const iData = idx('Data_length')
  const iLog = idx('Log_length')
  const iTotal = idx('Total_length')
  const iCreated = idx('Create_time')
  const iFormat = idx('Format')
  return r.rows.map((row) => {
    const created = row[iCreated]
    return {
      name: String(row[iName]),
      tables: Number(row[iTables]),
      dataLength: Number(row[iData]),
      logLength: Number(row[iLog]),
      totalLength: Number(row[iTotal]),
      created: created === null || created === undefined ? null : String(created),
      format: Number(row[iFormat]),
    }
  })
}

export function createdLocal(utc: string | null): string {
  if (utc === null) return 'unknown'
  return new Date(utc.replace(' ', 'T') + 'Z').toLocaleString()
}
