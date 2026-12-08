import { Env, json, hashPassword, safeEqual, sha256Hex, currentUser, sessionCookie, hex, getCookie, SessionUser } from '../_lib/auth';

const SESSION_MS = 8 * 3600 * 1000;
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
const validUser = (u: unknown): u is string => typeof u === 'string' && /^[A-Za-z0-9._-]{3,40}$/.test(u);
const validPw = (p: unknown): p is string => typeof p === 'string' && p.length >= 10 && p.length <= 128;

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  const path = '/' + ((params.path as string[]) || []).join('/');
  const method = request.method;
  try {
    if (method !== 'GET' && method !== 'HEAD') {
      // CSRF defence in depth (cookie is SameSite=Strict): same-origin + JSON only
      const origin = request.headers.get('origin');
      if (origin && origin !== new URL(request.url).origin) return json({ error: 'Bad origin' }, 403);
      if (!(request.headers.get('content-type') || '').includes('application/json') && method !== 'DELETE') return json({ error: 'JSON required' }, 415);
    }
    const body: any = ['POST', 'PUT', 'PATCH'].includes(method) ? await request.json().catch(() => ({})) : {};

    if (path === '/login' && method === 'POST') {
      const { username, password } = body;
      if (typeof username !== 'string' || typeof password !== 'string') return json({ error: 'Invalid credentials' }, 401);
      const u = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first<any>();
      const dummy = await hashPassword(password, '00'.repeat(16)); // constant-ish work for unknown users
      if (!u) return json({ error: 'Invalid credentials' }, 401);
      if (u.status === 'locked') return json({ error: 'Account locked. Contact an administrator.' }, 403);
      if (u.locked_until > Date.now()) return json({ error: 'Too many attempts. Try again later.' }, 429);
      const { hash } = await hashPassword(password, u.pw_salt);
      void dummy;
      if (!safeEqual(hash, u.pw_hash)) {
        const fails = u.failed_attempts + 1;
        await env.DB.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
          .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0, u.id).run();
        return json({ error: 'Invalid credentials' }, 401);
      }
      const token = hex(crypto.getRandomValues(new Uint8Array(32)));
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
        env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').bind(await sha256Hex(token), u.id, Date.now() + SESSION_MS),
        env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0, last_login = ? WHERE id = ?').bind(Date.now(), u.id),
      ]);
      return json({ username: u.username, role: u.role, must_change: !!u.must_change }, 200, { 'set-cookie': sessionCookie(token, SESSION_MS / 1000) });
    }
    if (path === '/logout' && method === 'POST') {
      const t = getCookie(request, 'sid');
      if (t) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(t)).run();
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
    }

    const me = await currentUser(request, env);
    if (path === '/me' && method === 'GET') return me ? json({ username: me.username, role: me.role, must_change: !!me.must_change }) : json({ error: 'Unauthenticated' }, 401);
    if (!me) return json({ error: 'Unauthenticated' }, 401);

    if (path === '/change-password' && method === 'POST') {
      const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(me.id).first<any>();
      const cur = await hashPassword(String(body.current ?? ''), u.pw_salt);
      if (!safeEqual(cur.hash, u.pw_hash)) return json({ error: 'Current password is incorrect' }, 400);
      if (!validPw(body.next)) return json({ error: 'New password must be 10-128 characters' }, 400);
      if (body.next === body.current) return json({ error: 'New password must differ' }, 400);
      const { hash, salt } = await hashPassword(body.next);
      await env.DB.prepare('UPDATE users SET pw_hash=?, pw_salt=?, must_change=0 WHERE id=?').bind(hash, salt, me.id).run();
      return json({ ok: true });
    }

    // Everything below requires a completed password change
    if (me.must_change) return json({ error: 'Password change required' }, 403);

    if (path === '/config/mapping' && method === 'GET') {
      const r = await env.DB.prepare("SELECT value, updated_by, updated_at FROM app_config WHERE key='mapping'").first<any>();
      return json(r ? { mapping: JSON.parse(r.value), updated_by: r.updated_by, updated_at: r.updated_at } : { mapping: null });
    }

    if (me.role !== 'admin') return json({ error: 'Forbidden' }, 403);
    return await adminRoutes(path, method, body, me, env);
  } catch (e: any) {
    return json({ error: 'Server error' }, 500);
  }
};

async function adminRoutes(path: string, method: string, body: any, me: SessionUser, env: Env) {
  if (path === '/config/mapping' && method === 'PUT') {
    const m = body.mapping;
    if (!m || !Array.isArray(m.components) || !Array.isArray(m.jobs)) return json({ error: 'Invalid mapping' }, 400);
    const okB = ['BASE', 'ALLOW', 'VAR', 'LTI', 'BEN', 'EXCL'];
    if (m.components.some((c: any) => typeof c?.item !== 'string' || !okB.includes(c?.bucket))) return json({ error: 'Invalid bucket in mapping' }, 400);
    const s = JSON.stringify(m);
    if (s.length > 900_000) return json({ error: 'Mapping too large' }, 413);
    await env.DB.prepare("INSERT INTO app_config (key,value,updated_by,updated_at) VALUES ('mapping',?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at")
      .bind(s, me.username, Date.now()).run();
    return json({ ok: true });
  }
  if (path === '/admin/users' && method === 'GET') {
    const r = await env.DB.prepare('SELECT id, username, role, status, must_change, last_login, created_at FROM users ORDER BY username').all();
    return json({ users: r.results });
  }
  if (path === '/admin/users' && method === 'POST') {
    if (!validUser(body.username)) return json({ error: 'Username: 3-40 chars, letters, digits, . _ -' }, 400);
    if (!validPw(body.password)) return json({ error: 'Temporary password must be 10-128 characters' }, 400);
    const role = body.role === 'admin' ? 'admin' : 'user';
    const { hash, salt } = await hashPassword(body.password);
    try {
      await env.DB.prepare('INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at) VALUES (?,?,?,?,1,?)').bind(body.username, hash, salt, role, Date.now()).run();
    } catch { return json({ error: 'Username already exists' }, 409); }
    return json({ ok: true }, 201);
  }
  const m = path.match(/^\/admin\/users\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first<any>();
    if (!target) return json({ error: 'Not found' }, 404);
    const adminCount = (await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").first<any>()).c as number;
    const losesAdmin = target.role === 'admin' && target.status === 'active';
    if (method === 'DELETE') {
      if (id === me.id) return json({ error: 'You cannot delete your own account' }, 400);
      if (losesAdmin && adminCount <= 1) return json({ error: 'Cannot remove the last active admin' }, 400);
      await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id), env.DB.prepare('DELETE FROM users WHERE id=?').bind(id)]);
      return json({ ok: true });
    }
    if (method === 'PATCH') {
      if (body.status !== undefined || body.role !== undefined) {
        const status = body.status ?? target.status, role = body.role ?? target.role;
        if (!['active', 'locked'].includes(status) || !['admin', 'user'].includes(role)) return json({ error: 'Invalid value' }, 400);
        const stillAdmin = role === 'admin' && status === 'active';
        if (losesAdmin && !stillAdmin && (id === me.id || adminCount <= 1)) return json({ error: 'Cannot remove the last active admin or lock yourself' }, 400);
        await env.DB.prepare('UPDATE users SET status=?, role=?, failed_attempts=0, locked_until=0 WHERE id=?').bind(status, role, id).run();
        if (status === 'locked') await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
      }
      if (body.password !== undefined) {
        if (!validPw(body.password)) return json({ error: 'Temporary password must be 10-128 characters' }, 400);
        const { hash, salt } = await hashPassword(body.password);
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET pw_hash=?, pw_salt=?, must_change=1, failed_attempts=0, locked_until=0 WHERE id=?').bind(hash, salt, id),
          env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id)]);
      }
      return json({ ok: true });
    }
  }
  return json({ error: 'Not found' }, 404);
}
