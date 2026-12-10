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

// Follow-up to the T3.1-T3.4 review: groups tables, empty and duplicate headers, Excel table names
describe('groups tables and headers (review of PR 5)', () => {
  const L = (vi: string, en = vi) => ({ vi, en })
  const one = (b: ReportBlock): ReportConfig => ({ sheets: [{ id: 's', title: L('S'), blocks: [b] }] })
  const col = (metric: string, value: 'month' | 'last' | 'window', label = 'V') => ({ label: L(label), metric, value })
  const groupsBlock = (columns: ReturnType<typeof col>[], extra: Partial<ReportBlock> = {}): ReportBlock => ({
    id: 'g', type: 'summary_table', table: 'tbl_g', layout: 'groups', dimensions: [{ id: 'sector', label: L('Sector') }], columns, ...extra,
  })
  let sql: Awaited<ReturnType<typeof createNodeSql>>
  let names: string[]
  const semantic = datasetSemantic('B')
  beforeAll(async () => {
    // B 2025: six months, so a window over several months differs from the last month
    sql = await createNodeSql()
    names = await loadYear(sql, semantic, readYearlyReport(readSheets(expectedFile('B', 'report_2025.xlsx'))))
  }, 300_000)
  const table = async (b: ReportBlock) => {
    const sheets = await renderReport(sql, semantic, one(b), { lang: 'en', tables: names })
    const t = sheets[0]?.blocks[0]
    if (t?.kind !== 'table') throw new Error('no table')
    return t
  }

  it('a groups table with "last" columns does not depend on another block using its metric', async () => {
    const alone = await table(groupsBlock([col('headcount', 'last')], { period_metric: 'headcount' }))
    const full = await renderReport(sql, semantic, DEFAULT_REPORT, { lang: 'en', tables: names })
    const sector = full.flatMap((s) => s.blocks).find((b) => b.kind === 'table' && b.name === 'tbl_headcount_sector')
    expect(sector?.kind === 'table' ? sector.rows.length : 0).toBeGreaterThan(1)
    // the default table skips empty groups, this one does not: every default row is in it
    for (const r of sector?.kind === 'table' ? sector.rows : []) expect(alone.rows).toContainEqual(r)
  })
  it('a groups table whose period metric is not a column still uses the last month of that metric', async () => {
    const t = await table(groupsBlock([col('hires', 'last')], { period_metric: 'headcount' }))
    expect(t.rows.length).toBeGreaterThan(0)
  })
  it('a "window" column on a monthly metric gives one row per group, summed over the months', async () => {
    const t = await table(groupsBlock([col('hires', 'window')]))
    const keys = t.rows.map((r) => String(r[0]))
    expect(new Set(keys).size).toBe(keys.length)
    const total = await renderReport(sql, semantic, one({ id: 'i', type: 'summary_table', table: 'tbl_i', layout: 'items', first_label: L('A'), value_label: L('B'), items: [{ label: L('Hires'), metric: 'hires', value: 'window' }] }), { lang: 'en', tables: names })
    const whole = total[0]?.blocks[0]
    const expected = whole?.kind === 'table' ? Number(whole.rows[0]?.[1]) : NaN
    expect(expected).toBeGreaterThan(0)
    expect(t.rows.reduce((s, r) => s + Number(r[1] ?? 0), 0)).toBe(expected)
  })

  const monthly = (columns: ReturnType<typeof col>[], extra: Partial<ReportBlock> = {}): ReportBlock => ({ id: 'm', type: 'summary_table', table: 'tbl_m', layout: 'monthly', period_metric: 'headcount', first_label: L('Period'), columns, ...extra })
  it('every header of a table must be filled in the report language', () => {
    const noFirst: ReportBlock = monthly([col('headcount', 'month')])
    delete noFirst.first_label
    expect(reportProblems(one(noFirst), 'en').join()).toMatch(/Block m.*header/)
    expect(reportProblems(one(monthly([col('headcount', 'month', '')])), 'en').join()).toMatch(/Block m.*header/)
    expect(reportProblems(one({ ...noFirst, layout: 'items', items: [{ label: L('x'), metric: 'headcount' }], first_label: L('A') }), 'en').join()).toMatch(/Block m.*header/)
    expect(reportProblems(one(groupsBlock([col('headcount', 'last')], { dimensions: [{ id: 'sector', label: L('') }] })), 'en').join()).toMatch(/Block g.*header/)
    // a label filled in one language only falls back to the other one (resolveLabel), so it is not a problem
    const oneLang = monthly([{ label: { vi: 'Cột', en: '' }, metric: 'headcount', value: 'month' }])
    expect(reportProblems(one(oneLang), 'en')).toEqual([])
    expect(reportProblems(one(monthly([{ label: { vi: '', en: '' }, metric: 'headcount', value: 'month' }])), 'vi').join()).toMatch(/header/)
  })
  it('headers of one table must differ, ignoring case', () => {
    expect(reportProblems(one(monthly([col('headcount', 'month', 'Same'), col('hires', 'month', 'same')])), 'en').join()).toMatch(/Block m.*twice/)
    expect(reportProblems(one(monthly([col('headcount', 'month', 'Period')])), 'en').join()).toMatch(/Block m.*twice/)
    expect(reportProblems(one(monthly([col('headcount', 'month', 'A'), col('hires', 'month', 'B')])), 'en')).toEqual([])
  })
  it('a run with an empty header stops with the report config error, not an ExcelJS error', async () => {
    await expect(renderReport(sql, semantic, one(monthly([col('headcount', 'month', '')])), { lang: 'en', tables: names })).rejects.toBeInstanceOf(ReportConfigError)
  })
  it('a table name that Excel reads as a cell or R1C1 reference is refused', () => {
    for (const bad of ['R', 'C', 'r', 'A1', 'XFD1048576', 'R1C1', 'RC', 'R12']) {
      expect(reportProblems(one(monthly([col('headcount', 'month')], { table: bad })), 'en').join(), bad).toMatch(/table name/)
    }
    for (const good of ['tbl_a1', 'Rate', 'Cols1', 'headcount_2025']) expect(reportProblems(one(monthly([col('headcount', 'month')], { table: good })), 'en'), good).toEqual([])
  })
})

describe('time tables (dashboard export)', () => {
  const base: ReportBlock = { id: 'c', type: 'summary_table', table: 'tbl_c', layout: 'compare', first_label: { vi: 'M', en: 'M' } }
  const L = (s: string) => ({ vi: s, en: s })
  const sheet = (b: ReportBlock): ReportConfig => ({ sheets: [{ id: 's', title: L('S'), blocks: [b] }] })

  it('a compare table needs items and four labels, a trend table needs columns, two labels and the window words', () => {
    expect(reportProblems(sheet(base), 'en').join('\n')).toMatch(/needs items/)
    expect(reportProblems(sheet({ ...base, items: [{ label: L('x'), metric: 'headcount' }], labels: [L('a')] }), 'en').join('\n')).toMatch(/four labels/)
    const trend: ReportBlock = { id: 't', type: 'summary_table', table: 'tbl_t', layout: 'trend', first_label: L('Y') }
    expect(reportProblems(sheet(trend), 'en').join('\n')).toMatch(/needs columns/)
    expect(reportProblems(sheet({ ...trend, columns: [{ label: L('H'), metric: 'headcount' }] }), 'en').join('\n')).toMatch(/window_labels/)
  })

  it('without the time controls (a yearly report) a compare table is refused with the block id', async () => {
    const block: ReportBlock = { ...base, labels: [L('a'), L('b'), L('c'), L('d')], items: [{ label: L('x'), metric: 'headcount' }] }
    const sql = await createNodeSql()
    await expect(renderReport(sql, datasetSemantic('A'), sheet(block), { lang: 'en', tables: [] })).rejects.toThrow(/Block c: .*time controls/)
  })
})
