import { hashPassword, type Env } from '../_lib/auth'
import { handleApi } from '../_lib/routes'
import '../_lib/config-routes'
import { createTestDb } from './d1'

export const PW = 'correct-horse-1'

export function newEnv(): Env {
  return { DB: createTestDb() }
}

export async function addUser(env: Env, username: string, role: 'admin' | 'user', mustChange = 0) {
  const { hash, salt } = await hashPassword(PW)
  await env.DB.prepare(
    'INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at) VALUES (?,?,?,?,?,?)',
  )
    .bind(username, hash, salt, role, mustChange, Date.now())
    .run()
}

export interface Reply {
  status: number
  data: Record<string, unknown>
  headers: Headers
}

export async function call(env: Env, method: string, path: string, body?: unknown, cookie?: string): Promise<Reply> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cookie) headers.cookie = cookie
  const req = new Request(`https://app.test/api${path}`, {
    method,
    headers,
    ...(body === undefined || method === 'GET' ? {} : { body: JSON.stringify(body) }),
  })
  const res = await handleApi(req, env, path)
  return { status: res.status, data: (await res.json()) as Record<string, unknown>, headers: res.headers }
}

export async function login(env: Env, username: string) {
  const r = await call(env, 'POST', '/login', { username, password: PW })
  const sid = /sid=([0-9a-f]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]
  if (!sid) throw new Error('login failed for ' + username)
  return `sid=${sid}`
}
