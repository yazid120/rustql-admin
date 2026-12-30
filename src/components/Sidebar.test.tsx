import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { View } from '../session.tsx'
import type { QueryResponse, SessionInfo } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { Sidebar } from './Sidebar.tsx'
import { Workspace } from './Workspace.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }

function makeQuery(start: string | null, inTransaction = false) {
  let db = start
  return (sql: string): QueryResponse => {
    if (sql.startsWith('USE ')) {
      db = /^USE\s+`?(\w+)`?/.exec(sql)![1]
      return response([okResult(sql, 0)], { database: db, inTransaction })
    }
    const opts = { database: db, inTransaction }
    if (sql === 'SHOW DATABASES') return response([rowsResult(sql, ['Database'], [['demo'], ['other']])], opts)
    if (sql === 'SHOW TABLES') return response([rowsResult(sql, ['Tables'], [['users']])], opts)
    if (sql.startsWith('SELECT COUNT(*)')) return response([rowsResult(sql, ['c'], [['3']])], opts)
    return response([], opts)
  }
}

function setup(info: SessionInfo = INFO, q = makeQuery(info.database, info.inTransaction)) {
  const api = fakeApi({ query: q })
  render(
    <SessionProvider api={api} info={info} onEnded={() => {}}>
      <Workspace />
    </SessionProvider>,
  )
  return api
}

const picker = () => screen.findByRole('combobox', { name: 'Database' })

describe('database picker', () => {
  it('picker lists databases and marks the current one', async () => {
    setup()
    const sel = await picker()
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['demo', 'other']))
    expect(sel).toHaveValue('demo')
  })

  it('choosing a database sends USE and reloads tables', async () => {
    const api = setup()
    await userEvent.selectOptions(await picker(), 'other')
    await waitFor(() => expect(api.sent).toContain('USE `other`'))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Database' })).toHaveValue('other'))
    const at = api.sent.indexOf('USE `other`')
    await waitFor(() => expect(api.sent.slice(at + 1)).toContain('SHOW TABLES'))
  })

  it('shows the failure under the picker', async () => {
    setup(INFO, (sql) =>
      sql.startsWith('USE ')
        ? response([], { error: { sql, code: 1049, sqlState: '42000', message: "Unknown database 'other'" } })
        : makeQuery('demo')(sql),
    )
    await userEvent.selectOptions(await picker(), 'other')
    expect(await screen.findByText("ERROR 1049 (42000): Unknown database 'other'")).toBeInTheDocument()
  })

  it('a rejecting switch shows an error and leaves no unhandled rejection', async () => {
    setup(INFO, (sql) => {
      if (sql.startsWith('USE ')) throw new ApiError('lost', 'Connection to RustQL lost.')
      return makeQuery('demo')(sql)
    })
    await userEvent.selectOptions(await picker(), 'other')
    expect(await screen.findByText('Connection to RustQL lost.')).toBeInTheDocument()
  })

  it('USE typed in the SQL tab moves the picker and closes the table view', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: /users/ }))
    await userEvent.click(await screen.findByRole('tab', { name: 'SQL' }))
    const editor = await screen.findByRole('textbox', { name: 'SQL' })
    await userEvent.clear(editor)
    await userEvent.type(editor, 'USE other')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Database' })).toHaveValue('other'))
    expect(await screen.findByText('Select a table, or create a new one.')).toBeInTheDocument()
    expect(screen.getByText('root@% · other @ 127.0.0.1:3307')).toBeInTheDocument()
  })

  it('picker is disabled during a transaction', async () => {
    setup({ ...INFO, inTransaction: true })
    expect(await picker()).toBeDisabled()
    expect(screen.getByText('Commit or roll back to switch database.')).toBeInTheDocument()
  })

  it('no database shows Choose a database and runs no table queries', async () => {
    const api = setup({ ...INFO, database: null })
    expect(await screen.findByText('Choose a database')).toBeInTheDocument()
    expect(await picker()).toHaveValue('')
    expect(screen.getByRole('option', { name: 'No database' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ New table' })).toBeNull()
    await waitFor(() => expect(api.sent).toContain('SHOW DATABASES'))
    expect(api.sent.filter((s) => s !== 'SHOW DATABASES')).toEqual([])
  })

  it('header shows no database', async () => {
    setup({ ...INFO, database: null })
    expect(await screen.findByText('root@% · no database @ 127.0.0.1:3307')).toBeInTheDocument()
  })

  it('Databases button opens the databases view', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Databases' }))
    expect(screen.getByRole('heading', { name: 'Databases' })).toBeInTheDocument()
  })
})

describe('navigation', () => {
  const NAV = ['Databases', 'Users', 'SQL console']

  function show(view: View | null, info: SessionInfo = INFO, q = makeQuery(info.database)) {
    render(
      <SessionProvider api={fakeApi({ query: q })} info={info} onEnded={() => {}}>
        <Sidebar view={view} onOpen={() => {}} />
      </SessionProvider>,
    )
  }
  const current = () =>
    screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'page').map((b) => b.textContent)

  it.each<[View, string]>([
    [{ kind: 'databases' }, 'Databases'],
    [{ kind: 'database', name: 'demo' }, 'Databases'],
    [{ kind: 'users' }, 'Users'],
    [{ kind: 'user', user: 'ana', host: '%' }, 'Users'],
    [{ kind: 'sql' }, 'SQL console'],
  ])('marks where %o belongs', async (view, name) => {
    show(view)
    await screen.findByText('users')
    expect(current()).toEqual([name])
  })

  it('marks only the open table', async () => {
    show({ kind: 'table', table: 'users', tab: 'browse' })
    const table = (await screen.findByText('users')).closest('button')!
    expect(table).toHaveAttribute('aria-current', 'page')
    expect(current()).toHaveLength(1)
  })

  it('is all there without a database', async () => {
    show(null, { ...INFO, database: null })
    await screen.findByText('Choose a database')
    for (const name of NAV) expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  it('shortens a long table name and keeps its count', async () => {
    const long = 'a_very_long_table_name_that_does_not_fit_in_the_sidebar'
    show(null, INFO, (sql) =>
      sql === 'SHOW TABLES' ? response([rowsResult(sql, ['Tables'], [[long]])]) : makeQuery('demo')(sql),
    )
    const name = await screen.findByText(long)
    expect(name).toHaveClass('truncate')
    expect(name).toHaveAttribute('title', long)
    expect(screen.getByText('3')).toHaveClass('shrink-0')
  })
})
