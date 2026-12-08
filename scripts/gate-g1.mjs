// Gate G1 (Phase 1 Pipeline). Exit 0 only if G0 passes and the pipeline output for datasets A, B and C equals
// testcase/expected/*/clean/*.csv, with no fixture values in app code. Dates are checked in two time zones.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const run = (cmd, env = {}) => spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
const results = []
const step = (name, code) => {
  results.push([name, code])
  return code === 0
}

const compare = ['npx', 'vitest', 'run', 'src/pipeline/preset.test.ts', '--reporter=verbose']
const ok =
  step('gate G0 (check, build, fixtures, e2e)', (console.log('\n=== G1: gate G0'), run(['npm', 'run', 'gate:g0']))) &&
  step('clean tables A, B, C equal expected/*/clean (TZ=UTC)', (console.log('\n=== G1: pipeline vs expected, TZ=UTC'), run(compare, { TZ: 'UTC' }))) &&
  step('clean tables A, B, C equal expected/*/clean (TZ=Asia/Ho_Chi_Minh)', (console.log('\n=== G1: pipeline vs expected, TZ=Asia/Ho_Chi_Minh'), run(compare, { TZ: 'Asia/Ho_Chi_Minh' })))

// No fixture values in app code: employee IDs, file-name prefixes of the samples. Test files are allowed to use them.
if (ok) {
  console.log('\n=== G1: no fixture values in src, functions, public')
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

console.log('\n=== G1 summary')
for (const [n, c] of results) console.log(`${c === 0 ? 'PASS' : 'FAIL'}  ${n}`)
const failed = results.some(([, c]) => c !== 0) || results.length < 4
console.log(failed ? 'GATE G1: FAILED' : 'GATE G1: PASSED')
process.exit(failed ? 1 : 0)
