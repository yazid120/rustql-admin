import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api.ts'
import { SessionProvider } from '../session.tsx'
import type { EndReason } from '../session.tsx'
import type { QueryResponse, UsersResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { Workspace } from './Workspace.tsx'

const INFO = { database: 'shop', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const REFUSED: UsersResponse = {
  error: { sql: 'SELECT User, Host FROM mysql.user', code: 1044, sqlState: '42000', message: "Access denied for user 'ana'@'localhost' to database 'mysql'" },
}

function makeQuery(opts: { inTransaction?: boolean; refuseRoot?: boolean } = {}) {
  return (sql: string): QueryResponse => {
    const o = { database: 'shop', inTransaction: opts.inTransaction ?? false }
    if (sql.startsWith('SHOW GRANTS FOR')) {
      if (sql.includes("'root'")) {
        if (opts.refuseRoot) return response([], { ...o, error: { sql, code: 1044, sqlState: '42000', message: 'Access denied' } })
        return response([rowsResult(sql, ['Grants'], [["GRANT ALL PRIVILEGES ON *.* TO `root`@`%` WITH GRANT OPTION"]])], o)
      }
      return response([rowsResult(sql, ['Grants'], [["GRANT SELECT ON `shop`.* TO `ana`@`%`"]])], o)
    }
    if (sql.startsWith('CREATE USER') || sql.startsWith('DROP USER') || sql.startsWith('ALTER USER') || sql.startsWith('RENAME USER')) {
      return response([okResult(sql, 0)], o)
    }
    return response([], o)
  }
}

async function setup(
  opts: { users?: UsersResponse; query?: (sql: string) => QueryResponse; self?: { accountUser: string; accountHost: string } } = {},
) {
  const ended = vi.fn<(r: EndReason) => void>()
  const api = fakeApi({
    query: opts.query ?? makeQuery(),
    users: () => Promise.resolve(opts.users ?? { users: [{ user: 'ana', host: '%' }, { user: 'root', host: '%' }] }),
  })
  render(
    <SessionProvider api={api} info={{ ...INFO, ...opts.self }} onEnded={ended}>
      <Workspace />
    </SessionProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Users' }))
  return { api, ended }
}

const row = (name: string) => screen.getByRole('button', { name }).closest('tr')!

describe('UsersPage', () => {
  it('lists users with privilege summaries', async () => {
    await setup()
    await screen.findByRole('button', { name: 'ana' })
    expect(await within(row('ana')).findByText('shop.*')).toBeInTheDocument()
    expect(await within(row('root')).findByText('global')).toBeInTheDocument()
  })

  it('users refusal shows the engine error', async () => {
    await setup({ users: REFUSED })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "ERROR 1044 (42000): Access denied for user 'ana'@'localhost' to database 'mysql'",
    )
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('refused summary shows a dash', async () => {
    await setup({ query: makeQuery({ refuseRoot: true }) })
    await screen.findByRole('button', { name: 'root' })
    const dash = await within(row('root')).findByText('—')
    expect(dash).toHaveAttribute('title', 'ERROR 1044 (42000): Access denied')
  })

  it('new user validates and previews masked', async () => {
    const { api } = await setup()
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(screen.getByRole('button', { name: 'New user' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    expect(dialog.getByText('User must be 1-32 characters.')).toBeInTheDocument()
    await userEvent.type(dialog.getByLabelText('User'), 'bo')
    await userEvent.type(dialog.getByLabelText('Password'), 'pw1')
    await userEvent.type(dialog.getByLabelText('Confirm password'), 'pw2')
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    expect(dialog.getByText("Passwords don't match.")).toBeInTheDocument()
    expect(api.sent.some((s) => s.startsWith('CREATE USER'))).toBe(false)
    await userEvent.clear(dialog.getByLabelText('Confirm password'))
    await userEvent.type(dialog.getByLabelText('Confirm password'), 'pw1')
    expect(dialog.getByText("CREATE USER 'bo'@'%' IDENTIFIED BY '•••'")).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent).toContain("CREATE USER 'bo'@'%' IDENTIFIED BY 'pw1'"))
    expect(await screen.findByRole('heading', { name: 'bo@%' })).toBeInTheDocument()
  })

  it('drop needs the typed name', async () => {
    const { api } = await setup()
    await userEvent.click(within(await screen.findByRole('button', { name: 'ana' }).then(() => row('ana'))).getByRole('button', { name: 'Drop' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('This drops the account ana@% and all its privileges.')).toBeInTheDocument()
    expect(dialog.queryByText('This is the account you are logged in as.')).toBeNull()
    const confirm = dialog.getByRole('button', { name: 'Drop' })
    expect(confirm).toBeDisabled()
    await userEvent.type(dialog.getByLabelText('Type ana@% to confirm'), 'ana@localhost')
    expect(confirm).toBeDisabled()
    await userEvent.clear(dialog.getByLabelText('Type ana@% to confirm'))
    await userEvent.type(dialog.getByLabelText('Type ana@% to confirm'), 'ana@%')
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)
    await waitFor(() => expect(api.sent).toContain("DROP USER 'ana'@'%'"))
  })

  it('dropping yourself warns and logs out', async () => {
    const { ended } = await setup({ self: { accountUser: 'ana', accountHost: '%' } })
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(within(row('ana')).getByRole('button', { name: 'Drop' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('This is the account you are logged in as.')).toBeInTheDocument()
    await userEvent.type(dialog.getByLabelText('Type ana@% to confirm'), 'ana@%')
    await userEvent.click(dialog.getByRole('button', { name: 'Drop' }))
    await waitFor(() => expect(ended).toHaveBeenCalledWith('account-changed'))
  })

  it('password change for yourself logs out', async () => {
    const { api, ended } = await setup({ self: { accountUser: 'ana', accountHost: '%' } })
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(within(row('ana')).getByRole('button', { name: 'Change password' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('Password'), "it's\\")
    await userEvent.type(dialog.getByLabelText('Confirm password'), "it's\\")
    expect(dialog.getByText("ALTER USER 'ana'@'%' IDENTIFIED BY '•••'")).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent).toContain("ALTER USER 'ana'@'%' IDENTIFIED BY 'it''s\\\\'"))
    await waitFor(() => expect(ended).toHaveBeenCalledWith('account-changed'))
  })

  it('open transaction shows the commit note', async () => {
    await setup({ query: makeQuery({ inTransaction: true }) })
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(screen.getByRole('button', { name: 'New user' }))
    expect(within(screen.getByRole('dialog')).getByText('This commits the open transaction first.')).toBeInTheDocument()
  })

  it('drop sent once on a double click', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const base = makeQuery()
    const api = fakeApi({
      query: (sql) => base(sql),
      users: () => Promise.resolve({ users: [{ user: 'ana', host: '%' }] }),
    })
    const q = api.query
    api.query = async (sql) => {
      if (sql.startsWith('DROP USER')) await gate
      return q(sql)
    }
    render(<SessionProvider api={api} info={INFO} onEnded={() => {}}><Workspace /></SessionProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Users' }))
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(within(row('ana')).getByRole('button', { name: 'Drop' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('Type ana@% to confirm'), 'ana@%')
    await userEvent.dblClick(dialog.getByRole('button', { name: 'Drop' }))
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.sent.filter((s) => s.startsWith('DROP USER'))).toHaveLength(1)
  })

  it('a throwing SHOW GRANTS only blanks its own cell', async () => {
    await setup({
      query: (sql) => {
        if (sql.includes("'ana'") && sql.startsWith('SHOW GRANTS')) throw new ApiError('lost', 'Connection to RustQL lost.')
        return makeQuery()(sql)
      },
    })
    await screen.findByRole('button', { name: 'ana' })
    expect(await within(row('ana')).findByText('—')).toHaveAttribute('title', 'Connection to RustQL lost.')
    expect(await within(row('root')).findByText('global')).toBeInTheDocument()
  })

  it('an engine error is shown in the dialog', async () => {
    await setup({
      query: (sql) =>
        sql.startsWith('CREATE USER')
          ? response([], { error: { sql, code: 1396, sqlState: 'HY000', message: "Operation CREATE USER failed for 'bo'@'%'" } })
          : makeQuery()(sql),
    })
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(screen.getByRole('button', { name: 'New user' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('User'), 'bo')
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    expect(await dialog.findByText("ERROR 1396 (HY000): Operation CREATE USER failed for 'bo'@'%'")).toBeInTheDocument()
  })

  it('a plain Error from run() is shown in the dialog', async () => {
    await setup({
      query: (sql) => (sql.startsWith('CREATE USER') ? Promise.reject(new Error('socket exploded')) : makeQuery()(sql)) as QueryResponse,
    })
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(screen.getByRole('button', { name: 'New user' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('User'), 'bo')
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    expect(await dialog.findByText('socket exploded')).toBeInTheDocument()
  })

  it("new user o'neil is quoted exactly", async () => {
    const { api } = await setup()
    await screen.findByRole('button', { name: 'ana' })
    await userEvent.click(screen.getByRole('button', { name: 'New user' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('User'), "o'neil")
    await userEvent.type(dialog.getByLabelText('Password'), 'x')
    await userEvent.type(dialog.getByLabelText('Confirm password'), 'x')
    await userEvent.click(dialog.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent).toContain("CREATE USER 'o''neil'@'%' IDENTIFIED BY 'x'"))
  })

  it('marks New user as the main action and dropping as danger', async () => {
    await setup()
    await screen.findByRole('button', { name: 'ana' })
    expect(screen.getByRole('button', { name: 'New user' })).toHaveAttribute('data-variant', 'primary')
    expect(within(row('ana')).getByRole('button', { name: 'Drop' })).toHaveAttribute('data-variant', 'danger')
  })
})
