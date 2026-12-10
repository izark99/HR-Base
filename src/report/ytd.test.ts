// @vitest-environment node
// T3.2: monthly YTD run = previous yearly report + new raw month (R26, R28).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { createNodeSql } from '../pipeline/duckdb-node'
import { hashBytes } from '../pipeline/hash'
import { runFile, type RunContext } from '../pipeline/run'
import { PAY_MAP, TESTCASE_ROOT, lookupRows } from '../pipeline/testkit'
import { readWorkbook } from '../workers/data-core'
import type { YearData } from './contract'
import { readYearlyReport } from './read'
import { expectedFile, readSheets } from './testkit'
import { runYtd, type RawInput } from './ytd'

async function raw(ds: string): Promise<RawInput[]> {
  const dir = join(TESTCASE_ROOT, 'data', ds, 'raw')
  const out: RawInput[] = []
  for (const f of readdirSync(dir).sort()) {
    const buf = readFileSync(join(dir, f))
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    out.push({ fileName: f, rows: readWorkbook(ab, f).sheets[0]?.rows ?? [], hash: await hashBytes(ab) })
  }
  return out
}
const oracle = (ds: string, year: string): YearData => readYearlyReport(readSheets(expectedFile(ds, `report_${year}.xlsx`)))

let ctx: RunContext
const files: Record<string, RawInput[]> = {}
const byMonth: Record<string, Map<string, RawInput[]>> = {}
beforeAll(async () => {
  const sql = await createNodeSql()
  for (const ds of ['A', 'B', 'C']) {
    ctx = { sources: DEFAULT_PIPELINE.sources ?? [], lookups: lookupRows(PAY_MAP[ds] ?? ''), sql }
    files[ds] = await raw(ds)
    const months = new Map<string, RawInput[]>()
    for (const f of files[ds] ?? []) {
      const r = await runFile(ctx, f)
      if (!r.ok) throw new Error(r.errors.join('; '))
      months.set(r.period, [...(months.get(r.period) ?? []), f])
    }
    byMonth[ds] = months
  }
}, 300_000)
const context = (ds: string): RunContext => ({ ...ctx, lookups: lookupRows(PAY_MAP[ds] ?? '') })

describe('one-run build (no previous report)', () => {
  it('A equals the oracle data sheets of report_2025', async () => {
    const r = await runYtd(context('A'), null, files['A'] ?? [])
    expect(r.ok).toBe(true)
    expect(r.years).toEqual([oracle('A', '2025')])
  }, 120_000)
  it.each(['B', 'C'])('%s gives one report per calendar year, each equal to the oracle', async (ds) => {
    const r = await runYtd(context(ds), null, files[ds] ?? [])
    const expected = ds === 'B' ? ['2024', '2025'] : ['2023', '2024', '2025']
    expect(r.years.map((y) => String(y.year))).toEqual(expected)
    expect(r.years).toEqual(expected.map((y) => oracle(ds, y)))
  }, 300_000)
})

describe('month by month', () => {
  it.each(['A', 'B'])('%s: chained monthly runs equal the one-run build', async (ds) => {
    const months = [...(byMonth[ds]?.entries() ?? [])].sort(([a], [b]) => (a < b ? -1 : 1))
    const reports = new Map<number, YearData>()
    for (const [period, fs] of months) {
      const year = Number(period.slice(0, 4))
      const r = await runYtd(context(ds), reports.get(year) ?? null, fs)
      expect(r.ok, `${period}: ${JSON.stringify(r.fileErrors)}`).toBe(true)
      for (const y of r.years) reports.set(y.year, y)
    }
    const one = await runYtd(context(ds), null, files[ds] ?? [])
    expect([...reports.values()].sort((a, b) => a.year - b.year)).toEqual(one.years)
  }, 300_000)
})

describe('a month already in the report is replaced, with a notice (R28)', () => {
  const marchA = () => byMonth['A']?.get('2025-03') ?? []
  const upTo = async (n: number): Promise<YearData> => {
    let prev: YearData | null = null
    for (const [p, fs] of [...(byMonth['A']?.entries() ?? [])].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, n)) {
      void p
      const r = await runYtd(context('A'), prev, fs)
      prev = r.years[0] ?? null
    }
    if (!prev) throw new Error('no report')
    return prev
  }
  it('the same files again: nothing changes, both sheets report "unchanged"', async () => {
    const prev = await upTo(3)
    const r = await runYtd(context('A'), prev, marchA())
    expect(r.years).toEqual([prev])
    expect(r.notices.filter((n) => n.period === '2025-03').map((n) => `${n.sheet}:${n.kind}`).sort()).toEqual(['hc:month_unchanged', 'pay:month_unchanged'])
  }, 120_000)
  it('a re-upload of only the HC file replaces the HC rows and keeps the pay rows; the notice names what was there', async () => {
    const prev = await upTo(3)
    const hcFile = marchA().find((f) => /NHANSU/.test(f.fileName))
    if (!hcFile) throw new Error('no HC file')
    // drop the first data row (the header is row 4, data starts at row 5) so the replacement is visible
    const changed = { ...hcFile, hash: `${hcFile.hash}-x`, rows: hcFile.rows.filter((_, i) => i !== 4) }
    const r = await runYtd(context('A'), prev, [changed])
    const pay = (y: YearData) => y.pay.filter((p) => p.period === '2025-03')
    expect(pay(r.years[0] as YearData)).toEqual(pay(prev))
    const note = r.notices.find((n) => n.sheet === 'hc' && n.period === '2025-03')
    expect(note?.kind).toBe('month_replaced')
    if (note?.kind === 'month_replaced') expect(note.rowsAfter).toBe(note.rowsBefore - 1)
    expect(r.notices.some((n) => n.sheet === 'pay' && n.period === '2025-03')).toBe(false)
  }, 120_000)
  it('a re-upload of only one payroll replaces the whole pay month and the notice lists the sources the old month had', async () => {
    const prev = await upTo(3)
    const kd = marchA().find((f) => /LUONG_KD_\d{6}\.xlsx/.test(f.fileName))
    if (!kd) throw new Error('no sales payroll file')
    const r = await runYtd(context('A'), prev, [kd])
    const note = r.notices.find((n) => n.sheet === 'pay' && n.period === '2025-03')
    expect(note?.kind).toBe('month_replaced')
    if (note?.kind !== 'month_replaced') return
    expect(note.sourcesBefore.length).toBeGreaterThan(note.sourcesAfter.length)
    expect(note.sourcesBefore).toContain('INSURANCE')
    expect(note.sourcesAfter).not.toContain('INSURANCE')
  }, 120_000)
  it('the months before and after are untouched', async () => {
    const prev = await upTo(4)
    const r = await runYtd(context('A'), prev, marchA())
    const other = (y: YearData) => ({ hc: y.hc.filter((x) => x.period !== '2025-03'), pay: y.pay.filter((x) => x.period !== '2025-03') })
    expect(other(r.years[0] as YearData)).toEqual(other(prev))
  }, 120_000)
})

describe('year boundaries (R26)', () => {
  it('a report of one year is refused with raw files of another year, and is returned unchanged', async () => {
    const prev = oracle('B', '2024')
    const jan = byMonth['B']?.get('2025-01') ?? []
    const r = await runYtd(context('B'), prev, jan)
    expect(r.ok).toBe(false)
    expect(r.refused).toEqual({ code: 'YEAR_MISMATCH', year: 2024, periods: ['2025-01'] })
    expect(r.years).toEqual([prev])
  }, 120_000)
  it('files of a file-level error are reported and do not stop the others', async () => {
    const bad: RawInput = { fileName: 'junk.xlsx', rows: [['x']], hash: 'h' }
    const r = await runYtd(context('A'), null, [bad, ...(byMonth['A']?.get('2025-01') ?? [])])
    expect(r.ok).toBe(false)
    expect(r.fileErrors.map((e) => e.fileName)).toEqual(['junk.xlsx'])
    expect(r.years[0]?.hc.length).toBeGreaterThan(0)
  }, 120_000)
})
