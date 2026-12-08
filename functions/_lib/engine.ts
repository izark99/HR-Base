import type { Env } from './auth'

const FILES: Record<string, string> = {
  'duckdb-eh.wasm': 'application/wasm',
  'duckdb-browser-eh.worker.js': 'text/javascript',
}
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$/
const IMMUTABLE = 'public, max-age=31536000, immutable'

const text = (status: number, msg: string, extra: Record<string, string> = {}) =>
  new Response(msg, { status, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store', ...extra } })

/**
 * Serves the DuckDB-WASM engine files from R2 at /engine/<version>/<file>.
 * The URL carries the version, so responses are immutable. No auth: the files are public library code.
 * Only the allowlisted names are ever looked up, so a request cannot read other objects in the bucket.
 */
export async function handleEngine(request: Request, env: Env, path: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'Method not allowed', { allow: 'GET, HEAD' })
  const parts = path.split('/').filter((p, i) => !(i === 0 && p === ''))
  const [version, file, ...rest] = parts
  const contentType = file !== undefined && Object.hasOwn(FILES, file) ? FILES[file] : undefined
  if (!version || !file || rest.length > 0 || !VERSION.test(version) || !contentType) return text(404, 'Not found')
  if (!env.ENGINE) return text(503, 'Engine storage (R2 binding ENGINE) is not configured')

  const obj = await env.ENGINE.get(`${version}/${file}`)
  if (!obj) return text(404, 'Not found')
  const headers: Record<string, string> = { 'content-type': contentType, 'cache-control': IMMUTABLE, etag: obj.httpEtag }
  if (request.headers.get('if-none-match') === obj.httpEtag) {
    await obj.body.cancel()
    return new Response(null, { status: 304, headers })
  }
  headers['content-length'] = String(obj.size)
  if (request.method === 'HEAD') {
    await obj.body.cancel()
    return new Response(null, { status: 200, headers })
  }
  return new Response(obj.body, { status: 200, headers })
}
