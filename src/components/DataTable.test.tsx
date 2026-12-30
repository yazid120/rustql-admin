import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Cell } from '../../shared/api.ts'
import { CellView, TableFrame, Td, isNumericColumn } from './DataTable.tsx'

describe('isNumericColumn', () => {
  it.each<[Cell[][], boolean]>([
    [[[1], [null]], true],
    [[[null]], false],
    [[], false],
    [[[1], ['a']], false],
    // BIGINT values, COUNT(*) included, arrive as strings
    [[['18234'], [null], ['-7'], ['0']], true],
    [[['007']], false],
    [[['1.2.3']], false],
    [[['']], false],
  ])('%j is %s', (rows, expected) => {
    expect(isNumericColumn(rows, 0)).toBe(expected)
  })
})

describe('CellView', () => {
  it('truncates a long value and keeps the full text in the title', () => {
    const long = 'x'.repeat(500)
    render(<CellView value={long} />)
    const cell = screen.getByText(long)
    expect(cell).toHaveClass('truncate')
    expect(cell).toHaveAttribute('title', long)
  })

  it('marks NULL', () => {
    render(<CellView value={null} />)
    expect(screen.getByText('NULL')).toHaveAttribute('data-null')
  })
})

describe('Td', () => {
  it('right-aligns numbers', () => {
    render(<TableFrame><tbody><tr><Td numeric>42</Td></tr></tbody></TableFrame>)
    expect(screen.getByRole('cell', { name: '42' })).toHaveClass('text-right')
  })
})

describe('TableFrame', () => {
  it('keeps its sticky layers to itself, so they never cover a dialog', () => {
    render(<TableFrame><tbody /></TableFrame>)
    expect(screen.getByRole('table').parentElement).toHaveClass('isolate')
  })
})
