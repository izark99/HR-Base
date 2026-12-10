// Gate G4: the nine acceptance steps of docs/SPEC.md.
//   step 4, one-run build of dataset A: the Data screen caps a run at 50 files (SPEC "Scale target") and A has 73 raw
//   files, so this one is run at engine level (the same code the Tool runs): the one-run report is written by
//   src/report/chain.test.ts and compare_report.py compares it with expected/A/report_2025.xlsx.
//   every other step: the browser run (e2e-server/acceptance.spec.ts) against the real server stack, headless.
// Exit 0 only if both pass.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const OUT = join('.cache', 'acceptance-engine')
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3'
const run = (cmd, env = {}) => spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
console.log('\n=== acceptance step 4 (A, one run of the whole year, engine level)')
if (run(['npx', 'vitest', 'run', 'src/report/chain.test.ts'], { G3_OUT: OUT }) !== 0) process.exit(1)
const actual = join(OUT, 'one', 'A', 'report_2025.xlsx')
if (!existsSync(actual)) {
  console.error(`MISSING ${actual}`)
  process.exit(1)
}
const r = spawnSync(python, ['testcase/compare_report.py', actual, join('testcase', 'expected', 'A', 'report_2025.xlsx')], { encoding: 'utf8' })
console.log(`A/report_2025.xlsx (one-run build, engine level): ${(r.stdout + r.stderr).trim().split('\n')[0]}`)
if (r.status !== 0 || !r.stdout.includes('REPORT OK')) {
  console.error((r.stdout + r.stderr).slice(0, 2000))
  process.exit(1)
}

console.log('\n=== acceptance steps 1-9 in the browser')
process.exit(run(['npx', 'playwright', 'test', '-c', 'playwright.acceptance.config.ts', '--trace', 'off']))
