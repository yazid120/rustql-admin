import type { ComponentProps, ReactNode } from 'react'

type Variant = 'primary' | 'secondary' | 'danger' | 'link'
type Size = 'sm' | 'md'

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'
const SOLID = 'border-transparent font-semibold text-white'
const OUTLINE = 'border-line bg-white'

function variantClass(variant: Variant, size: Size): string {
  switch (variant) {
    case 'primary':
      return `${SOLID} bg-accent enabled:hover:bg-accent-dark`
    case 'secondary':
      return `${OUTLINE} text-ink enabled:hover:border-muted enabled:hover:bg-surface`
    case 'danger':
      // Small ones repeat on every row, so they stay outlined; a solid red column would drown the data.
      return size === 'sm'
        ? `${OUTLINE} text-danger enabled:hover:border-danger enabled:hover:bg-red-50`
        : `${SOLID} bg-danger enabled:hover:bg-red-800`
    case 'link':
      return 'border-transparent bg-transparent text-left text-accent underline-offset-2 enabled:hover:underline'
  }
}

const SIZE: Record<Size, string> = { sm: 'px-2 py-0.5 text-[13px]', md: 'px-3 py-1.5 text-sm' }

export function Button({ variant = 'secondary', size = 'md', className = '', ...rest }: ComponentProps<'button'> & { variant?: Variant; size?: Size }) {
  const box = variant === 'link' ? 'p-0' : SIZE[size]
  return (
    <button
      type="button"
      data-variant={variant}
      className={`cursor-pointer rounded-md border whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-50 ${FOCUS} ${box} ${variantClass(variant, size)} ${className}`}
      {...rest}
    />
  )
}

const TONE = {
  error: 'rounded-md border border-red-200 bg-red-50 px-3 py-2 text-danger',
  warning: 'rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-warn',
  note: 'text-muted',
}

export function Message({ tone, className = '', ...rest }: ComponentProps<'p'> & { tone: keyof typeof TONE }) {
  return <p data-tone={tone} className={`text-sm wrap-anywhere ${TONE[tone]} ${className}`} {...rest} />
}

export function SqlPreview({ className = '', ...rest }: ComponentProps<'pre'>) {
  return <pre className={`overflow-x-auto rounded-md border border-line bg-surface px-3 py-2 font-mono text-[13px] ${className}`} {...rest} />
}

export const inputClass = `w-full min-w-0 rounded-md border border-line bg-white px-2.5 py-1.5 text-sm text-ink placeholder:text-muted disabled:bg-surface disabled:text-muted ${FOCUS}`
/** Caption above its field. */
export const labelClass = 'flex min-w-0 flex-col gap-1 text-sm font-medium text-ink'
/** Checkbox beside its caption. */
export const checkLabelClass = 'inline-flex items-center gap-2 text-sm text-ink accent-accent'
export const cardClass = 'rounded-lg border border-line bg-white p-4'

export function DialogShell(p: { titleId: string; title: string; onCancel(): void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink/40 p-4">
      <div
        className="flex max-h-[90dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-lg border border-line bg-white p-5 shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby={p.titleId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') p.onCancel()
        }}
      >
        <h2 id={p.titleId} className="text-lg font-semibold wrap-anywhere">{p.title}</h2>
        {p.children}
      </div>
    </div>
  )
}
