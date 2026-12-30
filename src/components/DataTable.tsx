import type { ComponentProps, ReactNode } from 'react'
import type { Cell } from '../../shared/api.ts'

// The server sends BIGINT as strings to keep every digit.
const INTEGER = /^-?(0|[1-9]\d*)$/

// oxlint-disable-next-line react/only-export-components -- small helper that belongs with the table
export function isNumericColumn(rows: Cell[][], index: number): boolean {
  let numbers = 0
  for (const row of rows) {
    const v = row[index] ?? null
    if (v === null) continue
    if (typeof v !== 'number' && !INTEGER.test(v)) return false
    numbers++
  }
  return numbers > 0
}

/** Scrolls inside its own frame, so a wide or long table never moves the page and the header can stick. */
export function TableFrame({ children }: { children: ReactNode }) {
  return (
    <div className="isolate max-h-[70vh] overflow-auto rounded-lg border border-line">
      {/* Separate borders: collapsed ones vanish from under a sticky header. */}
      <table className="w-full border-separate border-spacing-0 text-sm [&_tbody_tr:hover>td]:bg-surface [&_tbody_tr:last-child>td]:border-b-0">
        {children}
      </table>
    </div>
  )
}

const align = (numeric?: boolean) => (numeric ? 'text-right tabular-nums' : 'text-left')

export function Th({ numeric, className = '', ...rest }: ComponentProps<'th'> & { numeric?: boolean }) {
  return <th className={`sticky top-0 z-10 border-b border-line bg-surface px-3 py-2 font-semibold whitespace-nowrap ${align(numeric)} ${className}`} {...rest} />
}

export function Td({ numeric, className = '', ...rest }: ComponentProps<'td'> & { numeric?: boolean }) {
  return <td className={`border-b border-line px-3 py-1.5 whitespace-nowrap ${align(numeric)} ${className}`} {...rest} />
}

export function CellView({ value }: { value: Cell }) {
  if (value === null) return <span data-null className="text-muted italic">NULL</span>
  const text = String(value)
  return <span className="inline-block max-w-[32ch] truncate align-bottom" title={text}>{text}</span>
}
