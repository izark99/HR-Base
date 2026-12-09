// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import { handleApi } from '../_lib/routes'
import { hashPassword } from '../_lib/auth'
import { createTestDb } from '../test/d1'
import type { Env } from '../_lib/auth'

let env: Env

async function addUser(username: string, password: string, role: 'admin' | 'user', mustChange = 0) {
  const { hash, salt } = await hashPassword(password)
  await env.DB.prepare(
    'INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at) VALUES (?,?,?,?,?,?)',
  )
    .bind(username, hash, salt, role, mustChange, Date.now())
    .run()
}

async function call(method: string, path: string, body?: unknown, cookie?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cookie) headers.cookie = cookie
  const req = new Request(`https://app.test/api${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const res = await handleApi(req, env, path)
  return { res, data: (await res.json()) as Record<string, unknown> }
}

async function idOf(username: string) {
  const r = await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(username).first<{ id: number }>()
  if (!r) throw new Error('no such user ' + username)
  return r.id
}

async function login(username: string, password: string) {
  const { res, data } = await call('POST', '/login', { username, password })
  const sid = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1]
  return { res, data, cookie: sid ? `sid=${sid}` : undefined }
}

const PW = 'correct-horse-1'

beforeEach(async () => {
  env = { DB: createTestDb() }
  await addUser('admin1', PW, 'admin')
  await addUser('user1', PW, 'user')
})

describe('login', () => {
  it('succeeds and sets an HttpOnly Secure SameSite=Strict cookie', async () => {
    const { res, data } = await login('admin1', PW)
    expect(res.status).toBe(200)
    expect(data.role).toBe('admin')
    const c = res.headers.get('set-cookie') ?? ''
    expect(c).toMatch(/HttpOnly/)
    expect(c).toMatch(/Secure/)
    expect(c).toMatch(/SameSite=Strict/)
  })
  it('rejects wrong password and unknown user with the same message', async () => {
    const a = await login('admin1', 'wrong-password-1')
    const b = await login('nobody', 'wrong-password-1')
    expect(a.res.status).toBe(401)
    expect(b.res.status).toBe(401)
    expect(a.data.error).toBe(b.data.error)
  })
  it('locks for 15 minutes after 5 failures, even with the right password', async () => {
    for (let i = 0; i < 5; i++) await login('user1', 'wrong-password-1')
    const { res } = await login('user1', PW)
    expect(res.status).toBe(429)
    const u = await env.DB.prepare('SELECT locked_until FROM users WHERE username=?').bind('user1').first<{ locked_until: number }>()
    expect((u?.locked_until ?? 0) - Date.now()).toBeGreaterThan(14 * 60 * 1000)
  })
  it('refuses an administratively locked account', async () => {
    await env.DB.prepare("UPDATE users SET status='locked' WHERE username='user1'").run()
    expect((await login('user1', PW)).res.status).toBe(403)
  })
  it('stores only a hash of the session token', async () => {
    const { cookie } = await login('admin1', PW)
    const token = (cookie ?? '').slice(4)
    const row = await env.DB.prepare('SELECT token_hash FROM sessions').first<{ token_hash: string }>()
    expect(row?.token_hash).not.toBe(token)
    expect(row?.token_hash).toHaveLength(64)
  })
})

describe('login lockout under parallel guesses', () => {
  it('only the first five guesses of a flood are checked: a correct password after the flood is refused, then the lock holds', async () => {
    // The correct password is the 6th guess of the flood: the old code compared every guess and let it in
    const flood = await Promise.all(Array.from({ length: 9 }, (_, i) => login('user1', i === 5 ? PW : 'wrong-password-1')))
    expect(flood[5]?.res.status).toBe(429)
    const u = await env.DB.prepare('SELECT locked_until FROM users WHERE username=?').bind('user1').first<{ locked_until: number }>()
    expect(u?.locked_until ?? 0).toBeGreaterThan(Date.now())
    expect((await login('user1', PW)).res.status).toBe(429)
  })
  it('counts every failed attempt even when requests overlap', async () => {
    await Promise.all(Array.from({ length: 6 }, () => login('user1', 'wrong-password-1')))
    expect((await login('user1', PW)).res.status).toBe(429)
  })
})

describe('session and csrf', () => {
  it('/me needs a session, and logout ends it', async () => {
    expect((await call('GET', '/me')).res.status).toBe(401)
    const { cookie } = await login('admin1', PW)
    expect((await call('GET', '/me', undefined, cookie)).res.status).toBe(200)
    await call('POST', '/logout', {}, cookie)
    expect((await call('GET', '/me', undefined, cookie)).res.status).toBe(401)
  })
  it('rejects a foreign origin and non-JSON writes', async () => {
    const bad = new Request('https://app.test/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
      body: '{}',
    })
    expect((await handleApi(bad, env, '/login')).status).toBe(403)
    const text = new Request('https://app.test/api/login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
    expect((await handleApi(text, env, '/login')).status).toBe(415)
  })
})

describe('change password', () => {
  it('is forced for must_change users and blocks other routes until done', async () => {
    await addUser('temp', 'temporary-pass-1', 'admin', 1)
    const { cookie } = await login('temp', 'temporary-pass-1')
    expect((await call('GET', '/admin/users', undefined, cookie)).res.status).toBe(403)
    expect((await call('POST', '/change-password', { current: 'temporary-pass-1', next: 'temporary-pass-1' }, cookie)).res.status).toBe(400)
    expect((await call('POST', '/change-password', { current: 'temporary-pass-1', next: 'short' }, cookie)).res.status).toBe(400)
    expect((await call('POST', '/change-password', { current: 'wrong-current-1', next: 'brand-new-pass-1' }, cookie)).res.status).toBe(400)
    expect((await call('POST', '/change-password', { current: 'temporary-pass-1', next: 'brand-new-pass-1' }, cookie)).res.status).toBe(200)
    expect((await call('GET', '/admin/users', undefined, cookie)).res.status).toBe(200)
    expect((await login('temp', 'brand-new-pass-1')).res.status).toBe(200)
  })
})

describe('admin users', () => {
  it('forbids non-admins', async () => {
    const { cookie } = await login('user1', PW)
    expect((await call('GET', '/admin/users', undefined, cookie)).res.status).toBe(403)
  })
  it('creates users with validation, duplicates and a forced password change', async () => {
    const { cookie } = await login('admin1', PW)
    expect((await call('POST', '/admin/users', { username: 'a b', password: PW }, cookie)).res.status).toBe(400)
    expect((await call('POST', '/admin/users', { username: 'new.user', password: 'short' }, cookie)).res.status).toBe(400)
    expect((await call('POST', '/admin/users', { username: 'new.user', password: PW }, cookie)).res.status).toBe(201)
    expect((await call('POST', '/admin/users', { username: 'NEW.user', password: PW }, cookie)).res.status).toBe(409)
    const l = await login('new.user', PW)
    expect(l.data.must_change).toBe(true)
  })
  it('protects the last active admin from demotion, locking and deletion', async () => {
    const { cookie } = await login('admin1', PW)
    const id = await idOf('admin1')
    expect((await call('PATCH', `/admin/users/${id}`, { role: 'user' }, cookie)).res.status).toBe(400)
    expect((await call('PATCH', `/admin/users/${id}`, { status: 'locked' }, cookie)).res.status).toBe(400)
    expect((await call('DELETE', `/admin/users/${id}`, undefined, cookie)).res.status).toBe(400)
  })
  it('lets an admin demote another admin when two are active, but never delete self', async () => {
    await addUser('admin2', PW, 'admin')
    const { cookie } = await login('admin1', PW)
    const id1 = await idOf('admin1')
    const id2 = await idOf('admin2')
    expect((await call('DELETE', `/admin/users/${id1}`, undefined, cookie)).res.status).toBe(400)
    expect((await call('PATCH', `/admin/users/${id2}`, { role: 'user' }, cookie)).res.status).toBe(200)
  })
  it('two admins removing each other in parallel cannot leave the system without an active admin', async () => {
    await addUser('admin2', PW, 'admin')
    const a = await login('admin1', PW)
    const b = await login('admin2', PW)
    const id1 = await idOf('admin1')
    const id2 = await idOf('admin2')
    const [x, y] = await Promise.all([
      call('PATCH', `/admin/users/${id2}`, { status: 'locked' }, a.cookie),
      call('PATCH', `/admin/users/${id1}`, { status: 'locked' }, b.cookie),
    ])
    expect([x.res.status, y.res.status].sort()).toEqual([200, 400])
    const left = await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active'").first<{ c: number }>()
    expect(left?.c).toBe(1)
  })
  it('locking a user or resetting their password ends their sessions', async () => {
    const admin = await login('admin1', PW)
    const user = await login('user1', PW)
    const id = await idOf('user1')
    await call('PATCH', `/admin/users/${id}`, { password: 'reset-pass-12345' }, admin.cookie)
    expect((await call('GET', '/me', undefined, user.cookie)).res.status).toBe(401)
    const again = await login('user1', 'reset-pass-12345')
    expect(again.data.must_change).toBe(true)
    await call('PATCH', `/admin/users/${id}`, { status: 'locked' }, admin.cookie)
    expect((await call('GET', '/me', undefined, again.cookie)).res.status).toBe(401)
  })
  it('deleting a user removes their sessions', async () => {
    const admin = await login('admin1', PW)
    const user = await login('user1', PW)
    const id = await idOf('user1')
    expect((await call('DELETE', `/admin/users/${id}`, undefined, admin.cookie)).res.status).toBe(200)
    expect((await call('GET', '/me', undefined, user.cookie)).res.status).toBe(401)
  })
})
