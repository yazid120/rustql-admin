import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { ApiError } from '../api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { DatabasePage } from './DatabasePage.tsx'

const COLS = ['Database', 'Tables', 'Data_length', 'Log_length', 'Total_length', 'Create_time', 'Format']
const DESC = ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra']
const IDX = ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name']

function makeQuery(opts: { inTransaction?: boolean; statusRows?: (string | number | null)[][] } = {}) {
  let db = 'shop'
  return (sql: string): QueryResponse => {
    const o = { database: db, inTransaction: opts.inTransaction ?? false }
    if (sql.startsWith('USE ')) {
      db = /`(\w+)`/.exec(sql)![1]
      return response([okResult(sql, 0)], { database: db, inTransaction: false })
    }
    if (sql.startsWith('SHOW CREATE DATABASE')) {
      return response([rowsResult(sql, ['Database', 'Create Database'], [['x', 'CREATE DATABASE `x`']])], o)
    }
    if (sql.startsWith('SHOW DATABASE STATUS LIKE')) {
      const rows = opts.statusRows ?? [['blog', 5, 2048, 100, 2148, '2026-01-02 03:04:05', 3]]
      return response([rowsResult(sql, COLS, rows)], o)
    }
    if (sql === 'SHOW TABLES') return response([rowsResult(sql, ['Tables'], [['orders'], ['items']])], o)
    if (sql.startsWith('SELECT COUNT(*) FROM `orders`')) {
      return response([rowsResult('', ['c'], [[7]]), rowsResult('', ['c'], [[42]])], o)
    }
    if (sql === 'DESCRIBE `orders`') {
      return response([rowsResult(sql, DESC, [['id', 'int', 'NO', 'PRI', null, ''], ['part', 'int', 'NO', 'PRI', null, ''], ['n', 'int', 'YES', '', null, '']])], o)
    }
    if (sql === 'DESCRIBE `items`') return response([rowsResult(sql, DESC, [['a', 'int', 'NO', '', null, '']])], o)
    if (sql === 'SHOW INDEX FROM `orders`') {
      return response([rowsResult(sql, IDX, [['orders', 0, 'PRIMARY', 2, 'part'], ['orders', 0, 'PRIMARY', 1, 'id'], ['orders', 1, 'n_idx', 1, 'n']])], o)
    }
    if (sql === 'SHOW INDEX FROM `items`') return response([rowsResult(sql, IDX, [])], o)
    return response([], o)
  }
}

function setup(name: string, q = makeQuery()) {
  const api = fakeApi({ query: q })
  render(
    <SessionProvider api={api} info={{ database: 'shop', server: 's', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }} onEnded={() => {}}>
      <DatabasePage name={name} />
    </SessionProvider>,
  )
  return api
}

describe('DatabasePage', () => {
  it('a rejecting switch shows an error and leaves no unhandled rejection', async () => {
    const user = userEvent.setup()
    const base = makeQuery()
    setup('blog', (sql) => {
      if (sql.startsWith('USE ')) throw new ApiError('lost', 'Connection to RustQL lost.')
      return base(sql)
    })
    await user.click(await screen.findByRole('button', { name: 'Switch to this database' }))
    expect(await screen.findByText('Connection to RustQL lost.')).toBeInTheDocument()
  })

  it('stops sending table queries once the effect is cancelled', async () => {
    const base = makeQuery()
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const api = fakeApi({
      query: async (sql) => {
        if (sql === 'DESCRIBE `orders`') await gate
        return base(sql)
      },
    })
    const view = render(
      <SessionProvider api={api} info={{ database: 'shop', server: 's', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }} onEnded={() => {}}>
        <DatabasePage name="shop" />
      </SessionProvider>,
    )
    await waitFor(() => expect(api.sent).toContain('DESCRIBE `orders`'))
    view.unmount()
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(api.sent).not.toContain('SHOW INDEX FROM `orders`')
    expect(api.sent).not.toContain('DESCRIBE `items`')
  })

  it('shows the create statement and status', async () => {
    const api = setup('blog')
    expect(await screen.findByText('CREATE DATABASE `x`')).toBeInTheDocument()
    expect(api.sent).toContain('SHOW CREATE DATABASE `blog`')
    expect(api.sent).toContain("SHOW DATABASE STATUS LIKE 'blog'")
    expect(await screen.findByText('2.1 KB')).toHaveAttribute('title', '2148 bytes')
    expect(screen.getByText('5', { selector: 'dd' })).toBeInTheDocument()
  })

  it('picks the exact row when LIKE matches more', async () => {
    setup('a_b', makeQuery({ statusRows: [['axb', 9, 1, 1, 5, null, 3], ['a_b', 4, 1, 1, 3000, null, 3]] }))
    expect(await screen.findByText('2.9 KB')).toBeInTheDocument()
    expect(screen.getByText('unknown')).toBeInTheDocument()
    expect(screen.getByText('4', { selector: 'dd' })).toBeInTheDocument()
  })

  it('current database shows table metadata', async () => {
    setup('SHOP')
    const row = await screen.findByRole('row', { name: /orders/ })
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent)
    expect(cells).toEqual(['orders', '7', '3', '2', 'id, part'])
    const other = screen.getByRole('row', { name: /items/ })
    expect(within(other).getAllByRole('cell').map((c) => c.textContent)).toEqual(['items', '42', '1', '0', ''])
    expect(screen.queryByRole('button', { name: 'Switch to this database' })).toBeNull()
  })

  it('other database offers a switch button, disabled during a transaction', async () => {
    const user = userEvent.setup()
    setup('blog')
    await user.click(await screen.findByRole('button', { name: 'Switch to this database' }))
    expect(await screen.findByRole('row', { name: /orders/ })).toBeInTheDocument()
  })

  it('disables the switch during a transaction', async () => {
    setup('blog', makeQuery({ inTransaction: true }))
    await waitFor(() => expect(screen.getByText('Commit or roll back to switch database.')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Switch to this database' })).toBeDisabled()
  })
})
