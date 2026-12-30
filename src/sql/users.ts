import { quoteIdent, quoteString } from './quote.ts'

export type Host = '%' | 'localhost'
export interface AccountName {
  user: string
  host: string
}
export type GrantLevel =
  | { kind: 'global' }
  | { kind: 'database'; db: string }
  | { kind: 'table'; db: string; table: string }
export type Priv =
  | 'SELECT'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'CREATE'
  | 'DROP'
  | 'ALTER'
  | 'INDEX'
  | 'CREATE USER'
  | 'RELOAD'
  | 'SUPER'
export interface Grant {
  level: GrantLevel
  privs: Priv[]
  grantOption: boolean
}
export interface PrivState {
  privs: Priv[]
  grantOption: boolean
}

const LEVEL_PRIVS: Priv[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX']
const GLOBAL_PRIVS: Priv[] = [...LEVEL_PRIVS, 'CREATE USER', 'RELOAD', 'SUPER']

export function privsFor(level: GrantLevel): Priv[] {
  return level.kind === 'global' ? [...GLOBAL_PRIVS] : [...LEVEL_PRIVS]
}

export function validUser(user: string): boolean {
  const n = [...user].length
  return n >= 1 && n <= 32
}

export function accountSql(a: AccountName): string {
  return `${quoteString(a.user)}@${quoteString(a.host)}`
}

export function levelSql(l: GrantLevel): string {
  if (l.kind === 'global') return '*.*'
  if (l.kind === 'database') return `${quoteIdent(l.db)}.*`
  return `${quoteIdent(l.db)}.${quoteIdent(l.table)}`
}

interface PwOpts {
  mask?: boolean
}
const pw = (password: string, opts?: PwOpts) => (opts?.mask ? "'•••'" : quoteString(password))

export function createUser(a: AccountName, password: string, opts?: PwOpts): string {
  return `CREATE USER ${accountSql(a)} IDENTIFIED BY ${pw(password, opts)}`
}
export function alterPassword(a: AccountName, password: string, opts?: PwOpts): string {
  return `ALTER USER ${accountSql(a)} IDENTIFIED BY ${pw(password, opts)}`
}
export function dropUser(a: AccountName): string {
  return `DROP USER ${accountSql(a)}`
}
export function renameUser(from: AccountName, to: AccountName): string {
  return `RENAME USER ${accountSql(from)} TO ${accountSql(to)}`
}
export function showGrants(a: AccountName): string {
  return `SHOW GRANTS FOR ${accountSql(a)}`
}

/** Read a backtick-quoted identifier at s[i] (doubled backticks unescape). */
function readIdent(s: string, i: number): { name: string; next: number } | null {
  if (s[i] !== '`') return null
  let name = ''
  let j = i + 1
  while (j < s.length) {
    if (s[j] === '`') {
      if (s[j + 1] === '`') {
        name += '`'
        j += 2
        continue
      }
      return { name, next: j + 1 }
    }
    name += s[j]
    j++
  }
  return null
}

function readLevel(s: string, i: number): { level: GrantLevel; next: number } | null {
  if (s.startsWith('*.*', i)) return { level: { kind: 'global' }, next: i + 3 }
  const a = readIdent(s, i)
  if (!a || s[a.next] !== '.') return null
  if (s[a.next + 1] === '*') return { level: { kind: 'database', db: a.name }, next: a.next + 2 }
  const b = readIdent(s, a.next + 1)
  if (!b) return null
  return { level: { kind: 'table', db: a.name, table: b.name }, next: b.next }
}

function parseLine(line: string): Grant | null {
  const head = 'GRANT '
  if (!line.startsWith(head)) return null
  // Privilege names never contain backticks, so the first " ON " ends them.
  const on = line.indexOf(' ON ', head.length)
  if (on < 0) return null
  const privText = line.slice(head.length, on)
  const lv = readLevel(line, on + 4)
  if (!lv || !line.startsWith(' TO ', lv.next)) return null
  const user = readIdent(line, lv.next + 4)
  if (!user || line[user.next] !== '@') return null
  const host = readIdent(line, user.next + 1)
  if (!host) return null
  const rest = line.slice(host.next)
  if (rest !== '' && rest !== ' WITH GRANT OPTION') return null
  const allowed = privsFor(lv.level)
  let privs: Priv[]
  if (privText === 'USAGE') privs = []
  else if (privText === 'ALL PRIVILEGES') privs = allowed
  else {
    privs = []
    for (const p of privText.split(', ')) {
      if (!(allowed as string[]).includes(p)) return null
      privs.push(p as Priv)
    }
  }
  return { level: lv.level, privs, grantOption: rest !== '' }
}

export function parseGrants(lines: string[]): { grants: Grant[]; unknown: string[] } {
  const grants: Grant[] = []
  const unknown: string[] = []
  for (const line of lines) {
    const g = parseLine(line)
    if (g) grants.push(g)
    else unknown.push(line)
  }
  return { grants, unknown }
}

export function summarize(grants: Grant[]): string {
  const parts: string[] = []
  for (const g of grants) {
    if (g.privs.length === 0 && !g.grantOption) continue
    if (g.level.kind === 'global') parts.push('global')
    else if (g.level.kind === 'database') parts.push(`${g.level.db}.*`)
    else parts.push(`${g.level.db}.${g.level.table}`)
  }
  return parts.length ? parts.join(', ') : 'none'
}

export function grantChanges(
  account: AccountName,
  level: GrantLevel,
  before: PrivState,
  after: PrivState,
): string[] {
  const order = privsFor(level)
  const removed = order.filter((p) => before.privs.includes(p) && !after.privs.includes(p))
  const added = order.filter((p) => !before.privs.includes(p) && after.privs.includes(p))
  const out: string[] = []
  const revoke: string[] = [...removed]
  if (before.grantOption && !after.grantOption) revoke.push('GRANT OPTION')
  if (revoke.length) out.push(`REVOKE ${revoke.join(', ')} ON ${levelSql(level)} FROM ${accountSql(account)}`)
  const addOption = !before.grantOption && after.grantOption
  if (added.length || addOption) {
    out.push(
      `GRANT ${added.length ? added.join(', ') : 'USAGE'} ON ${levelSql(level)} TO ${accountSql(account)}` +
        (addOption ? ' WITH GRANT OPTION' : ''),
    )
  }
  return out
}
