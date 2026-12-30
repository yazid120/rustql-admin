import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider } from '../session.tsx'
import type { Cell } from '../../shared/api.ts'
import type { Column } from '../sql/schema.ts'
import { fakeApi, okResult, response } from '../test/fakeApi.ts'
import { RowForm } from './RowForm.tsx'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }
const col = (name: string, kind: Column['kind'], extra: Partial<Column> = {}): Column => ({
  name, type: kind, kind, maxLength: null, nullable: true, key: '', default: null, autoIncrement: false, ...extra,
})
const ID = col('id', 'int', { nullable: false, key: 'PRI' })

function setup(columns: Column[], mode: 'insert' | 'edit', initial?: Cell[]) {
  const api = fakeApi({ query: (sql) => response([okResult(sql, 1)]) })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <RowForm table="t" columns={columns} mode={mode} initial={initial} pk={['id']} onDone={() => {}} onCancel={() => {}} />
    </SessionProvider>,
  )
  return api
}

describe('values with line breaks', () => {
  it('shows a multi-line VARCHAR in a textarea and keeps the breaks when another column changes', async () => {
    const api = setup([ID, col('v', 'varchar', { maxLength: 40 }), col('n', 'int')], 'edit', [1, 'line1\nline2', 5])
    const v = screen.getByLabelText('v')
    expect(v.tagName).toBe('TEXTAREA')
    expect((v as HTMLTextAreaElement).value).toBe('line1\nline2')
    await userEvent.type(screen.getByLabelText('n'), '7')
    expect(screen.getByText("UPDATE `t` SET `n` = 57 WHERE `id` = 1")).toBeInTheDocument()
    await userEvent.type(v, 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(api.sent[0]).toContain("`v` = 'line1\nline2X'")
  })

  it('keeps a single-line VARCHAR as a text input', () => {
    setup([ID, col('v', 'varchar')], 'edit', [1, 'plain'])
    expect(screen.getByLabelText('v').tagName).toBe('INPUT')
  })

  it.each(['varchar', 'text'] as const)('makes a %s with a carriage return read-only and leaves it out of the UPDATE', async (kind) => {
    const api = setup([ID, col('v', kind), col('n', 'int')], 'edit', [1, 'a\r\nb', 5])
    const v = screen.getByLabelText('v')
    expect(v).toHaveAttribute('readonly')
    expect(screen.getByText('Contains carriage returns; edit this value in the SQL tab.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('n'), '1')
    expect(screen.getByText('UPDATE `t` SET `n` = 51 WHERE `id` = 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(api.sent[0]).toBe('UPDATE `t` SET `n` = 51 WHERE `id` = 1')
  })
})

describe('bool insert default', () => {
  it('starts checked when the column default is 1 and unchecked otherwise', () => {
    setup([col('on', 'bool', { default: '1' }), col('off', 'bool', { default: '0' }), col('none', 'bool')], 'insert')
    expect(screen.getByLabelText('on')).toBeChecked()
    expect(screen.getByLabelText('off')).not.toBeChecked()
    expect(screen.getByLabelText('none')).not.toBeChecked()
  })

  it('starts as NULL for a nullable column with a NULL default', () => {
    setup([col('flag', 'bool', { nullable: true, default: null })], 'insert')
    expect(screen.getByLabelText('flag is NULL')).toBeChecked()
  })
})
