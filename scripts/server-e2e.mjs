// Starts the real server stack for the server e2e tests: a production build (no local mode, so it signs in), a fresh
// local D1 with the migrations and one admin, the DuckDB engine in the local R2 store, then `wrangler pages dev`.
// Everything lives in .cache/server-e2e and is wiped on every start. Usage: node scripts/server-e2e.mjs [port]
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const port = process.argv[2] ?? '8789'
const state = join(root, '.cache', 'server-e2e')
const out = join(root, 'dist-server')
export const ADMIN = { user: 'admin', password: 'Temp-Admin-Pass-1' }
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })

rmSync(state, { recursive: true, force: true })
mkdirSync(state, { recursive: true })
// No HRBASE_PROBE: this is the build users get, so the sign-in gate is on
run('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], { HRBASE_PROBE: '' })
run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'hr-base-db', '--local', '--persist-to', state])
const sql = execFileSync('node', ['scripts/make-admin-sql.mjs', ADMIN.user, ADMIN.password], { cwd: root, encoding: 'utf8' }).trim()
run('npx', ['wrangler', 'd1', 'execute', 'hr-base-db', '--local', '--persist-to', state, '--command', sql])
run('node', ['scripts/upload-engine.mjs', '--local', '--persist-to', state])

const server = spawn('npx', ['wrangler', 'pages', 'dev', out, '--port', port, '--persist-to', state], { cwd: root, stdio: 'inherit' })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig))
server.on('exit', (code) => process.exit(code ?? 0))
