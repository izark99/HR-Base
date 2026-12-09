// @vitest-environment node
// T3.1: the year-data contract carries everything the semantic layer needs. It is proved against the oracle's own
// report files, independent of any writer of ours: reading them back must give the oracle's summary tables (per year)
// and the dashboard exports (all years together). A field the data sheets cannot carry would show up here.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createNodeSql } from '../pipeline/duckdb-node'
import { PAY_MAP, loadDataset, TESTCASE_ROOT } from '../pipeline/testkit'
import { buildTables, compareTables, type Cell } from '../semantic/oracle-tables'
import { readYearlyReport } from './read'
import { expectedFile, prepareSemantic, readSheets } from './testkit'
import { buildYearData, toBaseTables } from './year-data'

const ROOT = join(import.meta.dirname, '../..')
const CACHE = join(ROOT, '.cache/oracle')
const YEARS: Record<string, string[]> = { A: ['2025'], B: ['2024', '2025'], C: ['2023', '2024', '2025'] }
type Dump = Record<string, { headers: Cell[]; rows: Cell[][] }>
const dump = (ds: string, stem: string): Dump => JSON.parse(readFileSync(join(CACHE, `${ds}__${stem}.json`), 'utf8')) as Dump

beforeAll(() => {
  const files = Object.entries(YEARS).flatMap(([ds, ys]) => [...ys.map((y) => expectedFile(ds, `report_${y}.xlsx`)), expectedFile(ds, 'dashboard_expected.xlsx')])
  files.push(expectedFile('A', 'dashboard_expected_alt_turnover.xlsx'))
  const r = spawnSync('python3', [join(ROOT, 'scripts/dump-oracle-tables.py'), CACHE, ...files], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`oracle table dump failed (run npm run fixtures first): ${r.stderr}`)
})

/** Tables that a yearly report holds and that the metrics can build (the data sheets and Meta are the input itself). */
const YEAR_TABLES = [
  'tbl_overview', 'tbl_headcount_monthly', 'tbl_headcount_sector', 'tbl_headcount_age', 'tbl_headcount_service', 'tbl_movement_monthly',
  'tbl_comp_monthly', 'tbl_comp_sector', 'tbl_benchmark', 'tbl_data_quality',
]
const DASHBOARD_TABLES = [...YEAR_TABLES, 'tbl_ytd_compare', 'tbl_ytd_trend']

const years = (ds: string) => (YEARS[ds] ?? []).map((y) => readYearlyReport(readSheets(expectedFile(ds, `report_${y}.xlsx`))))

describe.each(Object.keys(YEARS))('dataset %s', (ds) => {
  it('the pipeline output converted to year data equals the data sheets of the oracle reports', async () => {
    const sql = await createNodeSql()
    const store = await loadDataset(sql, ds, PAY_MAP[ds] ?? '')
    const mine = buildYearData({ hc: store.rows('hc'), pay_items: store.rows('pay_items'), grade: store.rows('grade') })
    const theirs = years(ds)
    expect(mine.map((y) => y.year)).toEqual(theirs.map((y) => y.year))
    for (const [i, y] of mine.entries()) {
      const o = theirs[i]
      expect(y.hc.length, `${y.year} HC rows`).toBe(o?.hc.length)
      expect(y.hc, `${y.year} HC rows`).toEqual(o?.hc)
      expect(y.pay, `${y.year} pay rows`).toEqual(o?.pay)
    }
  }, 300_000)

  describe.each(YEARS[ds] ?? [])('report_%s read back: summary tables equal the oracle report itself', (year) => {
    let built: Awaited<ReturnType<typeof buildTables>>
    beforeAll(async () => {
      const y = readYearlyReport(readSheets(expectedFile(ds, `report_${year}.xlsx`)))
      const { sql, semantic, tables } = await prepareSemantic(ds, toBaseTables([y]))
      built = await buildTables(sql, semantic, { tables })
    }, 300_000)
    it.each(YEAR_TABLES)('%s', (name) => {
      const expected = dump(ds, `report_${year}`)[name]
      expect(expected, `${name} missing in the oracle report`).toBeDefined()
      expect(compareTables(name, built[name], expected ?? { headers: [], rows: [] })).toEqual([])
    })
  })

  describe('all years loaded together equal the dashboard export', () => {
    let built: Awaited<ReturnType<typeof buildTables>>
    beforeAll(async () => {
      const { sql, semantic, tables } = await prepareSemantic(ds, toBaseTables(years(ds)))
      built = await buildTables(sql, semantic, { tables })
    }, 300_000)
    it.each(DASHBOARD_TABLES)('%s', (name) => {
      const expected = dump(ds, 'dashboard_expected')[name]
      expect(expected, `${name} missing in the oracle export`).toBeDefined()
      expect(compareTables(name, built[name], expected ?? { headers: [], rows: [] })).toEqual([])
    })
  })
})

describe('dataset A with the alternative turnover denominator, read back from the report', () => {
  it.each(['tbl_overview', 'tbl_movement_monthly', 'tbl_ytd_compare', 'tbl_ytd_trend'])('%s', async (name) => {
    const { sql, semantic, tables } = await prepareSemantic('A', toBaseTables(years('A')))
    const alt = { ...semantic, metrics: (semantic.metrics ?? []).map((m) => (m.id === 'turnover_denominator' ? { ...m, expression: '{{headcount}}' } : m)) }
    const built = await buildTables(sql, alt, { tables })
    const expected = dump('A', 'dashboard_expected_alt_turnover')[name]
    expect(compareTables(name, built[name], expected ?? { headers: [], rows: [] })).toEqual([])
  }, 300_000)
})

describe('the year-data contract is not vacuous', () => {
  it('every oracle table has rows', () => {
    for (const name of YEAR_TABLES) expect(dump('A', 'report_2025')[name]?.rows.length, name).toBeGreaterThan(0)
  })
  it('dropping the grade of every HC row is noticed (benchmark matches by grade)', async () => {
    const base = toBaseTables(years('A'))
    const noGrade = { ...base, grade: [{ period: '0000-00', employee_id: 'none', grade: 'none' }] }
    const { sql, semantic, tables } = await prepareSemantic('A', noGrade)
    const built = await buildTables(sql, semantic, { tables })
    const expected = dump('A', 'report_2025')['tbl_benchmark']
    expect(compareTables('tbl_benchmark', built['tbl_benchmark'], expected ?? { headers: [], rows: [] }).length).toBeGreaterThan(0)
  }, 300_000)
})

describe('TESTCASE_ROOT is the read-only fixture folder', () => {
  it('points at testcase/', () => expect(TESTCASE_ROOT.endsWith('testcase')).toBe(true))
})
