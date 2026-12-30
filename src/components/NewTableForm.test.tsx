import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { createTable } from '../sql/build.ts'
import type { ColumnDef } from '../sql/build.ts'
import { fakeApi, okResult, response } from '../test/fakeApi.ts'
import { NewTableForm } from './NewTableForm.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const BOOM = { sql: '', code: 1050, sqlState: '42S01', message: "Table 'users' already exists" }

const def = (o: Partial<ColumnDef>): ColumnDef => ({
  name: 'c', type: 'INT', length: null, notNull: false, defaultText: '', autoIncrement: false, primaryKey: false, unique: false, ...o,
})
const ID = def({ name: 'id', notNull: true, autoIncrement: true, primaryKey: true })
const EMAIL = def({ name: 'email', type: 'VARCHAR', length: 80, unique: true })

function setup(query: (sql: string) => QueryResponse | Promise<QueryResponse> = (sql) => response([okResult(sql, 0)])) {
  const api = fakeApi({ query })
  const onCreated = vi.fn()
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <NewTableForm onCreated={onCreated} />
    </SessionProvider>,
  )
  return { api, onCreated }
}

const preview = () => screen.getByLabelText('SQL preview').textContent

async function fillUsers(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Table name'), 'users')
  await user.click(screen.getByRole('button', { name: 'Add column' }))
  const rows = screen.getAllByRole('group')
  await user.type(within(rows[1]).getByLabelText('Column name'), 'email')
  await user.selectOptions(within(rows[1]).getByLabelText('Type'), 'VARCHAR')
  await user.type(within(rows[1]).getByLabelText('Length'), '80')
  await user.click(within(rows[1]).getByLabelText('Unique'))
}

describe('NewTableForm', () => {
  it('starts with one id column: INT, not null, auto increment, primary key', () => {
    setup()
    const row = screen.getByRole('group')
    expect((within(row).getByLabelText('Column name') as HTMLInputElement).value).toBe('id')
    expect((within(row).getByLabelText('Type') as HTMLSelectElement).value).toBe('INT')
    expect((within(row).getByLabelText('Not null') as HTMLInputElement).checked).toBe(true)
    expect((within(row).getByLabelText('Auto increment') as HTMLInputElement).checked).toBe(true)
    expect((within(row).getByLabelText('Primary key') as HTMLInputElement).checked).toBe(true)
  })

  it('previews exactly the createTable output as the form changes', async () => {
    const user = userEvent.setup()
    setup()
    await fillUsers(user)
    expect(preview()).toBe(createTable('users', [ID, EMAIL]))
  })

  it('shows the length input only for VARCHAR', async () => {
    const user = userEvent.setup()
    setup()
    const row = screen.getByRole('group')
    expect(within(row).queryByLabelText('Length')).toBeNull()
    await user.selectOptions(within(row).getByLabelText('Type'), 'VARCHAR')
    expect(within(row).getByLabelText('Length')).toBeTruthy()
    await user.selectOptions(within(row).getByLabelText('Type'), 'TEXT')
    expect(within(row).queryByLabelText('Length')).toBeNull()
  })

  it('removing a column updates the preview', async () => {
    const user = userEvent.setup()
    setup()
    await fillUsers(user)
    await user.click(within(screen.getAllByRole('group')[1]).getByRole('button', { name: 'Remove column' }))
    expect(preview()).toBe(createTable('users', [ID]))
  })

  it('shows the validation message instead of the preview and disables Create', async () => {
    const user = userEvent.setup()
    setup()
    await user.type(screen.getByLabelText('Table name'), 'users')
    await user.selectOptions(within(screen.getByRole('group')).getByLabelText('Type'), 'VARCHAR')
    expect(screen.getByRole('alert').textContent).toBe('id needs a length')
    expect(screen.queryByLabelText('SQL preview')).toBeNull()
    expect((screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Create sends the previewed SQL and reports the table', async () => {
    const user = userEvent.setup()
    const { api, onCreated } = setup()
    await fillUsers(user)
    const sql = preview()
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('users'))
    expect(api.sent).toEqual([sql])
  })

  it('a SQL failure shows ERROR and keeps the form', async () => {
    const user = userEvent.setup()
    const { onCreated } = setup((sql) => response([], { error: { ...BOOM, sql } }))
    await fillUsers(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect((await screen.findByRole('alert')).textContent).toBe("ERROR 1050 (42S01): Table 'users' already exists")
    expect(onCreated).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Table name') as HTMLInputElement).value).toBe('users')
    expect(screen.getAllByRole('group').length).toBe(2)
  })

  it('a double click sends CREATE once', async () => {
    const user = userEvent.setup()
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const { api, onCreated } = setup(async (sql) => {
      await gate
      return response([okResult(sql, 0)])
    })
    await fillUsers(user)
    const create = screen.getByRole('button', { name: 'Create' })
    await user.dblClick(create)
    release()
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(api.sent.length).toBe(1)
  })
})
