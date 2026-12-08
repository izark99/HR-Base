import { expect, test } from '@playwright/test'

const base = '/engine/1.32.0'

test('engine files are served same-origin with immutable cache headers', async ({ request }) => {
  const wasm = await request.get(`${base}/duckdb-eh.wasm`)
  expect(wasm.status()).toBe(200)
  expect(wasm.headers()['content-type']).toBe('application/wasm')
  expect(wasm.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
  const body = await wasm.body()
  expect([...body.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d]) // "\0asm"
  expect(body.byteLength).toBeGreaterThan(10_000_000)

  const worker = await request.get(`${base}/duckdb-browser-eh.worker.js`)
  expect(worker.headers()['content-type']).toBe('text/javascript')
  expect((await request.get(`${base}/package.json`)).status()).toBe(404)
  expect((await request.get('/engine/9.9.9/duckdb-eh.wasm')).status()).toBe(404)
})
