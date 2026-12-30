import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { StructureTab } from './StructureTab.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const BOOM = { sql: '', code: 1146, sqlState: '42S02', message: "Table 'x' doesn't exist" }

function makeQuery(opts: { fail?: boolean; inTransaction?: boolean } = {}) {
  return (sql: string): QueryResponse => {
    const tx = { inTransaction: opts.inTransaction ?? false }
    if (sql.startsWith('DESCRIBE'))
      return response(
        [
          rowsResult(sql, ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'], [
            ['a', 'int', 'NO', 'PRI', null, 'auto_increment'],
            ['b', 'varchar(20)', 'YES', '', 'x', ''],
            ['c', 'int', 'YES', '', null, ''],
          ]),
        ],
        tx,
      )
    if (sql.startsWith('SHOW INDEX'))
      return response(
        [
          rowsResult(sql, ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name'], [
            ['users', 0, 'PRIMARY', 1, 'a'],
            ['users', 1, 'ab', 1, 'a'],
            ['users', 1, 'ab', 2, 'b'],
          ]),
        ],
        tx,
      )
    if (opts.fail) return response([], { error: { ...BOOM, sql }, ...tx })
    return response([okResult(sql, 0)], tx)
  }
}

function setup(opts: Parameters<typeof makeQuery>[0] = {}, onDropped = vi.fn()) {
  const api = fakeApi({ query: makeQuery(opts) })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <StructureTab table="users" onDropped={onDropped} />
    </SessionProvider>,
  )
  return { api, onDropped }
}

async function ready() {
  await screen.findByText('varchar(20)')
}

describe('StructureTab', () => {
  it('shows DESCRIBE columns with NULL defaults in null style', async () => {
    setup()
    await ready()
    for (const h of ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'])
      expect(screen.getByRole('columnheader', { name: h })).toBeTruthy()
    expect(screen.getByText('auto_increment')).toBeTruthy()
    expect(screen.getByText('x')).toBeTruthy()
    expect(document.querySelectorAll('[data-null]').length).toBe(2)
  })

  it('lists indexes with columns and uniqueness; PRIMARY has no Drop', async () => {
    setup()
    await ready()
    const ab = screen.getByRole('row', { name: /ab/ })
    expect(within(ab).getByText('a, b')).toBeTruthy()
    expect(within(ab).getByText('non-unique')).toBeTruthy()
    const primary = screen.getAllByRole('row').find((r) => within(r).queryByText('PRIMARY'))!
    expect(within(primary).getByText('unique')).toBeTruthy()
    expect(within(primary).queryByRole('button')).toBeNull()
    expect(within(ab).getByRole('button', { name: 'Drop' })).toBeTruthy()
  })

  it('adds an index after confirming and reloads', async () => {
    const { api } = setup()
    await ready()
    const add = screen.getByRole('button', { name: 'Add index' })
    expect((add as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(screen.getByLabelText('Index name'), 'idx_ab')
    expect((add as HTMLButtonElement).disabled).toBe(true)
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'a')
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'b')
    expect(screen.getByRole('button', { name: 'Remove a' })).toBeTruthy()
    await userEvent.click(screen.getByLabelText('Unique'))
    await userEvent.click(add)
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('CREATE UNIQUE INDEX `idx_ab` ON `users` (`a`, `b`)')).toBeTruthy()
    const before = api.sent.filter((s) => s.startsWith('DESCRIBE')).length
    await userEvent.click(within(dlg).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(api.sent).toContain('CREATE UNIQUE INDEX `idx_ab` ON `users` (`a`, `b`)'))
    await waitFor(() => expect(api.sent.filter((s) => s.startsWith('DESCRIBE')).length).toBe(before + 1))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('chips can be removed', async () => {
    setup()
    await ready()
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'a')
    await userEvent.click(screen.getByRole('button', { name: 'Remove a' }))
    expect(screen.queryByRole('button', { name: 'Remove a' })).toBeNull()
  })

  it('drops an index after confirming', async () => {
    const { api } = setup()
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('DROP INDEX `ab` ON `users`')).toBeTruthy()
    await userEvent.click(within(dlg).getByRole('button', { name: 'Drop' }))
    await waitFor(() => expect(api.sent).toContain('DROP INDEX `ab` ON `users`'))
  })

  it('drops the table, calls onDropped, and ignores a double confirm', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const base = makeQuery()
    const api = fakeApi({
      query: async (sql) => {
        if (sql.startsWith('DROP TABLE')) await gate
        return base(sql)
      },
    })
    const onDropped = vi.fn()
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <StructureTab table="users" onDropped={onDropped} />
      </SessionProvider>,
    )
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Drop table' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('DROP TABLE `users`')).toBeTruthy()
    const confirm = within(dlg).getByRole('button', { name: 'Drop' })
    await userEvent.dblClick(confirm)
    release()
    await waitFor(() => expect(onDropped).toHaveBeenCalledTimes(1))
    expect(api.sent.filter((s) => s === 'DROP TABLE `users`').length).toBe(1)
    await new Promise((r) => setTimeout(r, 20))
    const afterDrop = api.sent.slice(api.sent.indexOf('DROP TABLE `users`') + 1)
    expect(afterDrop.filter((s) => s.startsWith('DESCRIBE') || s.startsWith('SHOW INDEX'))).toEqual([])
  })

  it('warns in all three dialogs while a transaction is open', async () => {
    setup({ inTransaction: true })
    await ready()
    const warn = 'This commits the open transaction first.'
    await userEvent.click(screen.getByRole('button', { name: 'Drop table' }))
    expect(within(screen.getByRole('dialog')).getByText(warn)).toBeTruthy()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    expect(within(screen.getByRole('dialog')).getByText(warn)).toBeTruthy()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await userEvent.type(screen.getByLabelText('Index name'), 'i')
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'c')
    await userEvent.click(screen.getByRole('button', { name: 'Add index' }))
    expect(within(screen.getByRole('dialog')).getByText(warn)).toBeTruthy()
  })

  it('renders a SQL error inside the open dialog and keeps it open', async () => {
    const { onDropped } = setup({ fail: true })
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Drop table' }))
    const dlg = screen.getByRole('dialog')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Drop' }))
    expect(await within(dlg).findByText("ERROR 1146 (42S02): Table 'x' doesn't exist")).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(onDropped).not.toHaveBeenCalled()
  })

  it('marks dropping an index or the table as danger', async () => {
    setup()
    await ready()
    for (const name of ['Drop', 'Drop table'])
      expect(screen.getByRole('button', { name })).toHaveAttribute('data-variant', 'danger')
  })
})
