// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { handleEngine } from './engine'
import type { Env } from './auth'

const V = '1.32.0'
const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])

function fakeR2(files: Record<string, Uint8Array>) {
  const reads: string[] = []
  const bucket = {
    async get(key: string) {
      reads.push(key)
      const f = files[key]
      if (!f) return null
      return { body: new Response(f).body, size: f.byteLength, httpEtag: `"etag-${key}"`, writeHttpMetadata() {} }
    },
  }
  return { env: { DB: {} as D1Database, ENGINE: bucket as unknown as R2Bucket } as Env, reads }
}
const req = (path: string, init: RequestInit = {}) => new Request('https://app.test/engine' + path, init)

describe('/engine/*', () => {
  it('streams the wasm with immutable cache headers and the right content type', async () => {
    const { env } = fakeR2({ [`${V}/duckdb-eh.wasm`]: bytes })
    const res = await handleEngine(req(`/${V}/duckdb-eh.wasm`), env, `/${V}/duckdb-eh.wasm`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/wasm')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(res.headers.get('etag')).toBe(`"etag-${V}/duckdb-eh.wasm"`)
    expect(res.headers.get('content-length')).toBe(String(bytes.byteLength))
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes)
  })
  it('serves the worker script as javascript', async () => {
    const { env } = fakeR2({ [`${V}/duckdb-browser-eh.worker.js`]: bytes })
    const res = await handleEngine(req(`/${V}/duckdb-browser-eh.worker.js`), env, `/${V}/duckdb-browser-eh.worker.js`)
    expect(res.headers.get('content-type')).toBe('text/javascript')
  })
  it('answers 304 when the etag matches, without reading the body', async () => {
    const { env } = fakeR2({ [`${V}/duckdb-eh.wasm`]: bytes })
    const res = await handleEngine(
      req(`/${V}/duckdb-eh.wasm`, { headers: { 'if-none-match': `"etag-${V}/duckdb-eh.wasm"` } }),
      env,
      `/${V}/duckdb-eh.wasm`,
    )
    expect(res.status).toBe(304)
  })
  it('serves HEAD with headers and no body', async () => {
    const { env } = fakeR2({ [`${V}/duckdb-eh.wasm`]: bytes })
    const res = await handleEngine(req(`/${V}/duckdb-eh.wasm`, { method: 'HEAD' }), env, `/${V}/duckdb-eh.wasm`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('')
  })
  it('returns 404 for a missing object', async () => {
    const { env } = fakeR2({})
    expect((await handleEngine(req(`/${V}/duckdb-eh.wasm`), env, `/${V}/duckdb-eh.wasm`)).status).toBe(404)
  })
  it('only serves allowlisted files under a version folder and never reads R2 for anything else', async () => {
    const { env, reads } = fakeR2({ 'secret.txt': bytes, [`${V}/other.bin`]: bytes })
    for (const p of ['/secret.txt', `/${V}/other.bin`, `/../${V}/duckdb-eh.wasm`, `/${V}/../duckdb-eh.wasm`, '/%2e%2e/duckdb-eh.wasm', `/${V}/duckdb-eh.wasm/x`, '/', '', `/${V}/constructor`, `/${V}/__proto__`, `/${V}/toString`]) {
      expect((await handleEngine(req(p), env, p)).status, p).toBe(404)
    }
    expect(reads).toEqual([])
  })
  it('rejects non-GET methods', async () => {
    const { env } = fakeR2({ [`${V}/duckdb-eh.wasm`]: bytes })
    expect((await handleEngine(req(`/${V}/duckdb-eh.wasm`, { method: 'POST' }), env, `/${V}/duckdb-eh.wasm`)).status).toBe(405)
  })
  it('explains when the R2 binding is missing', async () => {
    const res = await handleEngine(req(`/${V}/duckdb-eh.wasm`), { DB: {} as D1Database }, `/${V}/duckdb-eh.wasm`)
    expect(res.status).toBe(503)
  })
})
