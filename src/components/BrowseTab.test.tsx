import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse, StatementResult } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { BrowseTab } from './BrowseTab.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const DUP = { sql: '', code: 1062, sqlState: '23000', message: "Duplicate entry '4' for key 'PRIMARY'" }

interface Db {
  total: number
  noPk?: boolean
  updateAffected?: number
  deleteAffected?: number
  byPkCount?: string
  fail?: boolean
  firstName?: string | null
}

function makeQuery(db: Db) {
  return (sql: string): QueryResponse => {
    const out = (r: StatementResult) => response([r])
    if (sql.startsWith('DESCRIBE'))
      return out(
        rowsResult(sql, ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'], [
          ['id', 'int', 'NO', db.noPk ? '' : 'PRI', null, 'auto_increment'],
          ['name', 'varchar(20)', 'YES', '', null, ''],
          ['big', 'bigint', 'YES', '', null, ''],
        ]),
      )
    if (sql.startsWith('SHOW INDEX'))
      return out(
        rowsResult(
          sql,
          ['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name'],
          db.noPk ? [] : [['users', 0, 'PRIMARY', 1, 'id']],
        ),
      )
    if (sql.includes('WHERE') && sql.startsWith('SELECT COUNT(*)'))
      return out(rowsResult(sql, ['c'], [[db.byPkCount ?? '1']]))
    if (sql.startsWith('SELECT COUNT(*)')) return out(rowsResult(sql, ['c'], [[String(db.total)]]))
    if (sql.startsWith('SELECT *')) {
      const offset = Number(/OFFSET (\d+)/.exec(sql)?.[1] ?? 0)
      const n = Math.max(0, Math.min(50, db.total - offset))
      const rows = Array.from({ length: n }, (_, i) => [
        offset + i + 1,
        offset + i === 0 ? (db.firstName === undefined ? null : db.firstName) : `n${offset + i + 1}`,
        '9223372036854775807',
      ])
      return out(rowsResult(sql, ['id', 'name', 'big'], rows))
    }
    if (db.fail) return response([], { error: { ...DUP, sql } })
    if (sql.startsWith('UPDATE')) return out(okResult(sql, db.updateAffected ?? 1))
    if (sql.startsWith('DELETE')) {
      const n = db.deleteAffected ?? 1
      db.total -= n
      return out(okResult(sql, n))
    }
    if (sql.startsWith('INSERT')) return out(okResult(sql, 1, 4))
    return response([])
  }
}

function setup(db: Db) {
  const api = fakeApi({ query: makeQuery(db) })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <BrowseTab table="users" />
    </SessionProvider>,
  )
  return api
}

const FIRST_PAGE = 'SELECT * FROM `users` ORDER BY `id` ASC LIMIT 50 OFFSET 0'

describe('first load', () => {
  it('sends the four statements and renders the page', async () => {
    const api = setup({ total: 340 })
    expect(await screen.findByText('rows 1-50 of 340')).toBeInTheDocument()
    expect(api.sent).toEqual([
      'DESCRIBE `users`',
      'SHOW INDEX FROM `users`',
      'SELECT COUNT(*) FROM `users`',
      FIRST_PAGE,
    ])
    const nullCell = screen.getByText('NULL', { selector: '[data-null]' })
    expect(nullCell).toBeInTheDocument()
    expect(screen.getAllByText('9223372036854775807').length).toBe(50)
  })

  it('renders the string NULL as plain text', async () => {
    setup({ total: 3, firstName: 'NULL' })
    await screen.findByText('rows 1-3 of 3')
    expect(screen.queryByText('NULL', { selector: '[data-null]' })).not.toBeInTheDocument()
    expect(screen.getByText('NULL')).toBeInTheDocument()
  })
})

describe('sorting and paging', () => {
  it('sorts ASC then DESC on repeated header clicks', async () => {
    const api = setup({ total: 340 })
    await screen.findByText('rows 1-50 of 340')
    await userEvent.click(screen.getByRole('button', { name: 'name' }))
    await waitFor(() => expect(api.sent.at(-1)).toBe('SELECT * FROM `users` ORDER BY `name` ASC LIMIT 50 OFFSET 0'))
    await userEvent.click(screen.getByRole('button', { name: 'name' }))
    await waitFor(() => expect(api.sent.at(-1)).toBe('SELECT * FROM `users` ORDER BY `name` DESC LIMIT 50 OFFSET 0'))
  })

  it('pages with Next and shows first, last and current +-2', async () => {
    const api = setup({ total: 340 })
    await screen.findByText('rows 1-50 of 340')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('rows 51-100 of 340')).toBeInTheDocument()
    expect(api.sent.at(-1)).toContain('OFFSET 50')
    const pager = screen.getByRole('navigation', { name: 'Pages' })
    const labels = within(pager).getAllByRole('button').map((b) => b.textContent)
    expect(labels).toEqual(['Prev', '1', '2', '3', '4', '7', 'Next'])
  })
})

describe('table without a primary key', () => {
  it('explains and hides Edit and Delete', async () => {
    setup({ total: 3, noPk: true })
    await screen.findByText('rows 1-3 of 3')
    expect(screen.getByText('Rows can be edited or deleted only in tables with a primary key.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Insert row' })).toBeInTheDocument()
  })
})

describe('edit', () => {
  it('previews, runs only changed columns and reloads', async () => {
    const api = setup({ total: 340, firstName: 'ann' })
    await screen.findByText('rows 1-50 of 340')
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!)
    const name = screen.getByLabelText('name')
    await userEvent.clear(name)
    await userEvent.type(name, 'zed')
    const update = "UPDATE `users` SET `name` = 'zed' WHERE `id` = 1"
    expect(screen.getByText(update)).toBeInTheDocument()
    const before = api.sent.length
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent.length).toBeGreaterThan(before + 1))
    expect(api.sent[before]).toBe(update)
    expect(api.sent.at(-1)).toBe(FIRST_PAGE)
    expect(screen.queryByLabelText('name')).not.toBeInTheDocument()
  })

  it('sends nothing and closes when nothing changed', async () => {
    const api = setup({ total: 3, firstName: 'ann' })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!)
    const before = api.sent.length
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(api.sent.length).toBe(before)
    expect(screen.queryByLabelText('name')).not.toBeInTheDocument()
  })

  it('reports a vanished row when the update hits 0 and the count is 0', async () => {
    const api = setup({ total: 3, firstName: 'ann', updateAffected: 0, byPkCount: '0' })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!)
    await userEvent.type(screen.getByLabelText('name'), 'x')
    const before = api.sent.length
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('This row no longer exists')).toBeInTheDocument()
    expect(api.sent[before + 1]).toBe('SELECT COUNT(*) FROM `users` WHERE `id` = 1')
    await waitFor(() => expect(api.sent.at(-1)).toContain('SELECT * FROM `users`'))
    expect(api.sent.length).toBeGreaterThan(before + 2)
  })

  it('treats a 0-row update as done when the row still exists', async () => {
    setup({ total: 3, firstName: 'ann', updateAffected: 0, byPkCount: '1' })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!)
    await userEvent.type(screen.getByLabelText('name'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(screen.queryByLabelText('name')).not.toBeInTheDocument())
    expect(screen.queryByText('This row no longer exists')).not.toBeInTheDocument()
  })
})

describe('delete', () => {
  it('confirms in a dialog showing the statement', async () => {
    const api = setup({ total: 3 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]!)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('DELETE FROM `users` WHERE `id` = 1')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.sent).toContain('DELETE FROM `users` WHERE `id` = 1'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('sends one DELETE when the confirm button is double-clicked', async () => {
    const db: Db = { total: 3 }
    const base = makeQuery(db)
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const api = fakeApi({
      query: async (sql) => {
        if (sql.startsWith('DELETE')) await gate
        return base(sql)
      },
    })
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <BrowseTab table="users" />
      </SessionProvider>,
    )
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]!)
    await userEvent.dblClick(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.sent.filter((q) => q.startsWith('DELETE'))).toHaveLength(1)
    expect(screen.queryByText('This row no longer exists')).not.toBeInTheDocument()
  })

  it('reports a vanished row when 0 rows were deleted', async () => {
    setup({ total: 3, deleteAffected: 0 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]!)
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('This row no longer exists')).toBeInTheDocument()
  })

  it('loads the previous page when the last page empties', async () => {
    const api = setup({ total: 301 })
    await screen.findByText('rows 1-50 of 301')
    await userEvent.click(screen.getByRole('button', { name: '7' }))
    await screen.findByText('rows 301-301 of 301')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('rows 251-300 of 300')).toBeInTheDocument()
    expect(api.sent.at(-1)).toContain('OFFSET 250')
  })
})

describe('insert', () => {
  it('leaves the auto id empty with an auto hint and omits it', async () => {
    const api = setup({ total: 3 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getByRole('button', { name: 'Insert row' }))
    const id = screen.getByLabelText('id')
    expect(id).toHaveValue(null)
    expect(id).toHaveAttribute('placeholder', 'auto')
    await userEvent.type(screen.getByLabelText('name'), 'ann')
    const sql = "INSERT INTO `users` (`name`) VALUES ('ann')"
    expect(screen.getByText(sql)).toBeInTheDocument()
    const before = api.sent.length
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent[before]).toBe(sql))
    await waitFor(() => expect(screen.queryByLabelText('id')).not.toBeInTheDocument())
  })

  it('validates a whole number and sends nothing', async () => {
    const api = setup({ total: 3 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getByRole('button', { name: 'Insert row' }))
    await userEvent.type(screen.getByLabelText('id'), '4.2')
    expect(screen.getByText('id must be a whole number')).toBeInTheDocument()
    const before = api.sent.length
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(api.sent.length).toBe(before)
  })

  it('asks for at least one column when all are empty', async () => {
    setup({ total: 3 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getByRole('button', { name: 'Insert row' }))
    expect(screen.getByText('Fill in at least one column')).toBeInTheDocument()
  })

  it('shows SQL errors near the form and keeps it open', async () => {
    setup({ total: 3, fail: true })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getByRole('button', { name: 'Insert row' }))
    await userEvent.type(screen.getByLabelText('name'), 'ann')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText(/^ERROR 1062 \(23000\): /)).toBeInTheDocument()
    expect(screen.getByLabelText('name')).toBeInTheDocument()
  })
})

describe('NULL checkbox', () => {
  it('writes NULL into the preview and disables the input', async () => {
    setup({ total: 3 })
    await screen.findByText('rows 1-3 of 3')
    await userEvent.click(screen.getByRole('button', { name: 'Insert row' }))
    await userEvent.click(screen.getByLabelText('name is NULL'))
    expect(screen.getByText('INSERT INTO `users` (`name`) VALUES (NULL)')).toBeInTheDocument()
    expect(screen.getByLabelText('name')).toBeDisabled()
    expect(screen.queryByLabelText('id is NULL')).not.toBeInTheDocument()
  })
})
