import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SessionProvider, useSession } from './session.tsx'
import { fakeApi, okResult, response } from './test/fakeApi.ts'

const INFO = { database: 'demo', server: '127.0.0.1:3307', inTransaction: false, user: 'root', accountUser: 'root', accountHost: '%' }

function Probe(p: { sql: string }) {
  const s = useSession()
  return (
    <>
      <button type="button" onClick={() => void s.run(p.sql)}>go</button>
      <output>version {s.schemaVersion}</output>
    </>
  )
}

async function versionAfter(sql: string) {
  const api = fakeApi({ query: (q) => response([okResult(q, 0)]) })
  render(
    <SessionProvider api={api} info={INFO} onEnded={() => {}}>
      <Probe sql={sql} />
    </SessionProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'go' }))
  return screen.findByText(/version \d/).then((e) => e.textContent)
}

describe('schema change detection', () => {
  it.each([
    'DROP TABLE t',
    '  create table t (a int)',
    '-- note\nDROP TABLE t',
    '# note\n  CREATE INDEX i ON t (a)',
    '/* a\nb */ DROP TABLE t',
    '/* x */ -- y\n/* z */ DROP TABLE t',
  ])('refreshes the sidebar for %j', async (sql) => {
    expect(await versionAfter(sql)).toBe('version 1')
  })

  it.each(['SELECT 1', '-- DROP TABLE t\nSELECT 1', "INSERT INTO t VALUES ('DROP')"])('ignores %j', async (sql) => {
    expect(await versionAfter(sql)).toBe('version 0')
  })
})

describe('rename detection', () => {
  it('refreshes the sidebar for RENAME', async () => {
    expect(await versionAfter('RENAME DATABASE a TO b')).toBe('version 1')
  })
})
