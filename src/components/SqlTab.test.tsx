import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { QueryResponse } from '../../shared/api.ts'
import { fakeApi, okResult, response, rowsResult } from '../test/fakeApi.ts'
import { formatOk } from './ResultView.tsx'
import { SqlTab } from './SqlTab.tsx'
import { Workspace } from './Workspace.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }

function setup(query: (sql: string) => QueryResponse | Promise<QueryResponse>, table?: string) {
  const api = fakeApi({ query })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <SqlTab table={table} />
    </SessionProvider>,
  )
  return api
}

const editor = () => screen.getByRole('textbox')

describe('SqlTab', () => {
  it('Run sends the text as typed', async () => {
    const api = setup(() => response([]))
    await userEvent.type(editor(), '  SELECT 1;  ')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent).toEqual(['  SELECT 1;  ']))
  })

  it('Ctrl+Enter runs', async () => {
    const api = setup(() => response([]))
    await userEvent.type(editor(), 'SELECT 2')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(api.sent).toEqual(['SELECT 2']))
  })

  it('sends nothing for empty input', async () => {
    const api = setup(() => response([]))
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await userEvent.click(screen.getByRole('button', { name: 'Explain' }))
    expect(api.sent).toEqual([])
  })

  it('prefills an empty editor for a table', () => {
    setup(() => response([]), 'my t')
    expect((editor() as HTMLTextAreaElement).value).toBe('SELECT * FROM `my t` LIMIT 50')
  })

  it('renders results in order, then the failure', async () => {
    setup(() =>
      response(
        [
          rowsResult('SELECT 1', ['n'], [['1']]),
          rowsResult('SELECT NULL', ['v'], [[null]]),
          okResult('INSERT x', 1, 7),
          okResult('DELETE y', 3),
        ],
        { error: { sql: 'SELECT * FROM nope', code: 1146, sqlState: '42S02', message: "Table 'nope' doesn't exist" } },
      ),
    )
    await userEvent.type(editor(), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findAllByRole('table')).toHaveLength(2)
    expect(screen.getByText('SELECT 1')).toBeTruthy()
    expect(screen.getByText('NULL')).toHaveAttribute('data-null')
    expect(screen.getByText('1 row affected (last insert id 7)')).toBeTruthy()
    expect(screen.getByText('3 rows affected')).toBeTruthy()
    const err = screen.getByText("ERROR 1146 (42S02): Table 'nope' doesn't exist")
    expect(err.compareDocumentPosition(screen.getByText('3 rows affected')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  it('renders duplicate column names by position', async () => {
    setup(() => response([rowsResult('SELECT 1 AS a, 2 AS a', ['a', 'a'], [['1', '2']])]))
    await userEvent.type(editor(), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findAllByRole('columnheader', { name: 'a' })).toHaveLength(2)
    const row = screen.getAllByRole('row')[1]!
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '2'])
  })

  it('Explain strips the trailing semicolon and shows the plan in a pre', async () => {
    const api = setup((sql) =>
      response([rowsResult(sql, ['EXPLAIN'], [['Scan t'], ['  Filter x']])]),
    )
    await userEvent.type(editor(), 'SELECT * FROM t;  ')
    await userEvent.click(screen.getByRole('button', { name: 'Explain' }))
    await waitFor(() => expect(api.sent).toEqual(['EXPLAIN SELECT * FROM t']))
    const pre = await waitFor(() => {
      const el = document.querySelector('pre')
      expect(el).not.toBeNull()
      return el!
    })
    expect(pre.textContent).toBe('Scan t\n  Filter x')
  })

  it('blocks an overlapping run and keeps the editor text', async () => {
    let release!: (r: QueryResponse) => void
    const api = setup((sql) =>
      sql === 'slow' ? new Promise<QueryResponse>((res) => (release = res)) : response([okResult(sql, 2)]),
    )
    await userEvent.type(editor(), 'slow')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect((screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(api.sent).toEqual(['slow'])
    release(response([okResult('slow', 9)]))
    expect(await screen.findByText('9 rows affected')).toBeTruthy()
    expect((editor() as HTMLTextAreaElement).value).toBe('slow')
  })

  it('Explain refuses multiple statements', async () => {
    const api = setup(() => response([]))
    await userEvent.type(editor(), 'SELECT 1; DELETE FROM t')
    await userEvent.click(screen.getByRole('button', { name: 'Explain' }))
    expect(api.sent).toEqual([])
    expect(screen.getByText('Explain works on one statement at a time.')).toBeTruthy()
  })

  it('Explain keeps a semicolon inside a string', async () => {
    const api = setup(() => response([]))
    await userEvent.type(editor(), "SELECT ';'")
    await userEvent.click(screen.getByRole('button', { name: 'Explain' }))
    await waitFor(() => expect(api.sent).toEqual(["EXPLAIN SELECT ';'"]))
  })

  it('Explain ignores a trailing comment', async () => {
    const api = setup(() => response([]))
    await userEvent.type(editor(), 'SELECT 1; -- note')
    await userEvent.click(screen.getByRole('button', { name: 'Explain' }))
    await waitFor(() => expect(api.sent).toEqual(['EXPLAIN SELECT 1']))
  })
})

describe('formatOk', () => {
  it('follows the copy rule', () => {
    expect(formatOk(okResult('x', 1))).toBe('1 row affected')
    expect(formatOk(okResult('x', 1, 7))).toBe('1 row affected (last insert id 7)')
    expect(formatOk(okResult('x', 3))).toBe('3 rows affected')
  })
})

describe('schema refresh', () => {
  it('re-lists tables after CREATE TABLE', async () => {
    const api = fakeApi({ query: (sql) => (sql === 'SHOW TABLES' ? response([rowsResult(sql, ['t'], [])]) : response([okResult(sql, 0)])) })
    render(
      <SessionProvider api={api} info={INFO} onEnded={() => {}}>
        <Workspace />
      </SessionProvider>,
    )
    await waitFor(() => expect(api.sent.filter((s) => s === 'SHOW TABLES')).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'SQL console' }))
    await userEvent.type(editor(), 'CREATE TABLE x (id INT)')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(api.sent.filter((s) => s === 'SHOW TABLES')).toHaveLength(2))
  })
})
