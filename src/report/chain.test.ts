// @vitest-environment node
// T3.6: a year built month by month (every month's report goes through bytes and back, as the screen does) equals the
// same files loaded in one run. B and C cross year ends, so each year is its own report with its own chain.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { DEFAULT_REPORT } from '../config/presets/report'
import { createNodeSql } from '../pipeline/duckdb-node'
import { PAY_MAP, TESTCASE_ROOT, csvRows, lookupRows } from '../pipeline/testkit'
import { readWorkbook } from '../workers/data-core'
import { buildReportModel } from './build'
import { monthlyRun, type RawBlob } from './monthly-core'
import { runMonthlyUpdate, type MonthlyContext, type MonthlyDeps } from './monthly-run'
import { datasetSemantic } from './testkit'
import { writeReport } from './write'

const NAMED = /_(\d{4})(\d{2})(?:_v2)?\.(?:xlsx|csv)$/

function rawFiles(ds: string): { name: string; period: string; blob: RawBlob }[] {
  const dir = join(TESTCASE_ROOT, 'data', ds, 'raw')
  const names = readdirSync(dir).sort()
  const periods = [...new Set(names.flatMap((n) => { const m = NAMED.exec(n); return m ? [`${m[1]}-${m[2]}`] : [] }))].sort()
  // A file without a period in its name belongs to the month its source lacks (the office payroll of that month)
  const have = new Set(names.flatMap((n) => { const m = /^LUONG_VP_(\d{4})(\d{2})\./.exec(n); return m ? [`${m[1]}-${m[2]}`] : [] }))
  const missing = periods.filter((p) => !have.has(p))
  return names.map((name) => {
    const m = NAMED.exec(name)
    let period = m ? `${m[1]}-${m[2]}` : ''
    if (!m) {
      const only = missing[0]
      if (missing.length !== 1 || only === undefined) throw new Error(`cannot place ${name}: months without an office payroll file: ${missing.join(',')}`)
      period = only
    }
    const buf = readFileSync(join(dir, name))
    return { name, period, blob: { name, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer } }
  })
}
const toBlob = (name: string, b: Uint8Array): RawBlob => ({ name, data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer })
const sheetsOf = (b: Uint8Array) => readWorkbook(toBlob('r.xlsx', b).data, 'r.xlsx').sheets

let deps: MonthlyDeps
const ctxOf = (ds: string): MonthlyContext => ({
  pipeline: DEFAULT_PIPELINE,
  lookups: { ...lookupRows(PAY_MAP[ds] ?? ''), job_map: csvRows('job_map.csv') },
  semantic: datasetSemantic(ds),
  report: DEFAULT_REPORT,
  lang: 'en',
  configVersion: 1,
  now: () => new Date('2026-12-09T08:00:00Z'),
})
beforeAll(async () => {
  const sql = await createNodeSql()
  deps = { monthlyRun: (req, onFile) => monthlyRun(sql, req, onFile), reportModel: async (req) => buildReportModel(await createNodeSql(), req.semantic, req.report, req.year, req), write: writeReport }
}, 120_000)

const YEARS: Record<string, number[]> = { A: [2025], B: [2024, 2025], C: [2023, 2024, 2025] }

describe.each(Object.keys(YEARS))('dataset %s: month by month equals one run', (ds) => {
  let chained: Map<number, Uint8Array>
  let oneRun: Map<number, Uint8Array>
  let months: string[]
  beforeAll(async () => {
    const files = rawFiles(ds)
    months = [...new Set(files.map((f) => f.period))].sort()
    const ctx = ctxOf(ds)
    const one = await runMonthlyUpdate(deps, ctx, { previous: null, files: files.map((f) => f.blob) })
    expect(one.ok).toBe(true)
    oneRun = new Map(one.reports.map((r) => [r.year, r.bytes]))
    chained = new Map()
    for (const p of months) {
      const year = Number(p.slice(0, 4))
      const prev = chained.get(year)
      const out = await runMonthlyUpdate(deps, ctx, { previous: prev ? toBlob(`report_${year}.xlsx`, prev) : null, files: files.filter((f) => f.period === p).map((f) => f.blob) })
      expect(out.ok, `${ds} ${p}`).toBe(true)
      expect(out.notices.filter((n) => n.kind === 'month_replaced').map((n) => `${n.kind}`), `${ds} ${p} replaced nothing but the _v2 of the same month`).toEqual([])
      expect(out.reports.map((r) => r.year)).toEqual([year])
      chained.set(year, out.reports[0]?.bytes ?? new Uint8Array())
    }
  }, 900_000)

  // The gate sets G3_OUT so that the independent Python comparer can read the files this test builds
  it.skipIf(!process.env['G3_OUT'])('writes the chained and the one-run reports for the independent comparer', () => {
    for (const [kind, reports] of [['chain', chained], ['one', oneRun]] as const) {
      const dir = join(process.env['G3_OUT'] ?? '', kind, ds)
      mkdirSync(dir, { recursive: true })
      for (const [year, bytes] of reports) writeFileSync(join(dir, `report_${year}.xlsx`), bytes)
    }
  })
  it(`builds one report per calendar year: ${YEARS[ds]?.join(', ')}`, () => {
    expect([...oneRun.keys()].sort()).toEqual(YEARS[ds])
    expect([...chained.keys()].sort()).toEqual(YEARS[ds])
  })
  it('every month of the data is in the report of its year', () => {
    for (const [year, bytes] of chained) {
      const meta = sheetsOf(bytes).find((s) => s.name === 'Meta')
      expect(JSON.stringify(meta?.rows)).toContain(months.filter((m) => m.startsWith(`${year}`)).at(-1))
    }
  })
  it('every sheet of every year is cell for cell the same in both directions', () => {
    for (const year of YEARS[ds] ?? []) {
      const a = sheetsOf(chained.get(year) ?? new Uint8Array())
      const b = sheetsOf(oneRun.get(year) ?? new Uint8Array())
      expect(a.map((s) => s.name)).toEqual(b.map((s) => s.name))
      for (const sa of a) {
        const sb = b.find((s) => s.name === sa.name)
        expect(sb, `${ds} ${year} ${sa.name}`).toBeDefined()
        expect(sa.rows.length, `${ds} ${year} ${sa.name} has rows`).toBeGreaterThan(0)
        expect(sa.rows, `${ds} ${year} chained == one run: ${sa.name}`).toEqual(sb?.rows)
        expect(sb?.rows, `${ds} ${year} one run == chained: ${sa.name}`).toEqual(sa.rows)
      }
    }
  })
  it('a negative control: dropping one month from the chain is caught', async () => {
    const year = YEARS[ds]?.[0] ?? 0
    const full = sheetsOf(chained.get(year) ?? new Uint8Array())
    const files = rawFiles(ds).filter((f) => f.period.startsWith(`${year}`))
    const skipped = files[files.length - 1]?.period
    const part = await runMonthlyUpdate(deps, ctxOf(ds), { previous: null, files: files.filter((f) => f.period !== skipped).map((f) => f.blob) })
    const short = sheetsOf(part.reports[0]?.bytes ?? new Uint8Array())
    expect(short.find((s) => s.name === 'Data_HC')?.rows).not.toEqual(full.find((s) => s.name === 'Data_HC')?.rows)
  }, 300_000)
})
