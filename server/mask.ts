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

// The value a quoted literal stands for, the way RustQL's lexer unescapes it.
function unescape(raw: string, q: string): string {
  let v = ''
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === q && raw[i + 1] === q) {
      v += q
      i++
    } else if (c === '\\' && i + 1 < raw.length) {
      i++
      v += raw[i] === '0' ? '\0' : raw[i]
    } else v += c
  }
  return v
}

/**
 * Replaces the password literal after IDENTIFIED BY or SET PASSWORD [FOR acct] = with '•••', and also
 * reports what it hid: each literal's raw text and its unescaped value.
 */
export function maskPasswordsFound(sql: string): { sql: string; secrets: string[]; failClosed: boolean } {
  const secrets: string[] = []
  let open = false
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const comment = commentAt(sql, i)
    if (comment) {
      if (comment.open) {
        // Unterminated: fail closed, hide everything after the opener.
        out += '/*•••'
        open = true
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
        open = true
        break
      }
      if (p >= 0) {
        out += sql.slice(i, p) + MASK
        const end = literalEnd(sql, p)
        const q = sql[p]
        const raw = sql.slice(p + 1, end > p + 1 && sql[end - 1] === q ? end - 1 : end)
        secrets.push(raw, unescape(raw, q))
        i = end
        continue
      }
    }
    out += c
    i++
  }
  return { sql: out, secrets, failClosed: open || secrets.length > 0 }
}

export function maskPasswords(sql: string): string {
  return maskPasswordsFound(sql).sql
}

/** Removes every occurrence of each secret from `text`, longest first. */
export function scrubSecrets(text: string, secrets: string[]): string {
  let out = text
  for (const s of [...new Set(secrets)].filter((x) => x !== '').sort((a, b) => b.length - a.length)) out = out.split(s).join('•••')
  return out
}

/**
 * The engine message for a statement the masker touched. When the statement had a password literal or an
 * unterminated comment, the whole `near '...' at line N` fragment is replaced (the engine's 80-character
 * window can cut a secret); with no such fragment, the found secrets are scrubbed instead.
 */
export function scrubMessage(message: string, found: { secrets: string[]; failClosed: boolean }): string {
  if (!found.failClosed) return message
  const m = /near '[\s\S]*'( at line \d+)/.exec(message)
  if (m) return message.slice(0, m.index) + "near '•••'" + m[1] + message.slice(m.index + m[0].length)
  return scrubSecrets(message, found.secrets)
}
