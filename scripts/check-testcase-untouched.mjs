// The build must never edit the testcase scripts, rules or config (PROMPT.md hard rules).
// Baseline: `main` when it already contains testcase/, otherwise the commit that first added the kit.
// Fails on any committed or uncommitted difference. testcase/data and testcase/expected are generated and not checked.
import { execFileSync } from 'node:child_process'

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim()
const PROTECTED = ['testcase/make_fixtures.py', 'testcase/reference_oracle.py', 'testcase/compare_report.py', 'testcase/TEST_RULES.md', 'testcase/config']

let base = ''
try {
  if (git('ls-tree', '--name-only', 'main', '--', 'testcase/make_fixtures.py')) base = 'main'
} catch { /* no local main */ }
if (!base) base = git('log', '--diff-filter=A', '--format=%H', '-1', '--', 'testcase/make_fixtures.py')
if (!base) {
  console.error('Cannot find the commit that added testcase/')
  process.exit(1)
}
const diff = git('diff', '--stat', base, '--', ...PROTECTED)
if (diff) {
  console.error(`testcase/ protected files differ from ${base}:\n${diff}`)
  process.exit(1)
}
console.log(`testcase/ protected files unchanged since ${base.slice(0, 7)}`)
