// Gate G3 (Phase 3 Tool: yearly report). Exit 0 only if G2 passes (which re-runs G1 and G0), every report built month by
// month equals the one-run build, and the independent Python comparer prints REPORT OK for each expected report of A, B
// and C, on the month-by-month files and on the one-run files. The testcase kit must be unchanged.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const OUT = join('.cache', 'g3')
const EXPECTED = { A: [2025], B: [2024, 2025], C: [2023, 2024, 2025] }
const run = (cmd, env = {}) => spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
const results = []
const step = (name, code) => {
  results.push([name, code])
  return code === 0
}
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3'

function compareAll(kind) {
  let bad = 0
  for (const [ds, years] of Object.entries(EXPECTED)) {
    for (const y of years) {
      const actual = join(OUT, kind, ds, `report_${y}.xlsx`)
      const expected = join('testcase', 'expected', ds, `report_${y}.xlsx`)
      if (!existsSync(actual)) {
        console.error(`MISSING ${actual}`)
        bad++
        continue
      }
      const r = spawnSync(python, ['testcase/compare_report.py', actual, expected], { encoding: 'utf8' })
      const line = `${ds} report_${y} (${kind === 'chain' ? 'month by month' : 'one run'}): ${(r.stdout + r.stderr).trim().split('\n')[0]}`
      console.log(line)
      if (r.status !== 0 || !r.stdout.includes('REPORT OK')) {
        console.error((r.stdout + r.stderr).slice(0, 2000))
        bad++
      }
    }
  }
  return bad
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const ok =
  step('gate G2 (and G1, G0: check, build, fixtures, e2e, oracle)', (console.log('\n=== G3: gate G2'), run(['npm', 'run', 'gate:g2']))) &&
  step('12 monthly runs equal a one-run build for A; per-year chains for B and C equal one run', (console.log('\n=== G3: monthly chains vs one run'), run(['npx', 'vitest', 'run', 'src/report/chain.test.ts', '--reporter=verbose'], { G3_OUT: OUT }))) &&
  step('compare_report.py: REPORT OK for A, B, C built month by month', (console.log('\n=== G3: compare_report.py on the month-by-month reports'), compareAll('chain'))) &&
  step('compare_report.py: REPORT OK for the one-run builds', (console.log('\n=== G3: compare_report.py on the one-run reports'), compareAll('one'))) &&
  step('testcase kit unchanged', (console.log('\n=== G3: testcase untouched'), run(['node', 'scripts/check-testcase-untouched.mjs'])))

console.log('\n=== G3 summary')
for (const [n, c] of results) console.log(`${c === 0 ? 'PASS' : 'FAIL'}  ${n}`)
const failed = results.some(([, c]) => c !== 0) || results.length < 5
console.log(failed ? 'GATE G3: FAILED' : 'GATE G3: PASSED')
process.exit(failed ? 1 : 0)
