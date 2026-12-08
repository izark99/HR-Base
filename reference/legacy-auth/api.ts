export interface Me { username: string; role: 'admin' | 'user'; must_change: boolean }
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch('/api' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed'), { status: r.status });
  return j as T;
}
export const api = {
  me: () => call<Me>('/me'),
  login: (username: string, password: string) => call<Me>('/login', 'POST', { username, password }),
  logout: () => call<{ ok: true }>('/logout', 'POST', {}),
  changePassword: (current: string, next: string) => call('/change-password', 'POST', { current, next }),
  getMapping: () => call<{ mapping: unknown; updated_by?: string; updated_at?: number }>('/config/mapping'),
  putMapping: (mapping: unknown) => call('/config/mapping', 'PUT', { mapping }),
  users: () => call<{ users: { id: number; username: string; role: string; status: string; must_change: number; last_login: number | null }[] }>('/admin/users'),
  createUser: (username: string, password: string, role: string) => call('/admin/users', 'POST', { username, password, role }),
  patchUser: (id: number, body: object) => call('/admin/users/' + id, 'PATCH', body),
  deleteUser: (id: number) => call('/admin/users/' + id, 'DELETE'),
};
