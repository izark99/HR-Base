// After `npm run fixtures`: regenerated files must equal the committed ones in content.
// xlsx bytes differ on every run (timestamps), so xlsx are compared cell by cell; CSV must be byte-identical.
// On success the committed versions are restored so the working tree stays clean.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 })
const changed = git('diff', '--name-only', '--', 'testcase/data', 'testcase/expected').split('\n').filter(Boolean)
const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'testcase/data', 'testcase/expected').split('\n').filter(Boolean)
const dir = mkdtempSync(join(tmpdir(), 'hrbase-fx-'))
const py = `
import sys
from openpyxl import load_workbook
a = load_workbook(sys.argv[1], data_only=False); b = load_workbook(sys.argv[2], data_only=False)
if a.sheetnames != b.sheetnames: sys.exit('sheet names differ')
for n in a.sheetnames:
    ra = [list(r) for r in a[n].iter_rows(values_only=True)]; rb = [list(r) for r in b[n].iter_rows(values_only=True)]
    if ra != rb: sys.exit('sheet differs: ' + n)
`
const bad = []
for (const f of changed) {
  if (f.endsWith('.xlsx')) {
    const old = join(dir, 'old.xlsx')
    writeFileSync(old, execFileSync('git', ['show', `HEAD:${f}`], { maxBuffer: 1 << 28 }))
    try {
      execFileSync('python3', ['-c', py, f, old], { stdio: 'pipe' })
    } catch (e) {
      bad.push(`${f}: ${String(e.stderr).trim().split('\n').pop()}`)
    }
  } else bad.push(`${f}: content changed`)
}
for (const f of untracked) bad.push(`${f}: new generated file not committed`)
if (bad.length) {
  console.error(`Fixtures are not reproducible (${bad.length}):\n` + bad.slice(0, 20).join('\n'))
  process.exit(1)
}
if (changed.length) git('checkout', '--', 'testcase/data', 'testcase/expected')
console.log(`fixtures reproducible: ${changed.length} regenerated xlsx files equal the committed ones cell by cell`)
