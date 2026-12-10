// Gate G0 (Phase 0 Foundation and spike). Exit 0 only if every step passes.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const steps = [
  ['npm run check:fast', ['npm', 'run', 'check:fast']],
  ['npm run build', ['npm', 'run', 'build']],
  ['npm run fixtures', ['npm', 'run', 'fixtures']],
  ['fixtures reproducible', ['node', 'scripts/check-fixtures-reproducible.mjs']],
  ['testcase untouched', ['node', 'scripts/check-testcase-untouched.mjs']],
  ['end-to-end tests', ['npx', 'playwright', 'test', '--trace', 'off']],
  // The real server stack: sign-in, draft, publish, users (wrangler pages dev with local D1 and R2)
  ['server end-to-end tests', ['npm', 'run', 'e2e:server']],
]
const results = []
for (const [name, cmd] of steps) {
  console.log(`\n=== G0: ${name}`)
  const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit' })
  results.push([name, r.status ?? 1])
  if (r.status !== 0) break
}

const expected = ['A/report_2025.xlsx', 'B/report_2024.xlsx', 'C/dashboard_expected.xlsx']
const missing = expected.filter((f) => !existsSync(`testcase/expected/${f}`))
results.push([`expected files exist (${expected.length})`, missing.length ? 1 : 0])
if (missing.length) console.error('Missing:', missing.join(', '))

const spike = readFileSync('docs/SPIKE.md', 'utf8').split(/^## (?=\d\. )/m).slice(1)
const okSpike = spike.length === 6 && spike.every((s) => /\*\*Measured:\*\*[^\n]*\d/.test(s))
results.push(['docs/SPIKE.md has 6 measured items', okSpike ? 0 : 1])

console.log('\n=== G0 summary')
for (const [n, c] of results) console.log(`${c === 0 ? 'PASS' : 'FAIL'}  ${n}`)
const failed = results.some(([, c]) => c !== 0)
console.log(failed ? 'GATE G0: FAILED' : 'GATE G0: PASSED')
process.exit(failed ? 1 : 0)
