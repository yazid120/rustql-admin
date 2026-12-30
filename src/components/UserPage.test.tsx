import { useState } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import type { View } from '../session.tsx'
import { UserPage } from './UserPage.tsx'

const INFO = { database: 'blog', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const GRANTS = ['GRANT USAGE ON *.* TO `ana`@`%`', 'GRANT SELECT, INSERT ON `shop`.* TO `ana`@`%` WITH GRANT OPTION', 'GRANT WEIRD THING']

function makeQuery(over?: (sql: string) => QueryResponse | undefined) {
  return (sql: string): QueryResponse => {
    const o = over?.(sql)
    if (o) return o
    if (sql.startsWith('SHOW GRANTS FOR')) return response([rowsResult(sql, ['Grants'], GRANTS.map((g) => [g]))], { database: 'blog' })
    if (sql === 'SHOW DATABASES') return response([rowsResult(sql, ['Database'], [['blog'], ['shop']])], { database: 'blog' })
    if (sql.startsWith('SHOW TABLES FROM')) return response([rowsResult(sql, ['Tables'], [['orders']])], { database: 'blog' })
    return response([okResult(sql, 0)], { database: 'blog' })
  }
}

function setup(query = makeQuery(), inTransaction = false) {
  const api = fakeApi({ query })
  render(
    <SessionProvider api={api} info={{ ...INFO, inTransaction }} onEnded={() => {}}>
      <UserPage user="ana" host="%" onOpen={() => {}} />
    </SessionProvider>,
  )
  return api
}

function Host(p: { onView?(v: View): void }) {
  const [name, setName] = useState('ana')
  return (
    <UserPage
      key={name}
      user={name}
      host="%"
      onOpen={(v) => {
        p.onView?.(v)
        if (v.kind === 'user') setName(v.user)
      }}
    />
  )
}

async function pickShop() {
  await userEvent.selectOptions(screen.getByLabelText('Level'), 'Database')
  await waitFor(() => expect(screen.getByRole('option', { name: 'shop' })).toBeInTheDocument())
  await userEvent.selectOptions(screen.getByLabelText('Database'), 'shop')
}

describe('UserPage', () => {
  it('shows the grants lines', async () => {
    setup()
    expect(await screen.findByRole('heading', { name: 'ana@%' })).toBeInTheDocument()
    const pre = await screen.findByText(/GRANT SELECT, INSERT ON `shop`/)
    expect(pre.tagName).toBe('PRE')
    expect(pre).toHaveTextContent('GRANT WEIRD THING')
  })

  it('editor pre-ticks from the grant at the level', async () => {
    setup()
    await screen.findByText(/GRANT WEIRD THING/)
    await pickShop()
    expect(screen.getByLabelText('SELECT')).toBeChecked()
    expect(screen.getByLabelText('INSERT')).toBeChecked()
    expect(screen.getByLabelText('GRANT OPTION')).toBeChecked()
    expect(screen.getByLabelText('UPDATE')).not.toBeChecked()
  })

  it('apply sends revoke then grant', async () => {
    const api = setup()
    await screen.findByText(/GRANT WEIRD THING/)
    await pickShop()
    await userEvent.click(screen.getByLabelText('INSERT'))
    await userEvent.click(screen.getByLabelText('DELETE'))
    const sql = "REVOKE INSERT ON `shop`.* FROM 'ana'@'%';\nGRANT DELETE ON `shop`.* TO 'ana'@'%'"
    expect(screen.getByLabelText('SQL preview')).toHaveTextContent(sql.replace('\n', ' ').replace(/\s+/g, ' '))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(api.sent).toContain(sql))
  })

  it('nothing to apply disables apply', async () => {
    setup()
    await screen.findByText(/GRANT WEIRD THING/)
    await pickShop()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
  })

  it('table level in another database', async () => {
    const api = setup()
    await screen.findByText(/GRANT WEIRD THING/)
    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Table')
    await waitFor(() => expect(screen.getByRole('option', { name: 'shop' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Database'), 'shop')
    await waitFor(() => expect(screen.getByRole('option', { name: 'orders' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Table'), 'orders')
    await userEvent.click(screen.getByLabelText('SELECT'))
    expect(screen.getByLabelText('SQL preview')).toHaveTextContent("GRANT SELECT ON `shop`.`orders` TO 'ana'@'%'")
    expect(api.sent).toContain('SHOW TABLES FROM `shop`')
    expect(api.sent.some((s) => s.startsWith('USE'))).toBe(false)
  })

  it('global level offers global privileges', async () => {
    setup()
    await screen.findByText(/GRANT WEIRD THING/)
    for (const p of ['CREATE USER', 'RELOAD', 'SUPER']) expect(screen.getByLabelText(p)).toBeInTheDocument()
    await pickShop()
    for (const p of ['CREATE USER', 'RELOAD', 'SUPER']) expect(screen.queryByLabelText(p)).toBeNull()
  })

  it('failed apply shows the error and reloads', async () => {
    const api = setup(
      makeQuery((sql) =>
        sql.startsWith('GRANT')
          ? response([], { database: 'blog', error: { sql, code: 1044, sqlState: '42000', message: 'Access denied' } })
          : undefined,
      ),
    )
    await screen.findByText(/GRANT WEIRD THING/)
    await pickShop()
    await userEvent.click(screen.getByLabelText('DELETE'))
    const before = api.sent.filter((s) => s.startsWith('SHOW GRANTS')).length
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByText('ERROR 1044 (42000): Access denied')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('DELETE')).not.toBeChecked())
    expect(screen.getByLabelText('SELECT')).toBeChecked()
    expect(screen.queryByLabelText('SQL preview')).toBeNull()
    await waitFor(() => expect(api.sent.filter((s) => s.startsWith('SHOW GRANTS')).length).toBe(before + 1))
  })

  it('rename follows the new name', async () => {
    const api = fakeApi({ query: makeQuery() })
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <Host />
      </SessionProvider>,
    )
    await screen.findByText(/GRANT WEIRD THING/)
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.clear(dialog.getByLabelText('New user'))
    await userEvent.type(dialog.getByLabelText('New user'), 'bea')
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    expect(await screen.findByRole('heading', { name: 'bea@%' })).toBeInTheDocument()
    await waitFor(() => expect(api.sent).toContain("SHOW GRANTS FOR 'bea'@'%'"))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByRole('heading', { name: 'bea@%' })).toBeInTheDocument()
  })

  it('drop opens the users view', async () => {
    const views: View[] = []
    const api = fakeApi({ query: makeQuery() })
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <Host onView={(v) => views.push(v)} />
      </SessionProvider>,
    )
    await screen.findByText(/GRANT WEIRD THING/)
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('Type ana@% to confirm'), 'ana@%')
    await userEvent.click(dialog.getByRole('button', { name: 'Drop' }))
    await waitFor(() => expect(views).toContainEqual({ kind: 'users' }))
  })

  it('a refused SHOW DATABASES shows the engine error', async () => {
    setup(
      makeQuery((sql) =>
        sql === 'SHOW DATABASES'
          ? response([], { database: 'blog', error: { sql, code: 1044, sqlState: '42000', message: 'Access denied' } })
          : undefined,
      ),
    )
    await screen.findByText(/GRANT WEIRD THING/)
    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Database')
    expect(await screen.findByText('ERROR 1044 (42000): Access denied')).toBeInTheDocument()
  })
})
