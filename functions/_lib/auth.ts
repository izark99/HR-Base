export interface Env {
  DB: D1Database
  ENGINE?: R2Bucket
}
export const enc = new TextEncoder()
export const hex = (b: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('')
export const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)))
const ITER = 100000 // Cloudflare Workers caps PBKDF2 at 100k iterations

export async function hashPassword(pw: string, saltHex?: string) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256)
  return { hash: hex(bits), salt: hex(salt) }
}
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
export async function sha256Hex(s: string) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)))
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  })

export interface SessionUser {
  id: number
  username: string
  role: 'admin' | 'user'
  must_change: number
}

export function getCookie(req: Request, name: string) {
  const c = req.headers.get('cookie') ?? ''
  const m = c.split(/;\s*/).find((x) => x.startsWith(name + '='))
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null
}
export async function currentUser(req: Request, env: Env): Promise<SessionUser | null> {
  const t = getCookie(req, 'sid')
  if (!t) return null
  const th = await sha256Hex(t)
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.role, u.must_change FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
  )
    .bind(th, Date.now())
    .first<SessionUser>()
  return row ?? null
}
export function sessionCookie(token: string, maxAge: number) {
  return `sid=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`
}
