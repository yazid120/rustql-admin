import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { Button, DialogShell, Message } from './ui.tsx'

describe('Button', () => {
  it('is a secondary non-submit button by default', () => {
    render(<Button>Go</Button>)
    const b = screen.getByRole('button', { name: 'Go' })
    expect(b).toHaveAttribute('type', 'button')
    expect(b).toHaveAttribute('data-variant', 'secondary')
  })

  it('marks its variant and forwards the ref', () => {
    const ref = createRef<HTMLButtonElement>()
    render(<Button variant="danger" ref={ref}>Drop</Button>)
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Drop' }))
    expect(ref.current).toHaveAttribute('data-variant', 'danger')
  })
})

describe('Message', () => {
  it('marks its tone, wraps long text and sets no role itself', () => {
    render(<Message tone="error">broken</Message>)
    const m = screen.getByText('broken')
    expect(m).toHaveAttribute('data-tone', 'error')
    expect(m).toHaveClass('wrap-anywhere')
    expect(m).not.toHaveAttribute('role')
  })

  it('keeps a role it is given', () => {
    render(<Message tone="error" role="alert">broken</Message>)
    expect(screen.getByRole('alert')).toHaveTextContent('broken')
  })
})

describe('DialogShell', () => {
  it('cancels on Escape', async () => {
    const onCancel = vi.fn()
    render(<DialogShell titleId="t" title="Sure?" onCancel={onCancel}><input aria-label="x" /></DialogShell>)
    await userEvent.type(screen.getByLabelText('x'), '{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('scrolls when taller than the screen', () => {
    render(<DialogShell titleId="t" title="Sure?" onCancel={() => {}}>body</DialogShell>)
    expect(screen.getByRole('dialog', { name: 'Sure?' })).toHaveClass('max-h-[90dvh]', 'overflow-y-auto')
  })
})

describe('ConfirmDialog tone', () => {
  const show = (tone?: 'primary' | 'danger') =>
    render(<ConfirmDialog title="T" sql="X" tone={tone} confirmLabel="Yes" onConfirm={() => {}} onCancel={() => {}} />)

  it('is danger by default', () => {
    show()
    expect(screen.getByRole('button', { name: 'Yes' })).toHaveAttribute('data-variant', 'danger')
  })

  it('can be primary', () => {
    show('primary')
    expect(screen.getByRole('button', { name: 'Yes' })).toHaveAttribute('data-variant', 'primary')
  })
})
