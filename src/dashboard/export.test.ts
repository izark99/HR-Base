// @vitest-environment node
// T4.7: the dashboard export. The app's workbook over every loaded year is compared with the oracle's
// dashboard_expected*.xlsx by testcase/compare_report.py (a separate process), like the yearly reports in write.test.ts.
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_DASHBOARD } from '../config/presets/dashboard'
import type { DashboardConfig, SemanticConfig } from '../config/types'
import { addReport, memoryStore } from '../library/core'
import { createNodeSql } from '../pipeline/duckdb-node'
import { TESTCASE_ROOT } from '../pipeline/testkit'
import { readYearlyReport } from '../report/read'
import { datasetSemantic, expectedFile, readSheets } from '../report/testkit'
import { writeReport } from '../report/write'
import { defaultTime } from './time'
import { DashboardSession } from './session'

const OUT = join(import.meta.dirname, '../../.cache/written')
const YEARS: Record<string, string[]> = { A: ['2025'], B: ['2024', '2025'], C: ['2023', '2024', '2025'] }
const GENERATED = '2026-12-10T08:00:00.000Z'
const compare = (actual: string, expected: string) => spawnSync('python3', [join(TESTCASE_ROOT, 'compare_report.py'), actual, expected], { encoding: 'utf8' })

async function exportFile(ds: string, semantic: SemanticConfig, name: string, dashboard: DashboardConfig = DEFAULT_DASHBOARD, screen?: { view: 'month'; compare: 'previous' }): Promise<{ file: string; bytes: Uint8Array }> {
  const store = memoryStore()
  for (const y of YEARS[ds] ?? []) await addReport(store, { fileName: y, hash: `h${y}`, data: readYearlyReport(readSheets(expectedFile(ds, `report_${y}.xlsx`))) }, { limit: 5 })
  const sess = new DashboardSession(async () => ({ ...(await createNodeSql()), interrupt: () => undefined, close: () => Promise.resolve() }), store)
  try {
    const months = (await sess.run(semantic, [], 'en')).months
    const t = defaultTime(months, dashboard.time_defaults)
    if (!t) throw new Error('no months')
    const model = await sess.exportModel(semantic, dashboard, { lang: 'en', time: { asOf: t.asOf, view: screen?.view ?? t.view, compare: screen?.compare ?? t.compare }, generatedAt: GENERATED, configVersion: 3 })
    const bytes = await writeReport(model)
    mkdirSync(OUT, { recursive: true })
    const file = join(OUT, name)
    writeFileSync(file, bytes)
    return { file, bytes }
  } finally {
    await sess.close()
  }
}

describe.each(['A', 'B', 'C'])('dataset %s: dashboard export', (ds) => {
  let file = ''
  let bytes: Uint8Array
  beforeAll(async () => {
    ;({ file, bytes } = await exportFile(ds, datasetSemantic(ds), `${ds}_dashboard.xlsx`))
  }, 300_000)

  it('equals dashboard_expected.xlsx (REPORT OK)', () => {
    const r = compare(file, expectedFile(ds, 'dashboard_expected.xlsx'))
    process.stdout.write(`${ds}: ${r.stdout}`)
    expect(r.stdout + r.stderr).toContain('REPORT OK')
    expect(r.status).toBe(0)
  })

  it('has the seven report sheets then Time comparison, a three-line README and no data sheets', async () => {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['README', 'Overview', 'Headcount', 'Movement', 'Compensation', 'Benchmark', 'Data quality', 'Time comparison'])
    const readme = wb.getWorksheet('README')
    expect([1, 2, 3, 4].map((r) => readme?.getCell(r, 1).value ?? null)).toEqual(['HR-Base dashboard export', 'Confidential', `Generated at: ${GENERATED}`, null])
  })
})

describe('dataset A with the turnover denominator changed (acceptance step 9)', () => {
  it('equals dashboard_expected_alt_turnover.xlsx (REPORT OK)', async () => {
    const base = datasetSemantic('A')
    const alt: SemanticConfig = { ...base, metrics: (base.metrics ?? []).map((m) => (m.id === 'turnover_denominator' ? { ...m, expression: '{{headcount}}' } : m)) }
    const { file } = await exportFile('A', alt, 'A_dashboard_alt_turnover.xlsx')
    const r = compare(file, expectedFile('A', 'dashboard_expected_alt_turnover.xlsx'))
    process.stdout.write(`A alt: ${r.stdout}`)
    expect(r.stdout + r.stderr).toContain('REPORT OK')
    expect(r.status).toBe(0)
  }, 300_000)
})

describe('the Time comparison sheet does not follow the on-screen window', () => {
  it('with View = Month and Compare = Previous period on screen, tbl_ytd_compare and tbl_ytd_trend are still YTD vs the same period last year (REPORT OK)', async () => {
    const { file } = await exportFile('C', datasetSemantic('C'), 'C_dashboard_month_previous.xlsx', DEFAULT_DASHBOARD, { view: 'month', compare: 'previous' })
    const r = compare(file, expectedFile('C', 'dashboard_expected.xlsx'))
    process.stdout.write(`C (month, previous on screen): ${r.stdout}`)
    expect(r.stdout + r.stderr).toContain('REPORT OK')
  }, 300_000)
})

describe('export without data', () => {
  it('refuses with a clear message when no report is loaded or the config has no export sheets', async () => {
    const sess = new DashboardSession(async () => ({ ...(await createNodeSql()), interrupt: () => undefined, close: () => Promise.resolve() }), memoryStore())
    const time = { asOf: '2025-09', view: 'ytd' as const, compare: 'sply' as const }
    await expect(sess.exportModel(datasetSemantic('A'), DEFAULT_DASHBOARD, { lang: 'en', time, generatedAt: GENERATED, configVersion: null })).rejects.toThrow(/No yearly report/)
    await expect(sess.exportModel(datasetSemantic('A'), {}, { lang: 'en', time, generatedAt: GENERATED, configVersion: null })).rejects.toThrow(/no export sheets/)
  })
})
