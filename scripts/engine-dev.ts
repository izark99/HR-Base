// Local stand-in for the R2-backed /engine/* route: serves the two DuckDB-WASM files from node_modules.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Plugin } from 'vite'

const root = join(import.meta.dirname, '..')
const pkgDir = join(root, 'node_modules', '@duckdb', 'duckdb-wasm')
const FILES: Record<string, string> = {
  'duckdb-eh.wasm': 'application/wasm',
  'duckdb-browser-eh.worker.js': 'text/javascript',
}

export function engineVersion(): string {
  return (JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { version: string }).version
}

export function resolveEngineFile(urlPath: string): { path: string; contentType: string } | null {
  const m = /^\/engine\/([^/]+)\/([^/]+)$/.exec(urlPath.split('?')[0] ?? '')
  const version = m?.[1]
  const file = m?.[2]
  if (!version || !file || version !== engineVersion()) return null
  const contentType = FILES[file]
  if (!contentType) return null
  const path = join(pkgDir, 'dist', file)
  return existsSync(path) ? { path, contentType } : null
}

function serve(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/engine/')) return next()
  const f = resolveEngineFile(req.url)
  if (!f) {
    res.statusCode = 404
    return res.end('Not found')
  }
  res.setHeader('content-type', f.contentType)
  res.setHeader('cache-control', 'public, max-age=31536000, immutable')
  res.setHeader('content-length', String(statSync(f.path).size))
  if (req.method === 'HEAD') return res.end()
  createReadStream(f.path).pipe(res)
}

export function engineDevPlugin(): Plugin {
  return {
    name: 'hrbase-engine-dev',
    configureServer: (s) => void s.middlewares.use(serve),
    configurePreviewServer: (s) => void s.middlewares.use(serve),
  }
}
