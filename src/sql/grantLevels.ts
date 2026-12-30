import type { Grant, GrantLevel, PrivState } from './users.ts'

// ASCII-only case folding (A-Z), like the engine's to_ascii_lowercase; toLowerCase() would fold Unicode.
const fold = (s: string) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))

export function sameLevel(a: GrantLevel, b: GrantLevel): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'global') return true
  if (b.kind === 'global') return false
  if (fold(a.db) !== fold(b.db)) return false
  return a.kind === 'table' && b.kind === 'table' ? fold(a.table) === fold(b.table) : true
}

/** The privileges held at exactly this level (none when there is no grant). */
export function stateAt(grants: Grant[], level: GrantLevel): PrivState {
  const g = grants.find((x) => sameLevel(x.level, level))
  return g ? { privs: [...g.privs], grantOption: g.grantOption } : { privs: [], grantOption: false }
}

export function levelKey(level: GrantLevel | null): string {
  return level ? JSON.stringify(level) : ''
}
