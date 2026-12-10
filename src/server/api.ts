// Typed same-origin client for /api (users, sessions, config, versions). HR data never goes through here.
export interface Me { username: string; role: 'admin' | 'user'; must_change: boolean }
export interface DraftDoc { bundle: Bundle; base_version: number; revision: number; updated_by: string | null; updated_at: number }
export interface VersionInfo { version: number; note: string; published_by: string; published_at: number; schema_version: number }
export interface UserRow { id: number; username: string; role: 'admin' | 'user'; status: 'active' | 'locked'; must_change: number; last_login: number | null; created_at: number }
export interface AuditEntry { id: number; at: number; actor: string; action: string; detail: string }
export type Bundle = Record<string, unknown> & { schema_version: number }

/** Any non-2xx answer. `errors` carries the list a 422 sends (schema, cross references). */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly errors: string[] = []) {
    super(message)
  }
}
/** 409: the draft changed under us (another tab, another admin, or a publish that landed first). */
export class ConflictError extends ApiError {}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
const JSON_HEADERS = { 'content-type': 'application/json' }

export function createApi(fetchImpl: Fetch = (i, init) => fetch(i, init)) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetchImpl(`/api${path}`, { method, headers: method === 'GET' ? {} : JSON_HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }), credentials: 'same-origin' })
    } catch {
      throw new ApiError(0, 'unreachable')
    }
    const text = await res.text()
    const parsed = ((): Record<string, unknown> | null => {
      try {
        return text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        return null
      }
    })()
    // Not JSON: the Functions are not behind this address (a static host answers with its index page)
    if (parsed === null) throw new ApiError(res.ok ? 0 : res.status, 'unreachable')
    const data = parsed
    if (!res.ok) {
      const message = typeof data['error'] === 'string' ? data['error'] : `HTTP ${res.status}`
      const errors = Array.isArray(data['errors']) ? (data['errors'] as unknown[]).map(String) : []
      throw res.status === 409 ? new ConflictError(409, message, errors) : new ApiError(res.status, message, errors)
    }
    return data as T
  }
  return {
    /** null when nobody is signed in. */
    me: () => call<Me>('GET', '/me').catch((e: unknown) => (e instanceof ApiError && e.status === 401 ? null : Promise.reject(e))),
    login: (username: string, password: string) => call<Me>('POST', '/login', { username, password }),
    logout: () => call<{ ok: true }>('POST', '/logout', {}),
    changePassword: (current: string, next: string) => call<{ ok: true }>('POST', '/change-password', { current, next }),
    published: () => call<{ version: number; bundle: Bundle | null; published_by?: string; published_at?: number }>('GET', '/config/published'),
    draft: () => call<DraftDoc>('GET', '/config/draft'),
    saveDraft: (bundle: Bundle, lock: { base_version: number; revision: number }) => call<{ ok: true; revision: number }>('PUT', '/config/draft', { ...lock, bundle }),
    importBundle: (bundle: Bundle, lock: { base_version: number; revision: number }) => call<{ ok: true; revision: number }>('POST', '/config/import', { ...lock, bundle }),
    publish: (lock: { base_version: number; revision: number }, note: string) => call<{ ok: true; version: number }>('POST', '/config/publish', { ...lock, note }),
    versions: () => call<{ versions: VersionInfo[] }>('GET', '/config/versions').then((r) => r.versions),
    version: (n: number) => call<VersionInfo & { bundle: Bundle }>('GET', `/config/versions/${n}`),
    rollback: (n: number, lock: { base_version: number; revision: number }) => call<{ ok: true; base_version: number; revision: number }>('POST', `/config/versions/${n}/rollback`, lock),
    users: () => call<{ users: UserRow[] }>('GET', '/admin/users').then((r) => r.users),
    createUser: (username: string, password: string, role: 'admin' | 'user') => call<{ ok: true }>('POST', '/admin/users', { username, password, role }),
    updateUser: (id: number, change: { status?: 'active' | 'locked'; role?: 'admin' | 'user'; password?: string }) => call<{ ok: true }>('PATCH', `/admin/users/${id}`, change),
    deleteUser: (id: number) => call<{ ok: true }>('DELETE', `/admin/users/${id}`),
    audit: () => call<{ entries: AuditEntry[] }>('GET', '/admin/audit').then((r) => r.entries),
  }
}
export type Api = ReturnType<typeof createApi>
