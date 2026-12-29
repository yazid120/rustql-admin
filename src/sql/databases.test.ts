import { describe, expect, it } from 'vitest'
import { createdLocal, formatBytes, parseDatabaseStatus, validDatabaseName } from './databases.ts'

describe('validDatabaseName', () => {
  it('accepts letters, digits, underscore and dollar, 1 to 64 long', () => {
    expect(validDatabaseName('a$_9')).toBe(true)
    expect(validDatabaseName('a'.repeat(64))).toBe(true)
  })
  it('rejects everything else', () => {
    for (const bad of ['', 'a-b', 'a b', 'a'.repeat(65), 'x.y', 'é']) expect(validDatabaseName(bad)).toBe(false)
  })
})

describe('formatBytes', () => {
  it('uses B, KB and MB with one decimal', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(12 * 1024 * 1024)).toBe('12.0 MB')
  })
})

describe('parseDatabaseStatus', () => {
  it('maps columns by name and converts counts and sizes to numbers', () => {
    expect(parseDatabaseStatus({
      sql: '', kind: 'rows',
      columns: ['Database', 'Tables', 'Data_length', 'Log_length', 'Total_length', 'Create_time', 'Format'],
      rows: [['shop', '2', '16384', '4096', '20480', null, 5]],
    })).toEqual([{ name: 'shop', tables: 2, dataLength: 16384, logLength: 4096, totalLength: 20480, created: null, format: 5 }])
  })
})

describe('createdLocal', () => {
  it('shows unknown for null and converts UTC to local time', () => {
    expect(createdLocal(null)).toBe('unknown')
    expect(createdLocal('2026-12-29 10:00:00')).toBe(new Date(Date.UTC(2026, 11, 29, 10)).toLocaleString())
  })
})
