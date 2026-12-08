// @vitest-environment node
// Gate G2 core: preset metrics and time windows equal the oracle's summary tables for datasets A, B and C.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_SEMANTIC, SEMANTIC_BASE_TABLES, SEMANTIC_LOOKUP_IDS } from '../config/presets/semantic'
import type { SemanticConfig } from '../config/types'
import { validateConfigBundle } from '../config/validate'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { PAY_MAP, TESTCASE_ROOT, csvRows, loadDataset } from '../pipeline/testkit'
import { checkDimension, createDatasets } from './datasets'
import { loadLookups, loadSettings, loadTable } from './load'
import { buildTables, compareTables, type Cell } from './oracle-tables'

const ROOT = join(import.meta.dirname, '../..')
const CACHE = join(ROOT, '.cache/oracle')
const FILES = ['A/dashboard_expected.xlsx', 'A/dashboard_expected_alt_turnover.xlsx', 'B/dashboard_expected.xlsx', 'C/dashboard_expected.xlsx']
type Dump = Record<string, { headers: Cell[]; rows: Cell[][] }>
const dump = (ds: string, stem = 'dashboard_expected'): Dump => JSON.parse(readFileSync(join(CACHE, `${ds}__${stem}.json`), 'utf8')) as Dump

beforeAll(() => {
  const r = spawnSync('python3', [join(ROOT, 'scripts/dump-oracle-tables.py'), CACHE, ...FILES.map((f) => join(TESTCASE_ROOT, 'expected', f))], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`oracle table dump failed (run npm run fixtures first): ${r.stderr}`)
})

describe('default semantic preset', () => {
  it('is a valid config: schema, cross references, metric rules', () => {
    const bundle = { schema_version: 1, semantic: { ...DEFAULT_SEMANTIC, lookups: SEMANTIC_LOOKUP_IDS.map((id) => ({ id, rows: [] })) } }
    expect(validateConfigBundle(bundle)).toEqual([])
  })
  it('has no fixture values (IDs, file names, item names)', () => {
    expect(JSON.stringify(DEFAULT_SEMANTIC)).not.toMatch(/NV\d{4}|NHANSU|LUONG_|JOB\.|BHXH/)
  })
})

async function prepare(ds: string): Promise<{ sql: SqlEngine; semantic: SemanticConfig; tables: string[] }> {
  const sql = await createNodeSql()
  const store = await loadDataset(sql, ds, PAY_MAP[ds] ?? '')
  for (const t of ['hc', 'pay_items', 'grade']) {
    const rows = store.rows(t)
    await loadTable(sql, t, Object.keys(rows[0] ?? {}), rows)
  }
  const settings = Object.fromEntries(csvRows('settings.csv').map((r) => [r['setting'], Number(r['value'])]))
  const semantic: SemanticConfig = {
    ...DEFAULT_SEMANTIC,
    lookups: [{ id: 'pay_item_map', rows: csvRows(PAY_MAP[ds] ?? '') }, { id: 'job_map', rows: csvRows('job_map.csv') }],
    settings: { ...DEFAULT_SEMANTIC.settings, months_guaranteed: settings['months_guaranteed'] ?? 12, min_group_size: settings['min_group_size'] ?? 1, turnover_alert: settings['turnover_alert'] ?? 0.2 },
  }
  await loadLookups(sql, semantic.lookups ?? [])
  await loadSettings(sql, semantic.settings)
  const made = await createDatasets(sql, semantic.datasets ?? [], SEMANTIC_BASE_TABLES)
  if (made.errors.length > 0) throw new Error(JSON.stringify(made.errors))
  for (const d of semantic.dimensions ?? []) await checkDimension(sql, d, made.tables)
  return { sql, semantic, tables: made.tables }
}

/** Every table of the dashboard export except the data sheets. */
const TABLES = [
  'tbl_overview', 'tbl_headcount_monthly', 'tbl_headcount_sector', 'tbl_headcount_age', 'tbl_headcount_service', 'tbl_movement_monthly',
  'tbl_comp_monthly', 'tbl_comp_sector', 'tbl_benchmark', 'tbl_data_quality', 'tbl_ytd_compare', 'tbl_ytd_trend',
]

describe.each(['A', 'B', 'C'])('dataset %s: preset metrics and time windows equal the oracle tables', (ds) => {
  let built: Awaited<ReturnType<typeof buildTables>>
  beforeAll(async () => {
    const { sql, semantic, tables } = await prepare(ds)
    built = await buildTables(sql, semantic, { tables })
  }, 300_000)
  it.runIf(ds !== 'C')('data quality equals the counts hand-computed in TEST_RULES (designed cases)', () => {
    const got = Object.fromEntries((built['tbl_data_quality']?.rows ?? []).map((r) => [String(r[0]), [r[1], r[2]]]))
    expect(got).toEqual({
      unmapped_pay_items: ['fail', 1], pay_without_hc: ['warn', 1], double_payroll: ['warn', 1], negative_amounts: ['info', 1],
      leaver_missing_reason: ['warn', 1], hire_missing_reason: ['warn', 1], age_out_of_range: ['warn', 7], hc_month_gaps: ['pass', 0],
    })
  })
  it.each(TABLES)('%s', (name) => {
    const expected = dump(ds)[name]
    expect(expected, `${name} missing in the oracle file`).toBeDefined()
    expect(compareTables(name, built[name], expected ?? { headers: [], rows: [] })).toEqual([])
  })
})

describe('dataset A with the turnover denominator changed to end-of-month headcount (acceptance step 9)', () => {
  it.each(['tbl_overview', 'tbl_movement_monthly', 'tbl_ytd_compare', 'tbl_ytd_trend'])('%s equals the alt-turnover oracle file', async (name) => {
    const { sql, semantic, tables } = await prepare('A')
    const alt: SemanticConfig = {
      ...semantic,
      metrics: (semantic.metrics ?? []).map((m) => (m.id === 'turnover_denominator' ? { ...m, expression: '{{headcount}}' } : m)),
    }
    const built = await buildTables(sql, alt, { tables })
    const expected = dump('A', 'dashboard_expected_alt_turnover')[name]
    expect(compareTables(name, built[name], expected ?? { headers: [], rows: [] })).toEqual([])
  }, 300_000)
})

describe('negative controls: a wrong rule must be caught by the oracle comparison', () => {
  let ctx: { sql: SqlEngine; semantic: SemanticConfig; tables: string[] }
  beforeAll(async () => {
    ctx = await prepare('A')
  }, 300_000)
  const diffsFor = async (semantic: SemanticConfig, name: string) => {
    const built = await buildTables(ctx.sql, semantic, { tables: ctx.tables })
    const expected = dump('A')[name]
    return compareTables(name, built[name], expected ?? { headers: [], rows: [] })
  }
  it('every oracle table has rows (an empty comparison would pass for nothing)', () => {
    for (const name of TABLES) expect(dump('A')[name]?.rows.length, name).toBeGreaterThan(0)
  })
  it('leavers counted on the wrong status', async () => {
    const wrong = { ...ctx.semantic, metrics: (ctx.semantic.metrics ?? []).map((m) => (m.id === 'leavers' && m.form ? { ...m, form: { ...m.form, filters: [{ column: 'status', op: '=' as const, value: 'Active' }] } } : m)) }
    expect((await diffsFor(wrong, 'tbl_movement_monthly')).length).toBeGreaterThan(0)
  })
  it('turnover denominator changed (the alt config) no longer equals the default oracle file', async () => {
    const wrong = { ...ctx.semantic, metrics: (ctx.semantic.metrics ?? []).map((m) => (m.id === 'turnover_denominator' ? { ...m, expression: '{{headcount}}' } : m)) }
    expect((await diffsFor(wrong, 'tbl_movement_monthly')).length).toBeGreaterThan(0)
  })
  it('wrong guaranteed months changes the annual averages', async () => {
    await loadSettings(ctx.sql, { ...ctx.semantic.settings, months_guaranteed: 11 })
    try {
      expect((await diffsFor(ctx.semantic, 'tbl_comp_sector')).length).toBeGreaterThan(0)
    } finally {
      await loadSettings(ctx.sql, ctx.semantic.settings)
    }
  })
  it('an unmapped pay item that becomes mapped changes the compensation tables', async () => {
    const rows = csvRows(PAY_MAP['A'] ?? '').map((r) => ({ ...r, bucket: 'BASE' }))
    await loadLookups(ctx.sql, [{ id: 'pay_item_map', rows }])
    try {
      expect((await diffsFor(ctx.semantic, 'tbl_comp_monthly')).length).toBeGreaterThan(0)
    } finally {
      await loadLookups(ctx.sql, [{ id: 'pay_item_map', rows: csvRows(PAY_MAP['A'] ?? '') }])
    }
  })
  it('a data-quality rule with the wrong threshold is caught', async () => {
    const wrong = { ...ctx.semantic, data_quality: (ctx.semantic.data_quality ?? []).map((r) => (r.id === 'age_out_of_range' ? { ...r, sql: r.sql.replace('age > 70', 'age > 71') } : r)) }
    expect((await diffsFor(wrong, 'tbl_data_quality')).length).toBeGreaterThan(0)
  })
  it('a different time window is caught: month instead of the oracle YTD values', async () => {
    const wrong = { ...ctx.semantic, metrics: (ctx.semantic.metrics ?? []).map((m) => (m.id === 'hires' ? { ...m, time_behaviour: 'stock' as const } : m)) }
    expect((await diffsFor(wrong, 'tbl_ytd_compare')).length).toBeGreaterThan(0)
  })
})
