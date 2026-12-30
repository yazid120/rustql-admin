const MASK = "'•••'"
const WORD = /[A-Za-z0-9_$]/

// End index (exclusive) of the quoted run starting at `start`, honouring doubled quotes and backslash escapes.
function literalEnd(sql: string, start: number): number {
  const q = sql[start]
  let j = start + 1
  while (j < sql.length) {
    const c = sql[j]
    if (c === '\\' && q !== '`') j += 2
    else if (c === q) {
      if (sql[j + 1] === q) j += 2
      else return j + 1
    } else j++
  }
  return sql.length
}

function skipSpace(sql: string, i: number): number {
  while (i < sql.length && /\s/.test(sql[i])) i++
  return i
}

const IDENTIFIED_BY = /identified\s+by(?![A-Za-z0-9_$])/iy
const SET_PASSWORD = /set\s+password(?![A-Za-z0-9_$])/iy
const FOR = /for(?![A-Za-z0-9_$])/iy

function matchAt(re: RegExp, sql: string, i: number): number {
  re.lastIndex = i
  const m = re.exec(sql)
  return m ? i + m[0].length : -1
}

// Where the password literal starts after a keyword, or -1.
function passwordStart(sql: string, i: number): number {
  const by = matchAt(IDENTIFIED_BY, sql, i)
  if (by >= 0) {
    const p = skipSpace(sql, by)
    return sql[p] === "'" || sql[p] === '"' ? p : -1
  }
  const sp = matchAt(SET_PASSWORD, sql, i)
  if (sp < 0) return -1
  let p = skipSpace(sql, sp)
  const f = matchAt(FOR, sql, p)
  if (f >= 0) {
    p = f
    while (p < sql.length && sql[p] !== '=' && sql[p] !== ';') {
      p = sql[p] === "'" || sql[p] === '"' || sql[p] === '`' ? literalEnd(sql, p) : p + 1
    }
  }
  if (sql[p] !== '=') return -1
  p = skipSpace(sql, p + 1)
  return sql[p] === "'" || sql[p] === '"' ? p : -1
}

/** Replaces the password literal after IDENTIFIED BY or SET PASSWORD [FOR acct] = with '•••'. */
export function maskPasswords(sql: string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const lineComment = c === '#' || (c === '-' && sql[i + 1] === '-' && (i + 2 >= sql.length || /\s/.test(sql[i + 2])))
    if (lineComment) {
      const nl = sql.indexOf('\n', i)
      const end = nl < 0 ? sql.length : nl
      out += sql.slice(i, end)
      i = end
      continue
    }
    if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2)
      if (close < 0) {
        // Unterminated: fail closed, hide everything after the opener.
        out += '/*•••'
        break
      }
      out += sql.slice(i, close + 2)
      i = close + 2
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      const end = literalEnd(sql, i)
      out += sql.slice(i, end)
      i = end
      continue
    }
    if ((c === 'i' || c === 'I' || c === 's' || c === 'S') && (i === 0 || !WORD.test(sql[i - 1]))) {
      const p = passwordStart(sql, i)
      if (p >= 0) {
        out += sql.slice(i, p) + MASK
        i = literalEnd(sql, p)
        continue
      }
    }
    out += c
    i++
  }
  return out
}
