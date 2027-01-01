import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { StructureTab } from './StructureTab.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const BOOM = { sql: '', code: 1146, sqlState: '42S02', message: "Table 'x' doesn't exist" }

type Described = (string | null)[][]
type Opts = {
  fail?: boolean
  inTransaction?: boolean
  columns?: Described
  indexes?: (string | number)[][]
  /** Rows reported as copied by each ALTER in turn (the last value repeats), or by every ALTER when a number. */
  copied?: number | number[]
  /** A SQL prefix to refuse with a 1406. */
  refuse?: string
}

const COLUMNS: Described = [
  ['a', 'int', 'NO', 'PRI', null, 'auto_increment'],
  ['b', 'varchar(20)', 'YES', '', 'x', ''],
  ['c', 'int', 'YES', '', null, ''],
]
const INDEXES = [
  ['users', 0, 'PRIMARY', 1, 'a'],
  ['users', 1, 'ab', 1, 'a'],
  ['users', 1, 'ab', 2, 'b'],
]

function makeQuery(opts: Opts = {}) {
  let alters = 0
  return (sql: string): QueryResponse => {
    const tx = { inTransaction: opts.inTransaction ?? false }
    if (sql.startsWith('DESCRIBE'))
      return response([rowsResult(sql, ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'], opts.columns ?? COLUMNS)], tx)
    if (sql.startsWith('SHOW INDEX'))
      return response([rowsResult(sql, ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name'], opts.indexes ?? INDEXES)], tx)
    if (opts.fail) return response([], { error: { ...BOOM, sql }, ...tx })
    if (opts.refuse && sql.includes(opts.refuse))
      return response([], { error: { sql, code: 1406, sqlState: '22001', message: "Data too long for column 'b'" }, ...tx })
    const seq = [opts.copied ?? 0].flat()
    const n = seq[Math.min(alters++, seq.length - 1)]!
    return response([okResult(sql, n)], tx)
  }
}

function setup(opts: Opts = {}, onDropped = vi.fn(), onRenamed = vi.fn()) {
  const api = fakeApi({ query: makeQuery(opts) })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <StructureTab table="users" onDropped={onDropped} onRenamed={onRenamed} />
    </SessionProvider>,
  )
  return { api, onDropped, onRenamed }
}

// The table row whose first cell is exactly `name` (columns and indexes share one accessible table role).
function rowOf(name: string) {
  return screen.getAllByRole('row').find((r) => within(r).queryAllByRole('cell')[0]?.textContent === name)!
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

  it('lists indexes with columns and uniqueness; PRIMARY has Drop but no Rename', async () => {
    setup()
    await ready()
    const ab = screen.getByRole('row', { name: /ab/ })
    expect(within(ab).getByText('a, b')).toBeTruthy()
    expect(within(ab).getByText('non-unique')).toBeTruthy()
    const primary = screen.getAllByRole('row').find((r) => within(r).queryByText('PRIMARY'))!
    expect(within(primary).getByText('unique')).toBeTruthy()
    expect(within(primary).queryByRole('button', { name: 'Rename' })).toBeNull()
    expect(within(primary).getByRole('button', { name: 'Drop' })).toBeTruthy()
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
    await userEvent.click(within(rowOf('ab')).getByRole('button', { name: 'Drop' }))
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
        <StructureTab table="users" onDropped={onDropped} onRenamed={vi.fn()} />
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
    await userEvent.click(within(rowOf('ab')).getByRole('button', { name: 'Drop' }))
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
    expect(within(rowOf('ab')).getByRole('button', { name: 'Drop' })).toHaveAttribute('data-variant', 'danger')
    expect(screen.getByRole('button', { name: 'Drop table' })).toHaveAttribute('data-variant', 'danger')
  })
})

describe('StructureTab column and index actions', () => {
  const confirmIn = async (label: string) => {
    const dlg = screen.getByRole('dialog')
    await userEvent.click(within(dlg).getByRole('button', { name: label }))
  }
  const note = (n: string) => screen.queryByText(n)

  it('adds a column at the end, shows the SQL, and shows no note for an instant change', async () => {
    const { api } = setup()
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Add column' }))
    await userEvent.type(screen.getByLabelText('Column name'), 'd')
    await userEvent.click(screen.getByRole('button', { name: 'Add column' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('ALTER TABLE `users` ADD COLUMN `d` INT')).toBeTruthy()
    const before = api.sent.filter((s) => s.startsWith('DESCRIBE')).length
    await confirmIn('Add')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` ADD COLUMN `d` INT'))
    await waitFor(() => expect(api.sent.filter((s) => s.startsWith('DESCRIBE')).length).toBe(before + 1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByLabelText('Column name')).toBeNull()
    expect(screen.queryByText(/Rebuilt the table/)).toBeNull()
  })

  it('shows the copied-rows note after a rebuild, and clears it on the next confirm', async () => {
    setup({ copied: [3, 0] })
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Add column' }))
    await userEvent.type(screen.getByLabelText('Column name'), 'd')
    await userEvent.selectOptions(screen.getByLabelText('Position'), 'First')
    await userEvent.click(screen.getByRole('button', { name: 'Add column' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` ADD COLUMN `d` INT FIRST')).toBeTruthy()
    await confirmIn('Add')
    const n = await screen.findByText('Rebuilt the table: 3 rows copied.')
    expect(n).toHaveAttribute('data-tone', 'note')
    await userEvent.click(within(rowOf('c')).getByRole('button', { name: 'Drop' }))
    await confirmIn('Drop')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(note('Rebuilt the table: 3 rows copied.')).toBeNull()
    expect(screen.queryByText(/Rebuilt the table/)).toBeNull()
  })

  it('closes an open edit form when its column is dropped', async () => {
    const { api } = setup()
    await ready()
    await userEvent.click(within(rowOf('b')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Column name')).toBeTruthy()
    await userEvent.click(within(rowOf('b')).getByRole('button', { name: 'Drop' }))
    await confirmIn('Drop')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` DROP COLUMN `b`'))
    await waitFor(() => expect(screen.queryByLabelText('Column name')).toBeNull())
  })

  it('says 1 row copied for one row', async () => {
    setup({ copied: 1 })
    await ready()
    await userEvent.click(within(rowOf('c')).getByRole('button', { name: 'Drop' }))
    await confirmIn('Drop')
    expect(await screen.findByText('Rebuilt the table: 1 row copied.')).toBeTruthy()
  })

  it('edit: renaming only sends RENAME COLUMN', async () => {
    const { api } = setup()
    await ready()
    await userEvent.click(within(rowOf('c')).getByRole('button', { name: 'Edit' }))
    const nameInput = screen.getByLabelText('Column name')
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'c2')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` RENAME COLUMN `c` TO `c2`')).toBeTruthy()
    await confirmIn('Save')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` RENAME COLUMN `c` TO `c2`'))
  })

  it('edit: changing the type sends CHANGE COLUMN', async () => {
    const { api } = setup()
    await ready()
    await userEvent.click(within(rowOf('c')).getByRole('button', { name: 'Edit' }))
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'BIGINT')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` CHANGE COLUMN `c` `c` BIGINT')).toBeTruthy()
    await confirmIn('Save')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` CHANGE COLUMN `c` `c` BIGINT'))
  })

  it('Edit is disabled for an unknown type, with a tooltip', async () => {
    setup({ columns: [['a', 'int', 'NO', 'PRI', null, ''], ['g', 'geometry', 'YES', '', null, '']] })
    await screen.findByText('geometry')
    const edit = within(rowOf('g')).getByRole('button', { name: 'Edit' })
    expect(edit).toBeDisabled()
    expect(edit).toHaveAttribute('title', "This column's type can't be edited here")
    expect(within(rowOf('a')).getByRole('button', { name: 'Edit' })).toBeEnabled()
  })

  it('Edit is disabled for an empty-string default, with its own tooltip; Drop still works', async () => {
    setup({ columns: [['a', 'int', 'NO', 'PRI', null, ''], ['e', 'varchar(20)', 'YES', '', '', '']] })
    await waitFor(() => expect(rowOf('e')).toBeTruthy())
    const edit = within(rowOf('e')).getByRole('button', { name: 'Edit' })
    expect(edit).toBeDisabled()
    expect(edit).toHaveAttribute('title', "This column's empty default can't be edited here")
    expect(within(rowOf('e')).getByRole('button', { name: 'Drop' })).toBeEnabled()
  })

  it('trims the rename-index target and disables Rename when only whitespace differs', async () => {
    setup()
    await ready()
    await userEvent.click(within(rowOf('ab')).getByRole('button', { name: 'Rename' }))
    const rename = screen.getByRole('dialog')
    await userEvent.type(within(rename).getByLabelText('Rename to'), ' ab ')
    expect(within(rename).getByRole('button', { name: 'Rename' })).toBeDisabled()
    await userEvent.clear(within(rename).getByLabelText('Rename to'))
    await userEvent.type(within(rename).getByLabelText('Rename to'), ' ab2 ')
    await userEvent.click(within(rename).getByRole('button', { name: 'Rename' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` RENAME INDEX `ab` TO `ab2`')).toBeTruthy()
  })

  it('Drop column shows a danger dialog with DROP COLUMN', async () => {
    const { api } = setup({ inTransaction: true })
    await ready()
    await userEvent.click(within(rowOf('c')).getByRole('button', { name: 'Drop' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('ALTER TABLE `users` DROP COLUMN `c`')).toBeTruthy()
    expect(within(dlg).getByText('This commits the open transaction first.')).toBeTruthy()
    expect(within(dlg).getByRole('button', { name: 'Drop' })).toHaveAttribute('data-variant', 'danger')
    await confirmIn('Drop')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` DROP COLUMN `c`'))
  })

  it('Drop column is disabled on a one-column table', async () => {
    setup({ columns: [['only', 'int', 'NO', '', null, '']], indexes: [] })
    await waitFor(() => expect(rowOf('only')).toBeTruthy())
    const drop = within(rowOf('only')).getByRole('button', { name: 'Drop' })
    expect(drop).toBeDisabled()
    expect(drop).toHaveAttribute('title', 'A table needs at least one column')
  })

  it('renames an index through a name field and the confirm dialog', async () => {
    const { api } = setup()
    await ready()
    expect(within(rowOf('PRIMARY')).queryByRole('button', { name: 'Rename' })).toBeNull()
    await userEvent.click(within(rowOf('ab')).getByRole('button', { name: 'Rename' }))
    const rename = screen.getByRole('dialog')
    const go = within(rename).getByRole('button', { name: 'Rename' })
    expect(go).toBeDisabled()
    await userEvent.type(within(rename).getByLabelText('Rename to'), 'ab2')
    await userEvent.click(go)
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('ALTER TABLE `users` RENAME INDEX `ab` TO `ab2`')).toBeTruthy()
    expect(within(dlg).getByRole('button', { name: 'Rename' })).toHaveAttribute('data-variant', 'primary')
    await confirmIn('Rename')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` RENAME INDEX `ab` TO `ab2`'))
  })

  it('adds a primary key only when there is none', async () => {
    const { api } = setup({ indexes: [['users', 1, 'ab', 1, 'a']], columns: [['a', 'int', 'NO', '', null, ''], ['b', 'int', 'NO', '', null, '']] })
    await screen.findByText('ab')
    const add = screen.getByRole('button', { name: 'Add primary key' })
    expect(add).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'a')
    await userEvent.selectOptions(screen.getByLabelText('Column'), 'b')
    await userEvent.click(add)
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('ALTER TABLE `users` ADD PRIMARY KEY (`a`, `b`)')).toBeTruthy()
    await confirmIn('Add')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` ADD PRIMARY KEY (`a`, `b`)'))
  })

  it('hides Add primary key when PRIMARY exists', async () => {
    setup()
    await ready()
    expect(screen.queryByRole('button', { name: 'Add primary key' })).toBeNull()
  })

  it('drops the primary key', async () => {
    const { api } = setup({ copied: 2 })
    await ready()
    await userEvent.click(within(rowOf('PRIMARY')).getByRole('button', { name: 'Drop' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('ALTER TABLE `users` DROP PRIMARY KEY')).toBeTruthy()
    expect(within(dlg).getByRole('button', { name: 'Drop' })).toHaveAttribute('data-variant', 'danger')
    await confirmIn('Drop')
    await waitFor(() => expect(api.sent).toContain('ALTER TABLE `users` DROP PRIMARY KEY'))
    expect(await screen.findByText('Rebuilt the table: 2 rows copied.')).toBeTruthy()
  })

  it('quotes a backtick in a column name in every statement, and Edit finds it', async () => {
    const { api } = setup({
      columns: [['we`ird', 'int', 'YES', '', null, ''], ['a b', 'int', 'YES', '', null, '']],
      indexes: [['users', 1, 'i`x', 1, 'we`ird']],
    })
    await waitFor(() => expect(rowOf('a b')).toBeTruthy())
    await userEvent.click(within(rowOf('we`ird')).getByRole('button', { name: 'Drop' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` DROP COLUMN `we``ird`')).toBeTruthy()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(within(rowOf('we`ird')).getByRole('button', { name: 'Edit' }))
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'BIGINT')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` CHANGE COLUMN `we``ird` `we``ird` BIGINT')).toBeTruthy()
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(within(rowOf('i`x')).getByRole('button', { name: 'Rename' }))
    await userEvent.type(within(screen.getByRole('dialog')).getByLabelText('Rename to'), 'j`y')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }))
    expect(within(screen.getByRole('dialog')).getByText('ALTER TABLE `users` RENAME INDEX `i``x` TO `j``y`')).toBeTruthy()
    expect(api.sent.filter((s) => s.startsWith('ALTER'))).toEqual([])
  })

  it('server_error_stays_in_dialog: keeps the form values and shows no note', async () => {
    setup({ refuse: 'CHANGE COLUMN', copied: 5 })
    await ready()
    await userEvent.click(within(rowOf('b')).getByRole('button', { name: 'Edit' }))
    const len = screen.getByLabelText('Length')
    await userEvent.clear(len)
    await userEvent.type(len, '5')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await confirmIn('Save')
    const dlg = screen.getByRole('dialog')
    expect(await within(dlg).findByText("ERROR 1406 (22001): Data too long for column 'b'")).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.queryByText(/Rebuilt the table/)).toBeNull()
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }))
    expect((screen.getByLabelText('Length') as HTMLInputElement).value).toBe('5')
  })
})

describe('StructureTab rename table', () => {
  const renameForm = () => within(screen.getByRole('form', { name: 'Rename table' }))

  it('shows RENAME TABLE in a primary dialog and calls onRenamed on success', async () => {
    const { api, onRenamed } = setup()
    await ready()
    await userEvent.type(renameForm().getByLabelText('Rename to'), 'u')
    await userEvent.click(renameForm().getByRole('button', { name: 'Rename' }))
    const dlg = screen.getByRole('dialog')
    expect(within(dlg).getByText('RENAME TABLE `users` TO `u`')).toBeTruthy()
    expect(within(dlg).getByRole('button', { name: 'Rename' })).toHaveAttribute('data-variant', 'primary')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(onRenamed).toHaveBeenCalledWith('u'))
    expect(api.sent).toContain('RENAME TABLE `users` TO `u`')
    expect(screen.queryByText(/Rebuilt the table/)).toBeNull()
    // The old name must not be described again once the rename went through.
    await new Promise((r) => setTimeout(r, 20))
    const after = api.sent.slice(api.sent.indexOf('RENAME TABLE `users` TO `u`') + 1)
    expect(after.filter((s) => s.startsWith('DESCRIBE') || s.startsWith('SHOW INDEX'))).toEqual([])
  })

  it('onRenamed gets the name in the confirmed SQL even if the input changes while the dialog is open', async () => {
    const { onRenamed } = setup()
    await ready()
    await userEvent.type(renameForm().getByLabelText('Rename to'), 'u')
    await userEvent.click(renameForm().getByRole('button', { name: 'Rename' }))
    fireEvent.change(renameForm().getByLabelText('Rename to'), { target: { value: 'other' } })
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }))
    await waitFor(() => expect(onRenamed).toHaveBeenCalledWith('u'))
  })

  it('a 1050 stays in the dialog and does not call onRenamed', async () => {
    const base = makeQuery()
    const api = fakeApi({
      query: (sql) =>
        sql.startsWith('RENAME TABLE')
          ? response([], { error: { sql, code: 1050, sqlState: '42S01', message: "Table 'u' already exists" } })
          : base(sql),
    })
    const onRenamed = vi.fn()
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <StructureTab table="users" onDropped={vi.fn()} onRenamed={onRenamed} />
      </SessionProvider>,
    )
    await ready()
    await userEvent.type(renameForm().getByLabelText('Rename to'), 'u')
    await userEvent.click(renameForm().getByRole('button', { name: 'Rename' }))
    const dlg = screen.getByRole('dialog')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Rename' }))
    expect(await within(dlg).findByText("ERROR 1050 (42S01): Table 'u' already exists")).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(onRenamed).not.toHaveBeenCalled()
  })

  it('the button is disabled for an empty or unchanged name', async () => {
    setup()
    await ready()
    const btn = renameForm().getByRole('button', { name: 'Rename' })
    expect(btn).toBeDisabled()
    await userEvent.type(renameForm().getByLabelText('Rename to'), 'users')
    expect(btn).toBeDisabled()
    await userEvent.type(renameForm().getByLabelText('Rename to'), 'x')
    expect(btn).toBeEnabled()
  })
})
