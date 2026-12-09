// @vitest-environment node
// T3.3: the default report config renders the oracle's summary tables for every yearly report of A, B and C, and the
// same tables as the G2 builder.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_REPORT } from '../config/presets/report'
import type { ReportBlock, ReportConfig } from '../config/types'
import { validateConfigBundle } from '../config/validate'
import { createNodeSql } from '../pipeline/duckdb-node'
import { compareTables, type Cell as OCell } from '../semantic/oracle-tables'
import { loadYear } from './build'
import { readYearlyReport } from './read'
import { renderReport, reportProblems, ReportConfigError, type RenderedTable } from './tables'
import { datasetSemantic, expectedFile, readSheets } from './testkit'

const ROOT = join(import.meta.dirname, '../..')
const CACHE = join(ROOT, '.cache/oracle')
const YEARS: Record<string, string[]> = { A: ['2025'], B: ['2024', '2025'], C: ['2023', '2024', '2025'] }
type Dump = Record<string, { headers: OCell[]; rows: OCell[][] }>
const dump = (ds: string, year: string): Dump => JSON.parse(readFileSync(join(CACHE, `${ds}__report_${year}.json`), 'utf8')) as Dump

beforeAll(() => {
  const files = Object.entries(YEARS).flatMap(([ds, ys]) => ys.map((y) => expectedFile(ds, `report_${y}.xlsx`)))
  const r = spawnSync('python3', [join(ROOT, 'scripts/dump-oracle-tables.py'), CACHE, ...files], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`oracle table dump failed: ${r.stderr}`)
})

describe('the default report config', () => {
  it('is valid: schema and cross references against the default semantic preset', () => {
    const semantic = datasetSemantic('A')
    expect(validateConfigBundle({ schema_version: 1, semantic, report: DEFAULT_REPORT })).toEqual([])
  })
  it('has no fixture values and no problems in either language', () => {
    expect(JSON.stringify(DEFAULT_REPORT)).not.toMatch(/NV\d{4}|NHANSU|LUONG_|JOB\./)
    expect(reportProblems(DEFAULT_REPORT, 'en')).toEqual([])
    expect(reportProblems(DEFAULT_REPORT, 'vi')).toEqual([])
  })
  it('lists the sheets in the order of the report comparison', () => {
    expect((DEFAULT_REPORT.sheets ?? []).map((s) => s.title.en)).toEqual(['Overview', 'Headcount', 'Movement', 'Compensation', 'Benchmark', 'Data quality'])
  })
})

describe.each(Object.entries(YEARS))('dataset %s', (ds, years) => {
  describe.each(years)('report_%s: rendered tables equal the oracle report', (year) => {
    let tables: Map<string, RenderedTable>
    beforeAll(async () => {
      const y = readYearlyReport(readSheets(expectedFile(ds, `report_${year}.xlsx`)))
      const sql = await createNodeSql()
      const semantic = datasetSemantic(ds)
      const names = await loadYear(sql, semantic, y)
      const sheets = await renderReport(sql, semantic, DEFAULT_REPORT, { lang: 'en', tables: names })
      tables = new Map(sheets.flatMap((s) => s.blocks).flatMap((b) => (b.kind === 'table' ? [[b.name, b] as const] : [])))
    }, 300_000)
    const NAMES = ['tbl_overview', 'tbl_headcount_monthly', 'tbl_headcount_sector', 'tbl_headcount_age', 'tbl_headcount_service', 'tbl_movement_monthly', 'tbl_comp_monthly', 'tbl_comp_sector', 'tbl_benchmark', 'tbl_data_quality']
    it.each(NAMES)('%s', (name) => {
      const expected = dump(ds, year)[name]
      expect(expected, `${name} missing in the oracle report`).toBeDefined()
      const got = tables.get(name)
      expect(compareTables(name, got ? { headers: got.headers, rows: got.rows } : undefined, expected ?? { headers: [], rows: [] })).toEqual([])
    })
  })
})

describe('report config problems', () => {
  const base = (blocks: ReportBlock[], title = 'Sheet'): ReportConfig => ({ sheets: [{ id: 's', title: { vi: title, en: title }, blocks }] })
  it('refuses a sheet name Excel would reject, a reserved name and a duplicate table name', () => {
    expect(reportProblems(base([], 'a/b'), 'en').join()).toMatch(/sheet name/)
    expect(reportProblems(base([], 'Data_HC'), 'en').join()).toMatch(/reserved/)
    const t = { id: 'x', type: 'summary_table' as const, table: 'tbl_a', layout: 'items' as const, items: [{ label: { vi: 'a', en: 'a' }, metric: 'headcount' }] }
    expect(reportProblems(base([t, { ...t, id: 'y' }]), 'en').join()).toMatch(/used twice/)
    expect(reportProblems(base([{ ...t, table: 'tbl_meta' }]), 'en').join()).toMatch(/reserved/)
  })
  it('refuses a summary table without its layout parts', async () => {
    expect(reportProblems(base([{ id: 'x', type: 'summary_table', table: 'tbl_a', layout: 'monthly' }]), 'en').join()).toMatch(/period_metric/)
    await expect(renderReport(null as never, {}, base([{ id: 'x', type: 'summary_table', table: 'tbl_a' }]), { lang: 'en', tables: [] })).rejects.toBeInstanceOf(ReportConfigError)
  })
})
