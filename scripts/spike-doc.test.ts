import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const file = join(import.meta.dirname, '..', 'docs', 'SPIKE.md')
const doc = existsSync(file) ? readFileSync(file, 'utf8') : ''
const sections = doc.split(/^## (?=\d\. )/m).slice(1)

const ITEMS = [
  'DuckDB-WASM size and first load',
  'OPFS persistence',
  '5 PERF yearly reports',
  'monthly run',
  'heaviest metrics',
  'ExcelJS write',
]

describe('docs/SPIKE.md', () => {
  it('has the six numbered spike items', () => {
    expect(sections).toHaveLength(6)
    ITEMS.forEach((name, i) => expect(sections[i]?.split('\n')[0], name).toContain(name))
  })
  it('gives each item a measured number, a target and a verdict', () => {
    expect(sections).toHaveLength(6)
    for (const [i, s] of sections.entries()) {
      expect(s, `item ${i + 1} measured`).toMatch(/\*\*Measured:\*\*[^\n]*\d/)
      expect(s, `item ${i + 1} target`).toMatch(/\*\*Target:\*\*[^\n]*\d/)
      expect(s, `item ${i + 1} verdict`).toMatch(/\*\*Verdict:\*\*\s+(Pass|Miss|Partial)/)
    }
  })
  it('records the fallback decision and the test conditions', () => {
    expect(doc).toMatch(/^## Fallback decision/m)
    expect(doc).toMatch(/^## Conditions/m)
  })
})
