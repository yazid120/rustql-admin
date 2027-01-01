import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ColumnDef } from '../sql/build.ts'
import { ColumnForm } from './ColumnForm.tsx'

const def = (o: Partial<ColumnDef>): ColumnDef => ({
  name: 'c', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false, ...o,
})
const COLUMNS = ['a', 'b', 'c']

function options(label: string): string[] {
  return Array.from(screen.getByLabelText(label).querySelectorAll('option')).map((o) => o.textContent ?? '')
}

describe('ColumnForm add mode', () => {
  it('lists positions and submits the def with the chosen position', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ColumnForm mode="add" columns={COLUMNS} onSubmit={onSubmit} onCancel={() => {}} />)
    expect(options('Position')).toEqual(['At the end', 'First', 'After a', 'After b', 'After c'])
    expect(screen.getByRole('button', { name: 'Add column' })).toBeDisabled()
    await user.type(screen.getByLabelText('Column name'), 'z')
    await user.selectOptions(screen.getByLabelText('Position'), 'After b')
    await user.click(screen.getByRole('button', { name: 'Add column' }))
    expect(onSubmit).toHaveBeenCalledWith(def({ name: 'z' }), { kind: 'after', column: 'b' })
  })

  it('defaults to the end and shows Primary key and Unique', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ColumnForm mode="add" columns={COLUMNS} onSubmit={onSubmit} onCancel={() => {}} />)
    await user.type(screen.getByLabelText('Column name'), 'z')
    await user.click(screen.getByLabelText('Primary key'))
    expect(screen.getByLabelText('Unique')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add column' }))
    expect(onSubmit).toHaveBeenCalledWith(def({ name: 'z', primaryKey: true }), { kind: 'end' })
  })

  it('shows the length input only for VARCHAR and explains a missing length', async () => {
    const user = userEvent.setup()
    render(<ColumnForm mode="add" columns={COLUMNS} onSubmit={() => {}} onCancel={() => {}} />)
    expect(screen.queryByLabelText('Length')).toBeNull()
    await user.selectOptions(screen.getByLabelText('Type'), 'VARCHAR')
    expect(screen.getByLabelText('Length')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Column name'), 'z')
    expect(screen.getByRole('alert')).toHaveTextContent('z needs a length')
    expect(screen.getByRole('button', { name: 'Add column' })).toBeDisabled()
  })

  it('shows the hint and cancels', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    render(<ColumnForm mode="add" columns={COLUMNS} onSubmit={() => {}} onCancel={onCancel} />)
    expect(screen.getByText('Adding at the end is instant. Anywhere else rewrites every row.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
  })
})

describe('ColumnForm edit mode', () => {
  const initial = def({ name: 'b', type: 'VARCHAR', length: 20, notNull: true, defaultText: 'x', primaryKey: true, unique: true })

  it('starts filled in, keeps position, omits itself, and disables submit until changed', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<ColumnForm mode="edit" columns={COLUMNS} initial={initial} onSubmit={onSubmit} onCancel={() => {}} />)
    expect(screen.getByLabelText('Column name')).toHaveValue('b')
    expect(screen.getByLabelText('Type')).toHaveValue('VARCHAR')
    expect(screen.getByLabelText('Length')).toHaveValue(20)
    expect(screen.getByLabelText('Default')).toHaveValue('x')
    expect(options('Position')).toEqual(['Keep current position', 'First', 'After a', 'After c'])
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Default'), 'y')
    expect(save).toBeEnabled()
    await user.click(save)
    expect(onSubmit).toHaveBeenCalledWith({ ...initial, defaultText: 'xy' }, { kind: 'keep' })
  })

  it('clearing the name shows a message and disables Save', async () => {
    const user = userEvent.setup()
    render(<ColumnForm mode="edit" columns={COLUMNS} initial={initial} onSubmit={() => {}} onCancel={() => {}} />)
    await user.clear(screen.getByLabelText('Column name'))
    expect(screen.getByRole('alert')).toHaveTextContent('Name the column')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('hides Primary key and Unique', () => {
    render(<ColumnForm mode="edit" columns={COLUMNS} initial={initial} onSubmit={() => {}} onCancel={() => {}} />)
    expect(screen.queryByLabelText('Primary key')).toBeNull()
    expect(screen.queryByLabelText('Unique')).toBeNull()
  })

  it('enables submit when only the position changes', async () => {
    const user = userEvent.setup()
    render(<ColumnForm mode="edit" columns={COLUMNS} initial={initial} onSubmit={() => {}} onCancel={() => {}} />)
    await user.selectOptions(screen.getByLabelText('Position'), 'First')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('shows the hint', () => {
    render(<ColumnForm mode="edit" columns={COLUMNS} initial={initial} onSubmit={() => {}} onCancel={() => {}} />)
    expect(screen.getByText('Adding at the end is instant. Anywhere else rewrites every row.')).toBeInTheDocument()
  })
})
