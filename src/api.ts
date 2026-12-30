import type {
  ApiErrorBody,
  ApiErrorKind,
  ConnectRequest,
  QueryResponse,
  SessionInfo,
  UsersResponse,
} from '../shared/api.ts'

export interface Api {
  session(): Promise<SessionInfo>
  connect(r: ConnectRequest): Promise<SessionInfo>
  reconnect(): Promise<SessionInfo>
  disconnect(): Promise<void>
  query(sql: string): Promise<QueryResponse>
  users(): Promise<UsersResponse>
}

export class ApiError extends Error {
  kind: ApiErrorKind
  constructor(kind: ApiErrorKind, message: string) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
  }
}

async function call<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { 'X-RustQL-Admin': '1', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // fall through to the generic error below
  }
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error
    throw new ApiError(err?.kind ?? 'bad-request', err?.message ?? `Request failed (${res.status})`)
  }
  return data as T
}

export function httpApi(): Api {
  return {
    session: () => call<SessionInfo>('session', 'GET'),
    connect: (r) => call<SessionInfo>('connect', 'POST', r),
    reconnect: () => call<SessionInfo>('reconnect', 'POST', {}),
    disconnect: () => call<void>('disconnect', 'POST', {}),
    query: (sql) => call<QueryResponse>('query', 'POST', { sql }),
    users: () => call<UsersResponse>('users', 'GET'),
  }
}
