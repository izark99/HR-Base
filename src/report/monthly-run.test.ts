// @vitest-environment node
// T3.5: the monthly update as the screen runs it, with the real cores in place of the workers.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { DEFAULT_REPORT } from '../config/presets/report'
import { DEFAULT_SEMANTIC } from '../config/presets/semantic'
import { createNodeSql } from '../pipeline/duckdb-node'
import { PAY_MAP, TESTCASE_ROOT, lookupRows, csvRows } from '../pipeline/testkit'
import { readWorkbook } from '../workers/data-core'
import { buildReportModel } from './build'
import type { RawBlob } from './monthly-core'
import { inspectReport, monthlyRun } from './monthly-core'
import { runMonthlyUpdate, withLookups, type MonthlyContext, type MonthlyDeps, type Stage } from './monthly-run'
import { datasetSemantic } from './testkit'
import { writeReport } from './write'
import { readYearlyReport } from './read'
import { monthsOf } from './year-data'

const blobs = (ds: string, match: (name: string) => boolean): RawBlob[] => {
  const dir = join(TESTCASE_ROOT, 'data', ds, 'raw')
  return readdirSync(dir).sort().filter(match).map((name) => {
    const buf = readFileSync(join(dir, name))
    return { name, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer }
  })
}
const month = (ds: string, ym: string) => blobs(ds, (n) => n.includes(ym) || (ym === '202507' && /thang7/.test(n)))
const toBlob = (name: string, bytes: Uint8Array): RawBlob => ({ name, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer })

let deps: MonthlyDeps
let ctx: MonthlyContext
beforeAll(async () => {
  const sql = await createNodeSql()
  deps = {
    monthlyRun: (req, onFile) => monthlyRun(sql, req, onFile),
    reportModel: async (req) => buildReportModel(await createNodeSql(), req.semantic, req.report, req.year, req),
    write: writeReport,
  }
  const sem = datasetSemantic('A')
  const lookups = { ...lookupRows(PAY_MAP['A'] ?? ''), job_map: csvRows('job_map.csv') }
  ctx = { pipeline: DEFAULT_PIPELINE, lookups, semantic: sem, report: DEFAULT_REPORT, lang: 'en', configVersion: 3, now: () => new Date('2026-12-09T08:00:00Z') }
}, 120_000)

describe('inspect the previous report', () => {
  it('a valid report gives its year and months', async () => {
    const out = await runMonthlyUpdate(deps, ctx, { previous: null, files: month('A', '202501') })
    const bytes = out.reports[0]?.bytes
    expect(bytes).toBeDefined()
    expect(inspectReport(toBlob('r.xlsx', bytes ?? new Uint8Array()))).toEqual({ ok: true, year: 2025, months: ['2025-01'] })
  }, 120_000)
  it('a raw HR file is refused with its code, not accepted as a report', () => {
    const raw = month('A', '202501')[0]
    const r = raw ? inspectReport(raw) : null
    expect(r).toMatchObject({ ok: false, code: 'NOT_A_REPORT' })
  })
  it('a file that is not a spreadsheet is reported as unreadable', () => {
    expect(inspectReport({ name: 'x.xlsx', data: new TextEncoder().encode('hello').buffer as ArrayBuffer })).toMatchObject({ ok: false, code: 'UNREADABLE' })
  })
})

describe('January, then February from the January report', () => {
  let jan: Awaited<ReturnType<typeof runMonthlyUpdate>>
  let feb: Awaited<ReturnType<typeof runMonthlyUpdate>>
  const stages: Stage[] = []
  const seen: string[] = []
  beforeAll(async () => {
    jan = await runMonthlyUpdate(deps, ctx, { previous: null, files: month('A', '202501') }, { onStage: (s) => stages.push(s), onFile: (e) => seen.push(`${e.state}:${e.fileName}`) })
    const bytes = jan.reports[0]?.bytes
    if (!bytes) throw new Error('no January report')
    feb = await runMonthlyUpdate(deps, ctx, { previous: toBlob('report_2025.xlsx', bytes), files: month('A', '202502') })
  }, 180_000)
  it('January writes report_2025.xlsx with one month, in stage order', () => {
    expect(jan.ok).toBe(true)
    expect(jan.reports.map((r) => [r.fileName, r.months])).toEqual([['report_2025.xlsx', ['2025-01']]])
    expect([...new Set(stages)]).toEqual(['reading', 'building', 'writing'])
    expect(seen.filter((s) => s.startsWith('done:'))).toHaveLength(month('A', '202501').length)
  })
  it('February adds a month to the January report', () => {
    expect(feb.ok).toBe(true)
    expect(feb.reports[0]?.months).toEqual(['2025-01', '2025-02'])
    expect(feb.notices.filter((n) => n.kind === 'month_added').map((n) => `${n.sheet}:${n.period}`).sort()).toEqual(['hc:2025-02', 'pay:2025-02'])
    expect(feb.loads.every((l) => l.kind === 'added')).toBe(true)
  })
  it('the written report reads back to the same data', () => {
    const bytes = feb.reports[0]?.bytes ?? new Uint8Array()
    const data = readYearlyReport(readWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, 'r.xlsx').sheets)
    expect(monthsOf(data)).toEqual(['2025-01', '2025-02'])
    expect(feb.years[0]).toEqual(data)
  })
})

describe('nothing half-built is offered', () => {
  it('a file that fails gives no report and names the file', async () => {
    const bad: RawBlob = { name: 'junk.xlsx', data: new TextEncoder().encode('not a zip').buffer as ArrayBuffer }
    const out = await runMonthlyUpdate(deps, ctx, { previous: null, files: [bad, ...month('A', '202501')] })
    expect(out.ok).toBe(false)
    expect(out.reports).toEqual([])
    expect(out.fileErrors.map((f) => f.fileName)).toEqual(['junk.xlsx'])
  }, 120_000)
  it('a report of another year than the raw files is refused', async () => {
    const jan = await runMonthlyUpdate(deps, ctx, { previous: null, files: month('A', '202501') })
    const bytes = jan.reports[0]?.bytes ?? new Uint8Array()
    const out = await runMonthlyUpdate(deps, { ...ctx, semantic: datasetSemantic('B') }, { previous: toBlob('report_2025.xlsx', bytes), files: blobs('B', (n) => n.includes('202407')) })
    expect(out.refused).toMatchObject({ code: 'YEAR_MISMATCH', year: 2025, periods: ['2024-07'] })
    expect(out.reports).toEqual([])
  }, 120_000)
  it('a previous file that is not a report gives no report', async () => {
    const out = await runMonthlyUpdate(deps, ctx, { previous: month('A', '202501')[0] ?? null, files: month('A', '202502') })
    expect(out.previousProblem?.code).toBe('NOT_A_REPORT')
    expect(out.reports).toEqual([])
  }, 120_000)
})

describe('withLookups', () => {
  it('fills the semantic lookup tables from the imported lookups and keeps the others', () => {
    const sem = withLookups(DEFAULT_SEMANTIC, { pay_item_map: [{ source_item: 'x' }] })
    expect(sem.lookups?.find((l) => l.id === 'pay_item_map')?.rows).toEqual([{ source_item: 'x' }])
    expect(sem.lookups?.find((l) => l.id === 'job_map')?.columns).toBeDefined()
  })
})
