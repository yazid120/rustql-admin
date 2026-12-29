// Splits console input into statements. Single pass; matches RustQL's lexer:
// backslash escapes the next char in '...' and "..." strings, doubled quotes
// are literal quotes, and doubled backticks are literal in `...` identifiers.

export function splitStatements(sql: string): string[] {
  const out: string[] = []
  let start = 0
  let hasContent = false
  let i = 0
  const n = sql.length

  const flush = (end: number) => {
    if (hasContent) out.push(sql.slice(start, end).trim())
    start = end + 1
    hasContent = false
  }

  while (i < n) {
    const c = sql[i]
    if (c === "'" || c === '"') {
      hasContent = true
      i++
      while (i < n) {
        if (sql[i] === '\\') i += 2
        else if (sql[i] === c) {
          if (sql[i + 1] === c) i += 2
          else break
        } else i++
      }
      i++
    } else if (c === '`') {
      hasContent = true
      i++
      while (i < n) {
        if (sql[i] === '`') {
          if (sql[i + 1] === '`') i += 2
          else break
        } else i++
      }
      i++
    } else if (c === '#' || (c === '-' && sql[i + 1] === '-' && (i + 2 >= n || /\s/.test(sql[i + 2])))) {
      while (i < n && sql[i] !== '\n') i++
    } else if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2)
      i = close < 0 ? n : close + 2
    } else if (c === ';') {
      flush(i)
      i++
    } else {
      if (!/\s/.test(c)) hasContent = true
      i++
    }
  }
  flush(n)
  return out
}
