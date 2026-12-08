// Gate G2 (Phase 2 Semantic layer). Exit 0 only if G1 passes (which re-runs G0), the SQL sandbox refuses COPY, ATTACH,
// read_csv, INSTALL and a second statement, and the preset metrics, time windows and data-quality table equal the
// oracle's summary tables for datasets A, B and C (and the alternative turnover table for A). Dates in two time zones.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const run = (cmd, env = {}) => spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
const results = []
const step = (name, code) => {
  results.push([name, code])
  return code === 0
}

const vitest = (file, extra = []) => ['npx', 'vitest', 'run', file, '--reporter=verbose', ...extra]
const ok =
  step('gate G1 (and G0: check, build, fixtures, e2e)', (console.log('\n=== G2: gate G1'), run(['npm', 'run', 'gate:g1']))) &&
  step('sandbox refuses COPY, ATTACH, read_csv, INSTALL and a second statement', (console.log('\n=== G2: sandbox refusals'), run(vitest('src/semantic/sandbox.test.ts', ['-t', 'refuses'])))) &&
  step('metrics and windows equal the oracle tables for A, B, C (TZ=UTC)', (console.log('\n=== G2: oracle tables, TZ=UTC'), run(vitest('src/semantic/oracle.test.ts'), { TZ: 'UTC' }))) &&
  step('metrics and windows equal the oracle tables for A, B, C (TZ=Asia/Ho_Chi_Minh)', (console.log('\n=== G2: oracle tables, TZ=Asia/Ho_Chi_Minh'), run(vitest('src/semantic/oracle.test.ts'), { TZ: 'Asia/Ho_Chi_Minh' })))

if (ok) {
  console.log('\n=== G2: no fixture values in src, functions, public')
  const hits = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(ts|tsx|js|json|css|html)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !p.endsWith('validators.gen.js')) {
        readFileSync(p, 'utf8').split('\n').forEach((line, i) => /NV0|LUONG_|NHANSU_/.test(line) && hits.push(`${p}:${i + 1}: ${line.trim().slice(0, 100)}`))
      }
    }
  }
  for (const d of ['src', 'functions', 'public']) if (existsSync(d)) walk(d)
  hits.forEach((h) => console.error(h))
  step('no NV0 / LUONG_ / NHANSU_ outside test files', hits.length ? 1 : 0)
}

console.log('\n=== G2 summary')
for (const [n, c] of results) console.log(`${c === 0 ? 'PASS' : 'FAIL'}  ${n}`)
const failed = results.some(([, c]) => c !== 0) || results.length < 5
console.log(failed ? 'GATE G2: FAILED' : 'GATE G2: PASSED')
process.exit(failed ? 1 : 0)
