import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App.tsx'
import { useSession } from './session.tsx'
import { fakeApi } from './test/fakeApi.ts'

vi.mock('./components/Workspace.tsx', () => ({
  Workspace: () => {
    const s = useSession()
    return <button type="button" onClick={() => void s.endSession('account-changed')}>end</button>
  },
}))

describe('endSession', () => {
  it('account-changed ends with the message', async () => {
    const info = { database: null, server: 'x:1', inTransaction: false, user: 'a', accountUser: 'a', accountHost: '%' }
    const api = fakeApi({ session: () => Promise.resolve(info) })
    const disconnect = vi.spyOn(api, 'disconnect')
    render(<App api={api} />)
    await userEvent.click(await screen.findByRole('button', { name: 'end' }))
    expect(await screen.findByText('Your account changed; log in again.')).toBeInTheDocument()
    expect(disconnect).toHaveBeenCalled()
  })
})
