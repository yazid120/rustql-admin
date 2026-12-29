type Headers = Record<string, string | string[] | undefined>

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v
}

const forbid = (message: string) => ({ status: 403 as const, message })

export function checkRequest(
  req: { method: string; url: string; headers: Headers },
  allowedHosts: string[],
): { status: 403; message: string } | null {
  const allowed = allowedHosts.map((h) => h.toLowerCase())
  const host = first(req.headers['host'])?.toLowerCase()
  if (host === undefined || !allowed.includes(host)) return forbid('Host not allowed')

  const origin = first(req.headers['origin'])
  if (origin !== undefined && !allowed.some((h) => origin.toLowerCase() === `http://${h}`)) {
    return forbid('Origin not allowed')
  }

  if (req.method.toUpperCase() === 'POST') {
    const type = (first(req.headers['content-type']) ?? '').split(';')[0].trim().toLowerCase()
    if (type !== 'application/json') return forbid('Content-Type must be application/json')
  }

  const path = req.url.split('?')[0]
  if (path === '/api' || path.startsWith('/api/')) {
    if (first(req.headers['x-rustql-admin']) !== '1') return forbid('Missing X-RustQL-Admin header')
  }
  return null
}
