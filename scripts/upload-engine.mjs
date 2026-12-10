// Usage: node scripts/upload-engine.mjs [--local [--persist-to <dir>]]
// Copies the pinned DuckDB-WASM eh files to R2 bucket hr-base-engine under <version>/<file>.
// Needs `wrangler` and Cloudflare credentials (owner task). With --local it writes to wrangler's local R2 store.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', 'node_modules', '@duckdb', 'duckdb-wasm')
const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
const at = process.argv.indexOf('--persist-to')
const persist = at > 0 && process.argv[at + 1] ? ['--persist-to', process.argv[at + 1]] : []
const local = process.argv.includes('--local') ? ['--local', ...persist] : ['--remote']
const types = { 'duckdb-eh.wasm': 'application/wasm', 'duckdb-browser-eh.worker.js': 'text/javascript' }
for (const [file, type] of Object.entries(types)) {
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `hr-base-engine/${version}/${file}`, '--file', join(dir, 'dist', file), '--content-type', type, ...local], { stdio: 'inherit' })
}
