import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import { ApiError } from './api.ts'
import type { QueryResponse } from '../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from './test/fakeApi.ts'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const noSession = () => Promise.reject(new ApiError('none', 'No session'))
const inSession = () => Promise.resolve(INFO)

function tablesQuery(sql: string): QueryResponse {
  if (sql === 'SHOW TABLES') return response([rowsResult(sql, ['Tables_in_demo'], [['users'], ['orders']])])
  if (sql.startsWith('SELECT COUNT(*)'))
    return response([rowsResult('', ['c'], [['12']]), rowsResult('', ['c'], [['340']])])
  return response([])
}

describe('connect screen', () => {
  it('shows defaults, connects and shows the header', async () => {
    const connect = vi.fn(() => Promise.resolve(INFO))
    const api = fakeApi({ session: noSession, connect, query: tablesQuery })
    render(<App api={api} />)
    expect(await screen.findByLabelText('Host')).toHaveValue('127.0.0.1')
    expect(screen.getByLabelText('Port')).toHaveValue('3307')
    expect(screen.getByLabelText('User')).toHaveValue('root')
    expect(screen.getByLabelText('Password')).toHaveValue('')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(connect).toHaveBeenCalledWith({ host: '127.0.0.1', port: 3307, user: 'root', password: '' })
    expect(await screen.findByText('root@% · demo @ 127.0.0.1:3307')).toBeInTheDocument()
  })

  it('shows a connect error', async () => {
    const msg = "Can't reach 127.0.0.1:3307. Is the RustQL server running?"
    const api = fakeApi({ session: noSession, connect: () => Promise.reject(new ApiError('connect', msg)) })
    render(<App api={api} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    expect(await screen.findByText(msg)).toBeInTheDocument()
  })

  it('explains an expired session', async () => {
    const api = fakeApi({ session: () => Promise.reject(new ApiError('expired', 'x')) })
    render(<App api={api} />)
    expect(
      await screen.findByText('Your session ended after 30 minutes idle; any open transaction was rolled back.'),
    ).toBeInTheDocument()
  })
})

describe('header', () => {
  it('header shows the account', async () => {
    const info = { ...INFO, database: 'shop', accountUser: 'ana', accountHost: '%' }
    render(<App api={fakeApi({ session: () => Promise.resolve(info), query: tablesQuery })} />)
    expect(await screen.findByText('ana@% · shop @ 127.0.0.1:3307')).toBeInTheDocument()
  })
})

describe('sidebar', () => {
  it('users button opens the users view', async () => {
    render(<App api={fakeApi({ session: inSession, query: tablesQuery })} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Users' }))
    expect(screen.getByRole('heading', { name: 'Users' })).toBeInTheDocument()
  })


  it('lists tables with counts and refreshes', async () => {
    const api = fakeApi({ session: inSession, query: tablesQuery })
    render(<App api={api} />)
    expect(await screen.findByRole('button', { name: 'users 12' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'orders 340' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ New table' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'SQL console' })).toBeInTheDocument()
    expect(api.sent).toEqual(['SHOW DATABASES', 'SHOW TABLES', 'SELECT COUNT(*) FROM `users`; SELECT COUNT(*) FROM `orders`'])
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('button', { name: 'users 12' })
    expect(api.sent.filter((s) => s === 'SHOW TABLES')).toHaveLength(2)
  })

  it('shows an empty state without sending a count query', async () => {
    const api = fakeApi({
      session: inSession,
      query: (sql) => response([rowsResult(sql, ['Tables_in_demo'], [])]),
    })
    render(<App api={api} />)
    expect(await screen.findByText('No tables yet')).toBeInTheDocument()
    expect(api.sent).toEqual(['SHOW DATABASES', 'SHOW TABLES'])
  })

  it('opens a table on the browse tab', async () => {
    render(<App api={fakeApi({ session: inSession, query: tablesQuery })} />)
    await userEvent.click(await screen.findByRole('button', { name: 'users 12' }))
    expect(screen.getByRole('tab', { name: 'Browse' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Structure' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'SQL' })).toBeInTheDocument()
  })
})

describe('transactions', () => {
  function txApi() {
    let open = false
    return fakeApi({
      session: inSession,
      query: (sql) => {
        if (sql === 'BEGIN') open = true
        if (sql === 'COMMIT' || sql === 'ROLLBACK') open = false
        return response(sql === 'SHOW TABLES' ? [rowsResult(sql, ['t'], [])] : [okResult(sql, 0)], { inTransaction: open })
      },
    })
  }

  async function openTx(api: ReturnType<typeof txApi>) {
    render(<App api={api} />)
    await screen.findByText('No tables yet')
    await userEvent.click(screen.getByRole('button', { name: '+ New table' }))
    // drive a query through the session by clicking Refresh after flipping the state
    await api.query('BEGIN')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    return screen.findByText('Transaction open')
  }

  it('shows the badge, commit and rollback send their SQL', async () => {
    const api = txApi()
    await openTx(api)
    await userEvent.click(screen.getByRole('button', { name: 'Commit' }))
    expect(api.sent).toContain('COMMIT')
    expect(screen.queryByText('Transaction open')).not.toBeInTheDocument()
    await api.query('BEGIN')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText('Transaction open')
    await userEvent.click(screen.getByRole('button', { name: 'Rollback' }))
    expect(api.sent).toContain('ROLLBACK')
  })

  it('shows a failed COMMIT and clears it on the next successful action', async () => {
    let failCommit = true
    const api = fakeApi({
      session: inSession,
      query: (sql) => {
        if (sql === 'COMMIT' && failCommit)
          return response([], { error: { sql, code: 1213, sqlState: '40001', message: 'Deadlock found' }, inTransaction: true })
        return response(sql === 'SHOW TABLES' ? [rowsResult(sql, ['t'], [])] : [okResult(sql, 0)], { inTransaction: true })
      },
    })
    render(<App api={api} />)
    await screen.findByText('No tables yet')
    await userEvent.click(screen.getByRole('button', { name: '+ New table' }))
    await api.query('BEGIN')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText('Transaction open')
    await userEvent.click(screen.getByRole('button', { name: 'Commit' }))
    const header = screen.getByRole('banner')
    expect(await within(header).findByRole('alert')).toHaveTextContent('ERROR 1213 (40001): Deadlock found')
    expect(screen.getByText('Transaction open')).toBeInTheDocument()
    failCommit = false
    await userEvent.click(screen.getByRole('button', { name: 'Rollback' }))
    await waitFor(() => expect(within(header).queryByRole('alert')).not.toBeInTheDocument())
  })

  it('ends the session locally when the disconnect call fails', async () => {
    const api = fakeApi({
      session: inSession,
      disconnect: () => Promise.reject(new Error('network down')),
      query: (sql) => response([rowsResult(sql, ['t'], [])]),
    })
    render(<App api={api} />)
    await screen.findByText('No tables yet')
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(await screen.findByRole('button', { name: 'Connect' })).toBeInTheDocument()
  })

  it('confirms disconnect only inside a transaction', async () => {
    const api = txApi()
    const disconnect = vi.spyOn(api, 'disconnect')
    await openTx(api)
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Disconnecting rolls back the open transaction.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    expect(disconnect).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Connect' })).toBeInTheDocument()
  })

  it('disconnects straight away without a transaction', async () => {
    const api = fakeApi({ session: inSession, query: (sql) => response([rowsResult(sql, ['t'], [])]) })
    render(<App api={api} />)
    await screen.findByText('No tables yet')
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Connect' })).toBeInTheDocument()
  })
})

describe('lost connection', () => {
  it('shows the banner and reconnects', async () => {
    let fail = true
    const reconnect = vi.fn(() => Promise.resolve(INFO))
    const api = fakeApi({
      session: inSession,
      reconnect,
      query: (sql) => {
        if (fail) return Promise.reject(new ApiError('lost', 'Lost connection to RustQL'))
        return tablesQuery(sql)
      },
    })
    render(<App api={api} />)
    expect(await screen.findByText('Lost connection to RustQL')).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    expect(reconnect).toHaveBeenCalled()
    await screen.findByRole('button', { name: 'users 12' })
    expect(screen.queryByText('Lost connection to RustQL')).not.toBeInTheDocument()
  })
})

describe('rename table', () => {
  it('rename_resets_table_view: reopens on Structure under the new name, Browse is page 1', async () => {
    const renamed = { done: false }
    const api = fakeApi({
      session: inSession,
      query: (sql) => {
        const name = renamed.done ? 'u' : 't'
        if (sql === 'SHOW TABLES') return response([rowsResult(sql, ['Tables_in_demo'], [[name]])])
        if (sql.startsWith('SELECT COUNT(*)')) return response([rowsResult('', ['c'], [['120']])])
        if (sql.startsWith('SELECT * FROM')) return response([rowsResult(sql, ['id'], [['1']])])
        if (sql.startsWith('DESCRIBE')) return response([rowsResult(sql, ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'], [['id', 'int', 'NO', 'PRI', null, '']])])
        if (sql.startsWith('SHOW INDEX')) return response([rowsResult(sql, ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name'], [[name, 0, 'PRIMARY', 1, 'id']])])
        if (sql.startsWith('RENAME TABLE')) {
          renamed.done = true
          return response([okResult(sql, 0)])
        }
        return response([])
      },
    })
    render(<App api={api} />)
    await userEvent.click(await screen.findByRole('button', { name: 't 120' }))
    await screen.findByText('rows 1-50 of 120')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(api.sent).toContain('SELECT * FROM `t` ORDER BY `id` ASC LIMIT 50 OFFSET 50'))
    await userEvent.click(screen.getByRole('tab', { name: 'Structure' }))
    const form = within(await screen.findByRole('form', { name: 'Rename table' }))
    await userEvent.type(form.getByLabelText('Rename to'), 'u')
    await userEvent.click(form.getByRole('button', { name: 'Rename' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }))
    expect(await screen.findByRole('heading', { name: 'u' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Structure' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('tab', { name: 'Browse' }))
    await waitFor(() => expect(api.sent).toContain('SELECT * FROM `u` ORDER BY `id` ASC LIMIT 50 OFFSET 0'))
    expect(api.sent.filter((s) => s.includes('`u`') && s.startsWith('SELECT *')).every((s) => s.endsWith('OFFSET 0'))).toBe(true)
    const afterRename = api.sent.slice(api.sent.indexOf('RENAME TABLE `t` TO `u`') + 1)
    expect(afterRename.filter((s) => s.includes('`t`'))).toEqual([])
  })
})
