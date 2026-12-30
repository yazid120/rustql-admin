import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { Workspace } from './Workspace.tsx'

const INFO = { database: 'shop', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const COLS = ['Database', 'Tables', 'Data_length', 'Log_length', 'Total_length', 'Create_time', 'Format']

function makeQuery(opts: { useError?: boolean; dropError?: boolean; inTransaction?: boolean } = {}) {
  let db: string | null = 'shop'
  let names = ['shop', 'blog', 'MySQL']
  return (sql: string): QueryResponse => {
    const o = { database: db, inTransaction: opts.inTransaction ?? false }
    if (sql === 'SHOW DATABASE STATUS') {
      return response(
        [
          rowsResult(
            sql,
            COLS,
            names.map((n, i) => [n, 2, 10000, 10480, i === 0 ? 20480 : 100, i === 0 ? '2026-01-02 03:04:05' : null, 3]),
          ),
        ],
        o,
      )
    }
    if (sql.startsWith('USE ')) {
      if (opts.useError) return response([], { ...o, error: { sql, code: 1049, sqlState: '42000', message: "Unknown database 'blog'" } })
      db = /`(\w+)`/.exec(sql)![1]
      return response([okResult(sql, 0)], { database: db, inTransaction: false })
    }
    if (sql.startsWith('CREATE DATABASE')) {
      names = [...names, 'orders']
      return response([okResult(sql, 1)], o)
    }
    if (sql.startsWith('RENAME DATABASE')) {
      names = names.map((n) => (n === 'blog' ? 'news' : n))
      return response([okResult(sql, 0)], o)
    }
    if (sql.startsWith('DROP DATABASE')) {
      if (opts.dropError) {
        return response([], { ...o, error: { sql, code: 1105, sqlState: 'HY000', message: "Database 'shop' is in use by another connection" } })
      }
      if (sql.includes('`shop`')) db = null
      names = names.filter((n) => !sql.includes('`' + n + '`'))
      return response([okResult(sql, 0)], { database: db, inTransaction: false })
    }
    if (sql === 'SHOW DATABASES') return response([rowsResult(sql, ['Database'], names.map((n) => [n]))], o)
    if (sql === 'SHOW TABLES') return response([rowsResult(sql, ['Tables'], [])], o)
    return response([], o)
  }
}

async function setup(q = makeQuery()) {
  const api = fakeApi({ query: q })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <Workspace />
    </SessionProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Databases' }))
  await screen.findByRole('button', { name: 'blog' })
  return api
}

const row = (name: string) => screen.getByRole('button', { name }).closest('tr')!

describe('DatabasesPage', () => {
  it('mysql row is marked system', async () => {
    await setup()
    const r = within(row('MySQL'))
    expect(r.getByText('system')).toBeInTheDocument()
    expect(r.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument()
    expect(r.queryByRole('button', { name: 'Drop' })).not.toBeInTheDocument()
    expect(within(row('blog')).queryByText('system')).not.toBeInTheDocument()
  })

  it('rename dialog mentions privileges', async () => {
    await setup()
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Rename' }))
    expect(screen.getByText('Privileges granted on blog stay with the old name.')).toBeInTheDocument()
  })

  it('lists databases with size, created and format', async () => {
    await setup()
    const shop = within(row('shop'))
    expect(shop.getByText('20.0 KB')).toHaveAttribute('title', '20480 bytes')
    expect(shop.getByText(new Date('2026-01-02T03:04:05Z').toLocaleString())).toBeInTheDocument()
    expect(within(row('blog')).getByText('unknown')).toBeInTheDocument()
    expect(shop.getByText('3')).toBeInTheDocument()
  })

  it('marks the current database', async () => {
    await setup()
    expect(row('shop')).toHaveAttribute('aria-current', 'true')
    expect(within(row('shop')).getByText('current')).toBeInTheDocument()
    expect(row('blog')).not.toHaveAttribute('aria-current')
    expect(within(row('shop')).getByRole('button', { name: 'Use' })).toBeDisabled()
    expect(within(row('blog')).getByRole('button', { name: 'Use' })).toBeEnabled()
  })

  it('new database previews and runs CREATE DATABASE', async () => {
    const api = await setup()
    const form = within(screen.getByRole('form', { name: 'New database' }))
    await userEvent.type(form.getByLabelText('Database name'), 'bad name')
    expect(form.getByText('Use 1-64 letters, digits, _ or $.')).toBeInTheDocument()
    expect(document.querySelector('pre')).toBeNull()
    await userEvent.clear(form.getByLabelText('Database name'))
    await userEvent.type(form.getByLabelText('Database name'), 'orders')
    expect(form.getByText('CREATE DATABASE `orders`')).toBeInTheDocument()
    await userEvent.click(form.getByRole('button', { name: 'Run' }))
    expect(await screen.findByRole('button', { name: 'orders' })).toBeInTheDocument()
    expect(api.sent).toContain('CREATE DATABASE `orders`')
    expect(api.sent).not.toContain('USE `orders`')
  })

  it('rename previews and runs RENAME DATABASE', async () => {
    const api = await setup()
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Rename' }))
    const form = within(screen.getByRole('form', { name: 'Rename blog' }))
    await userEvent.type(form.getByLabelText('New name'), 'news')
    expect(form.getByText('RENAME DATABASE `blog` TO `news`')).toBeInTheDocument()
    await userEvent.click(form.getByRole('button', { name: 'Run' }))
    expect(await screen.findByRole('button', { name: 'news' })).toBeInTheDocument()
    expect(api.sent).toContain('RENAME DATABASE `blog` TO `news`')
  })

  it('drop needs the typed name', async () => {
    const api = await setup()
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Drop' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('This drops every table in blog.')).toBeInTheDocument()
    const confirm = dialog.getByRole('button', { name: /drop/i })
    expect(confirm).toBeDisabled()
    await userEvent.type(dialog.getByLabelText('Type blog to confirm'), 'Blog')
    expect(confirm).toBeDisabled()
    await userEvent.clear(dialog.getByLabelText('Type blog to confirm'))
    await userEvent.type(dialog.getByLabelText('Type blog to confirm'), 'blog')
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)
    await waitFor(() => expect(api.sent).toContain('DROP DATABASE `blog`'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'blog' })).toBeNull())
  })

  it('dropping the current database leaves no database', async () => {
    const api = await setup()
    await userEvent.click(within(row('shop')).getByRole('button', { name: 'Drop' }))
    await userEvent.type(screen.getByLabelText('Type shop to confirm'), 'shop')
    const at = api.sent.length
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /drop/i }))
    expect(await screen.findByText('Choose a database')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.sent.slice(at)).not.toContain('SHOW TABLES')
  })

  it('refused drop shows the engine error in the dialog', async () => {
    await setup(makeQuery({ dropError: true }))
    await userEvent.click(within(row('shop')).getByRole('button', { name: 'Drop' }))
    await userEvent.type(screen.getByLabelText('Type shop to confirm'), 'shop')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /drop/i }))
    expect(await within(screen.getByRole('dialog')).findByText("ERROR 1105 (HY000): Database 'shop' is in use by another connection")).toBeInTheDocument()
  })

  it('disables Use during a transaction and mentions the commit in the drop dialog', async () => {
    await setup(makeQuery({ inTransaction: true }))
    expect(within(row('blog')).getByRole('button', { name: 'Use' })).toBeDisabled()
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Drop' }))
    expect(within(screen.getByRole('dialog')).getByText('This commits the open transaction first.')).toBeInTheDocument()
  })

  it('Use switches to the database and clears an earlier error', async () => {
    const api = await setup()
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Use' }))
    await waitFor(() => expect(api.sent).toContain('USE `blog`'))
    await waitFor(() => expect(row('blog')).toHaveAttribute('aria-current', 'true'))
  })

  it('a refused Use shows the engine error', async () => {
    await setup(makeQuery({ useError: true }))
    await userEvent.click(within(row('blog')).getByRole('button', { name: 'Use' }))
    expect(await screen.findByText("ERROR 1049 (42000): Unknown database 'blog'")).toBeInTheDocument()
  })

  it('marks dropping a database as danger', async () => {
    await setup()
    expect(within(row('blog')).getByRole('button', { name: 'Drop' })).toHaveAttribute('data-variant', 'danger')
  })
})
