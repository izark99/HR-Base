import {
  currentUser,
  getCookie,
  hashPassword,
  hex,
  json,
  safeEqual,
  sessionCookie,
  sha256Hex,
  type Env,
  type SessionUser,
} from './auth'

const SESSION_MS = 8 * 3600 * 1000
const MAX_FAILS = 5
const LOCK_MS = 15 * 60 * 1000

interface UserRow {
  id: number
  username: string
  pw_hash: string
  pw_salt: string
  role: 'admin' | 'user'
  status: 'active' | 'locked'
  must_change: number
  failed_attempts: number
  locked_until: number
}
type Body = Record<string, unknown>

const validUser = (u: unknown): u is string => typeof u === 'string' && /^[A-Za-z0-9._-]{3,40}$/.test(u)
const validPw = (p: unknown): p is string => typeof p === 'string' && p.length >= 10 && p.length <= 128

/** Extension point: later tasks register more authenticated routes here. */
export type RouteHandler = (ctx: {
  path: string
  method: string
  body: Body
  me: SessionUser
  env: Env
  request: Request
}) => Promise<Response | null>
const extraRoutes: RouteHandler[] = []
export const registerRoutes = (h: RouteHandler) => void extraRoutes.push(h)

export async function handleApi(request: Request, env: Env, path: string): Promise<Response> {
  const method = request.method
  try {
    if (method !== 'GET' && method !== 'HEAD') {
      // CSRF defence in depth (cookie is SameSite=Strict): same-origin + JSON only
      const origin = request.headers.get('origin')
      if (origin && origin !== new URL(request.url).origin) return json({ error: 'Bad origin' }, 403)
      if (!(request.headers.get('content-type') ?? '').includes('application/json') && method !== 'DELETE')
        return json({ error: 'JSON required' }, 415)
    }
    const body = (['POST', 'PUT', 'PATCH'].includes(method)
      ? await request.json().catch(() => ({}))
      : {}) as Body

    if (path === '/login' && method === 'POST') return await login(body, env)
    if (path === '/logout' && method === 'POST') {
      const t = getCookie(request, 'sid')
      if (t) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(t)).run()
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) })
    }

    const me = await currentUser(request, env)
    if (path === '/me' && method === 'GET')
      return me
        ? json({ username: me.username, role: me.role, must_change: !!me.must_change })
        : json({ error: 'Unauthenticated' }, 401)
    if (!me) return json({ error: 'Unauthenticated' }, 401)

    if (path === '/change-password' && method === 'POST') return await changePassword(body, me, env)

    // Everything below requires a completed password change
    if (me.must_change) return json({ error: 'Password change required' }, 403)

    for (const h of extraRoutes) {
      const r = await h({ path, method, body, me, env, request })
      if (r) return r
    }

    if (me.role !== 'admin') return json({ error: 'Forbidden' }, 403)
    return await adminRoutes(path, method, body, me, env)
  } catch {
    return json({ error: 'Server error' }, 500)
  }
}

async function login(body: Body, env: Env) {
  const { username, password } = body
  if (typeof username !== 'string' || typeof password !== 'string') return json({ error: 'Invalid credentials' }, 401)
  const u = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first<UserRow>()
  if (!u) {
    await hashPassword(password, '00'.repeat(16)) // similar work for unknown users
    return json({ error: 'Invalid credentials' }, 401)
  }
  if (u.status === 'locked') return json({ error: 'Account locked. Contact an administrator.' }, 403)
  // Reserve the attempt BEFORE comparing the password: the counter moves inside the database, so parallel guesses
  // each get their own number and only the first MAX_FAILS of them are ever checked. A lock written by the last
  // allowed guess stops the rest (they find locked_until in the future and get no row).
  const reserved = await env.DB.prepare('UPDATE users SET failed_attempts = failed_attempts + 1 WHERE id = ? AND locked_until <= ? RETURNING failed_attempts')
    .bind(u.id, Date.now())
    .first<{ failed_attempts: number }>()
  // Only while the counter is still at the limit: a correct login that reset it in the meantime must not be locked out
  const lock = () => env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ? AND failed_attempts >= ?').bind(Date.now() + LOCK_MS, u.id, MAX_FAILS).run()
  if (!reserved) return json({ error: 'Too many attempts. Try again later.' }, 429)
  if (reserved.failed_attempts > MAX_FAILS) {
    await lock()
    return json({ error: 'Too many attempts. Try again later.' }, 429)
  }
  const { hash } = await hashPassword(password, u.pw_salt)
  if (!safeEqual(hash, u.pw_hash)) {
    if (reserved.failed_attempts >= MAX_FAILS) await lock()
    return json({ error: 'Invalid credentials' }, 401)
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').bind(
      await sha256Hex(token),
      u.id,
      Date.now() + SESSION_MS,
    ),
    env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0, last_login = ? WHERE id = ?').bind(Date.now(), u.id),
  ])
  return json({ username: u.username, role: u.role, must_change: !!u.must_change }, 200, {
    'set-cookie': sessionCookie(token, SESSION_MS / 1000),
  })
}

async function changePassword(body: Body, me: SessionUser, env: Env) {
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(me.id).first<UserRow>()
  if (!u) return json({ error: 'Not found' }, 404)
  const cur = await hashPassword(String(body.current ?? ''), u.pw_salt)
  if (!safeEqual(cur.hash, u.pw_hash)) return json({ error: 'Current password is incorrect' }, 400)
  if (!validPw(body.next)) return json({ error: 'New password must be 10-128 characters' }, 400)
  if (body.next === body.current) return json({ error: 'New password must differ' }, 400)
  const { hash, salt } = await hashPassword(body.next)
  await env.DB.prepare('UPDATE users SET pw_hash=?, pw_salt=?, must_change=0 WHERE id=?').bind(hash, salt, me.id).run()
  return json({ ok: true })
}

async function adminRoutes(path: string, method: string, body: Body, me: SessionUser, env: Env) {
  if (path === '/admin/users' && method === 'GET') {
    const r = await env.DB.prepare(
      'SELECT id, username, role, status, must_change, last_login, created_at FROM users ORDER BY username',
    ).all()
    return json({ users: r.results })
  }
  if (path === '/admin/users' && method === 'POST') {
    if (!validUser(body.username)) return json({ error: 'Username: 3-40 chars, letters, digits, . _ -' }, 400)
    if (!validPw(body.password)) return json({ error: 'Temporary password must be 10-128 characters' }, 400)
    const role = body.role === 'admin' ? 'admin' : 'user'
    const { hash, salt } = await hashPassword(body.password)
    try {
      await env.DB.prepare(
        'INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at) VALUES (?,?,?,?,1,?)',
      )
        .bind(body.username, hash, salt, role, Date.now())
        .run()
    } catch {
      return json({ error: 'Username already exists' }, 409)
    }
    return json({ ok: true }, 201)
  }
  const m = /^\/admin\/users\/(\d+)$/.exec(path)
  if (m) {
    const id = Number(m[1])
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first<UserRow>()
    if (!target) return json({ error: 'Not found' }, 404)
    const adminCount =
      (await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").first<{ c: number }>())?.c ?? 0
    const losesAdmin = target.role === 'admin' && target.status === 'active'
    if (method === 'DELETE') {
      if (id === me.id) return json({ error: 'You cannot delete your own account' }, 400)
      if (losesAdmin && adminCount <= 1) return json({ error: 'Cannot remove the last active admin' }, 400)
      // The last-admin rule is part of the DELETE itself, so two parallel requests cannot both remove the last two admins
      // The target's state is read inside the statement, so a role changed a moment ago cannot slip past the rule
      const [removed] = await env.DB.batch([
        env.DB.prepare("DELETE FROM users WHERE id=? AND (NOT (role='admin' AND status='active') OR (SELECT COUNT(*) FROM users WHERE role='admin' AND status='active') > 1)").bind(id),
        env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM users WHERE id=?)').bind(id, id),
      ])
      if (removed?.meta.changes !== 1) {
        const still = await env.DB.prepare('SELECT 1 AS x FROM users WHERE id=?').bind(id).first()
        return still ? json({ error: 'Cannot remove the last active admin' }, 400) : json({ error: 'Not found' }, 404)
      }
      return json({ ok: true })
    }
    if (method === 'PATCH') {
      if (body.status !== undefined || body.role !== undefined) {
        const status = body.status ?? target.status
        const role = body.role ?? target.role
        if (!['active', 'locked'].includes(String(status)) || !['admin', 'user'].includes(String(role)))
          return json({ error: 'Invalid value' }, 400)
        const stillAdmin = role === 'admin' && status === 'active'
        if (losesAdmin && !stillAdmin && (id === me.id || adminCount <= 1))
          return json({ error: 'Cannot remove the last active admin or lock yourself' }, 400)
        // Only the fields in the request are written (COALESCE), and the last-admin rule reads the target's current state
        const newStatus = body.status === undefined ? null : String(status)
        const newRole = body.role === undefined ? null : String(role)
        const [updated] = await env.DB.batch([
          env.DB.prepare(
            "UPDATE users SET status=COALESCE(?,status), role=COALESCE(?,role), failed_attempts=0, locked_until=0 WHERE id=? AND (NOT (role='admin' AND status='active') OR (COALESCE(?,role)='admin' AND COALESCE(?,status)='active') OR (SELECT COUNT(*) FROM users WHERE role='admin' AND status='active') > 1)",
          ).bind(newStatus, newRole, id, newRole, newStatus),
          env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='locked')").bind(id, id),
        ])
        if (updated?.meta.changes !== 1) {
          const still = await env.DB.prepare('SELECT 1 AS x FROM users WHERE id=?').bind(id).first()
          return still ? json({ error: 'Cannot remove the last active admin or lock yourself' }, 400) : json({ error: 'Not found' }, 404)
        }
      }
      if (body.password !== undefined) {
        if (!validPw(body.password)) return json({ error: 'Temporary password must be 10-128 characters' }, 400)
        const { hash, salt } = await hashPassword(body.password)
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET pw_hash=?, pw_salt=?, must_change=1, failed_attempts=0, locked_until=0 WHERE id=?').bind(hash, salt, id),
          env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
        ])
      }
      return json({ ok: true })
    }
  }
  return json({ error: 'Not found' }, 404)
}
