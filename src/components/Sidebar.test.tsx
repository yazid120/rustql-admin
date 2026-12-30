import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse, SessionInfo } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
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
