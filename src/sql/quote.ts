/** Quote an identifier with backticks, doubling any backtick inside it. */
export function quoteIdent(name: string): string {
  return '`' + name.replaceAll('`', '``') + '`'
}

/**
 * Quote a string literal for RustQL. Exactly three replacements: `\` -> `\\`,
 * `'` -> `''`, NUL -> `\0`. Everything else (CR, LF, tab, quotes, emoji) stays
 * raw, because RustQL has no `\r`/`\n` escapes.
 */
export function quoteString(s: string): string {
  return (
    "'" +
    s.replace(/[\\'\0]/g, (c) => (c === '\\' ? '\\\\' : c === "'" ? "''" : '\\0')) +
    "'"
  )
}
