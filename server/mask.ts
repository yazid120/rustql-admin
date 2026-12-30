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

// A comment starting at `i`, the way RustQL's lexer reads them: `#` or `-- ` to end of line, `/* */`.
// Returns its end (exclusive), or null when none starts here. `open` is true for an unterminated `/*`.
function commentAt(sql: string, i: number): { end: number; open: boolean } | null {
  const c = sql[i]
  if (c === '#' || (c === '-' && sql[i + 1] === '-' && (i + 2 >= sql.length || /\s/.test(sql[i + 2])))) {
    const nl = sql.indexOf('\n', i)
    return { end: nl < 0 ? sql.length : nl, open: false }
  }
  if (c === '/' && sql[i + 1] === '*') {
    const close = sql.indexOf('*/', i + 2)
    return close < 0 ? { end: sql.length, open: true } : { end: close + 2, open: false }
  }
  return null
}

// Thrown by the gap scanner when an unterminated comment hides the rest; carries where it opened.
class OpenComment {
  at: number
  constructor(at: number) {
    this.at = at
  }
}

// Whitespace and comments: both are blanks to the lexer.
function skipGap(sql: string, i: number): number {
  for (;;) {
    if (i < sql.length && /\s/.test(sql[i])) {
      i++
      continue
    }
    const c = commentAt(sql, i)
    if (!c) return i
    if (c.open) throw new OpenComment(i)
    i = c.end
  }
}

// End of the keyword `word` at `i` (case-insensitive, not followed by a word character), or -1.
function wordAt(sql: string, i: number, word: string): number {
  const end = i + word.length
  if (sql.slice(i, end).toLowerCase() !== word) return -1
  return end < sql.length && WORD.test(sql[end]) ? -1 : end
}

function isQuote(c: string | undefined): boolean {
  return c === "'" || c === '"'
}

// Where the password literal starts after a keyword, or -1.
function passwordStart(sql: string, i: number): number {
  const id = wordAt(sql, i, 'identified')
  if (id >= 0) {
    const by = wordAt(sql, skipGap(sql, id), 'by')
    if (by < 0) return -1
    const p = skipGap(sql, by)
    return isQuote(sql[p]) ? p : -1
  }
  const set = wordAt(sql, i, 'set')
  if (set < 0) return -1
  const pw = wordAt(sql, skipGap(sql, set), 'password')
  if (pw < 0) return -1
  let p = skipGap(sql, pw)
  const f = wordAt(sql, p, 'for')
  if (f >= 0) {
    p = f
    while (p < sql.length && sql[p] !== '=' && sql[p] !== ';') {
      const c = commentAt(sql, p)
      if (c) {
        if (c.open) throw new OpenComment(p)
        p = c.end
      } else p = isQuote(sql[p]) || sql[p] === '`' ? literalEnd(sql, p) : p + 1
    }
  }
  if (sql[p] !== '=') return -1
  p = skipGap(sql, p + 1)
  return isQuote(sql[p]) ? p : -1
}

/** Replaces the password literal after IDENTIFIED BY or SET PASSWORD [FOR acct] = with '•••'. */
export function maskPasswords(sql: string): string {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const comment = commentAt(sql, i)
    if (comment) {
      if (comment.open) {
        // Unterminated: fail closed, hide everything after the opener.
        out += '/*•••'
        break
      }
      out += sql.slice(i, comment.end)
      i = comment.end
      continue
    }
    if (isQuote(c) || c === '`') {
      const end = literalEnd(sql, i)
      out += sql.slice(i, end)
      i = end
      continue
    }
    if ((c === 'i' || c === 'I' || c === 's' || c === 'S') && (i === 0 || !WORD.test(sql[i - 1]))) {
      let p: number
      try {
        p = passwordStart(sql, i)
      } catch (e) {
        if (!(e instanceof OpenComment)) throw e
        out += sql.slice(i, e.at) + '/*•••'
        break
      }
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
