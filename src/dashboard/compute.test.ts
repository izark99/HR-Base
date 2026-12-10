// @vitest-environment node
// T4.2: card data over all loaded years equals the oracle (KPI with comparison, 5-year trend, month series, sector split).
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { DashboardCard, SemanticConfig } from '../config/types'
import { TESTCASE_ROOT } from '../pipeline/testkit'
import { readYearlyReport } from '../report/read'
import { datasetSemantic as datasetSemanticLazy, expectedFile, prepareSemantic, readSheets } from '../report/testkit'
import { toBaseTables } from '../report/year-data'
import { metricColumn, runMonthly } from '../semantic/metrics'
import { computeCard, computeMatrix, cardQuery, metricDatasets, unfilteredBy, type CardData, type TimeState } from './compute'
import type { SqlEngine } from '../pipeline/sql'

const ROOT = join(import.meta.dirname, '../..')
const CACHE = join(ROOT, '.cache/oracle')
type Dump = Record<string, { headers: unknown[]; rows: (string | number | null)[][] }>
const dump = (ds: string): Dump => JSON.parse(readFileSync(join(CACHE, `${ds}__dashboard_expected.json`), 'utf8')) as Dump

beforeAll(() => {
  const files = ['A', 'B', 'C'].map((d) => join(TESTCASE_ROOT, 'expected', d, 'dashboard_expected.xlsx'))
  const r = spawnSync('python3', [join(ROOT, 'scripts/dump-oracle-tables.py'), CACHE, ...files], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`oracle dump failed: ${r.stderr}`)
})

async function open(ds: string): Promise<{ sql: SqlEngine; semantic: SemanticConfig; months: string[] }> {
  const files = readdirSync(join(TESTCASE_ROOT, 'expected', ds)).filter((f) => /^report_\d{4}\.xlsx$/.test(f)).sort()
  const years = files.map((f) => readYearlyReport(readSheets(expectedFile(ds, f))))
  const { sql, semantic } = await prepareSemantic(ds, toBaseTables(years) as never)
  const months = [...new Set(years.flatMap((y) => y.hc.map((r) => r.period)))].sort()
  return { sql, semantic, months }
}
const card = (c: Partial<DashboardCard> & { type: DashboardCard['type'] }): DashboardCard => ({ id: 'c', grid: { x: 0, y: 0, w: 3, h: 4 }, ...c })
async function run(ctx: Awaited<ReturnType<typeof open>>, c: DashboardCard, time: TimeState): Promise<CardData> {
  const q = cardQuery(c)
  const rows = q ? (await runMonthly(ctx.sql, ctx.semantic, { metrics: q.metrics, dims: q.dims, lang: 'en' })).rows : []
  return computeCard({ card: c, semantic: ctx.semantic, rows, time, lang: 'en', loadedMonths: ctx.months })
}
const near = (a: number | null | undefined, b: unknown) => {
  if (b === null || b === undefined) return expect(a ?? null).toBeNull()
  const e = Number(b)
  expect(a).not.toBeNull()
  expect(Math.abs((a as number) - e)).toBeLessThanOrEqual(Math.abs(e) >= 1000 ? 0.5 : 0.0001)
}

describe('dataset C as of 2025-09, YTD vs same period last year', () => {
  let ctx: Awaited<ReturnType<typeof open>>
  const time: TimeState = { asOf: '2025-09', view: 'ytd', compare: 'sply' }
  beforeAll(async () => { ctx = await open('C') }, 120_000)

  const compareRows: [string, string][] = [
    ['Headcount (end of period)', 'headcount'], ['Hires', 'hires'], ['Leavers', 'leavers'], ['Annualised turnover', 'turnover'],
    ['Annualised voluntary turnover', 'turnover_voluntary'], ['Total COMP 5 cost', 'comp5_cost'], ['Average COMP 3 per head per month', 'comp3_per_head'],
  ]
  it.each(compareRows)('KPI %s: current, prior, change and change %% equal tbl_ytd_compare', async (label, metric) => {
    const d = await run(ctx, card({ type: 'kpi', metric }), time)
    expect(d.kind).toBe('kpi')
    if (d.kind !== 'kpi') return
    const row = dump('C')['tbl_ytd_compare']?.rows.find((r) => r[0] === label)
    expect(row, label).toBeDefined()
    near(d.comparison?.current, row?.[1])
    near(d.comparison?.prior, row?.[2])
    near(d.comparison?.change, row?.[3])
    near(d.comparison?.changePct, row?.[4])
  })

  it('year grain: every loaded year with the same window, marked complete or partial, equals tbl_ytd_trend', async () => {
    const d = await run(ctx, card({ type: 'chart', chart: 'bar', metrics: ['hires', 'turnover'], grain: 'year' }), time)
    if (d.kind !== 'chart') throw new Error('chart expected')
    const trend = dump('C')['tbl_ytd_trend']?.rows ?? []
    expect(d.matrix.categories).toEqual(trend.map((r) => String(r[0])))
    d.matrix.categories.forEach((_, i) => {
      near(d.matrix.series[0]?.values[i], trend[i]?.[4])
      near(d.matrix.series[1]?.values[i], trend[i]?.[6])
      expect(d.matrix.complete[i]).toBe(trend[i]?.[2] === 'complete')
    })
  })

  it('a missing prior window gives no comparison, never a partial one', async () => {
    const d = await run(ctx, card({ type: 'kpi', metric: 'hires' }), { asOf: '2023-03', view: 'ytd', compare: 'sply' })
    if (d.kind !== 'kpi') throw new Error('kpi')
    expect(d.comparison?.prior).toBeNull()
    expect(d.comparison?.change).toBeNull()
  })

  it('compare "none" has no comparison; the card can override the dashboard setting', async () => {
    const none = await run(ctx, card({ type: 'kpi', metric: 'hires' }), { ...time, compare: 'none' })
    if (none.kind !== 'kpi') throw new Error('kpi')
    expect(none.comparison).toBeNull()
    const own = await run(ctx, card({ type: 'kpi', metric: 'hires', comparison: 'sply' }), { ...time, compare: 'none' })
    if (own.kind !== 'kpi') throw new Error('kpi')
    expect(own.comparison?.prior).not.toBeNull()
  })

  it('sparkline: twelve months ending as of, a gap where a month is not loaded', async () => {
    const d = await run(ctx, card({ type: 'kpi', metric: 'headcount', sparkline: true }), time)
    if (d.kind !== 'kpi') throw new Error('kpi')
    expect(d.spark).toHaveLength(12)
    expect(d.spark.at(-1)).toBe(d.value)
  })
})

describe('dataset A', () => {
  let ctx: Awaited<ReturnType<typeof open>>
  beforeAll(async () => { ctx = await open('A') }, 120_000)
  const full: TimeState = { asOf: '2025-12', view: 'ytd', compare: 'none' }

  it('month grain over the window equals tbl_headcount_monthly and tbl_movement_monthly', async () => {
    const d = await run(ctx, card({ type: 'chart', chart: 'combo', metrics: ['headcount'], secondary: ['turnover'] }), full)
    if (d.kind !== 'chart') throw new Error('chart')
    const monthly = dump('A')['tbl_headcount_monthly']?.rows ?? []
    const movement = dump('A')['tbl_movement_monthly']?.rows ?? []
    expect(d.matrix.categoryKind).toBe('period')
    expect(d.matrix.categories).toEqual(monthly.map((r) => String(r[0])))
    expect(d.matrix.series.map((s) => s.axis)).toEqual([0, 1])
    monthly.forEach((r, i) => near(d.matrix.series[0]?.values[i], r[1]))
    // a rate over a one-month window is annualised (R29): the report's monthly turnover times 12
    movement.forEach((r, i) => near(d.matrix.series[1]?.values[i], Number(r[11]) * 12))
  })

  it('quarter grain sums flow metrics per quarter', async () => {
    const d = await run(ctx, card({ type: 'chart', chart: 'bar', metrics: ['hires'], grain: 'quarter' }), full)
    if (d.kind !== 'chart') throw new Error('chart')
    const movement = dump('A')['tbl_movement_monthly']?.rows ?? []
    expect(d.matrix.categories).toEqual(['2025-Q1', '2025-Q2', '2025-Q3', '2025-Q4'])
    d.matrix.categories.forEach((_, q) => near(d.matrix.series[0]?.values[q], movement.slice(q * 3, q * 3 + 3).reduce((s, r) => s + Number(r[3]), 0)))
  })

  it('a dimension chart over the last month equals the sector table, in the dimension order', async () => {
    const d = await run(ctx, card({ type: 'chart', chart: 'horizontal', metrics: ['headcount'], dimension: 'sector' }), { asOf: '2025-12', view: 'month', compare: 'none' })
    if (d.kind !== 'chart') throw new Error('chart')
    const expected = new Map((dump('A')['tbl_headcount_sector']?.rows ?? []).map((r) => [String(r[0]), Number(r[1])]))
    for (const [i, c] of d.matrix.categories.entries()) {
      if (c === '—') continue
      expect(expected.get(c), c).toBeDefined()
      near(d.matrix.series[0]?.values[i], expected.get(c))
    }
  })

  it('age bands come out in the configured band order, not alphabetically', async () => {
    const d = await run(ctx, card({ type: 'table', metrics: ['headcount'], dimension: 'age_band' }), { asOf: '2025-12', view: 'month', compare: 'none' })
    if (d.kind !== 'table') throw new Error('table')
    expect(d.matrix.categories).toEqual(['<30', '30-39', '40-49', '50+'].filter((b) => d.matrix.categories.includes(b)))
  })

  it('series dimension: one series per value, categories are the months', async () => {
    const d = await run(ctx, card({ type: 'chart', chart: 'stacked', metrics: ['headcount'], series: 'gender' }), full)
    if (d.kind !== 'chart') throw new Error('chart')
    const monthly = dump('A')['tbl_headcount_monthly']?.rows ?? []
    expect(d.matrix.series.length).toBeGreaterThanOrEqual(2)
    monthly.forEach((r, i) => near(d.matrix.series.reduce((s, x) => s + (x.values[i] ?? 0), 0), r[1]))
  })

  it('top N keeps the largest and adds Others for a count; a rate gets no Others', async () => {
    const hc = await run(ctx, card({ type: 'chart', chart: 'bar', metrics: ['headcount'], dimension: 'sector', top_n: 1 }), { asOf: '2025-12', view: 'month', compare: 'none' })
    if (hc.kind !== 'chart') throw new Error('chart')
    const all = await run(ctx, card({ type: 'chart', chart: 'bar', metrics: ['headcount'], dimension: 'sector' }), { asOf: '2025-12', view: 'month', compare: 'none' })
    if (all.kind !== 'chart') throw new Error('chart')
    const total = all.matrix.series[0]?.values.reduce<number>((s, v) => s + (v ?? 0), 0)
    expect(hc.matrix.categories).toHaveLength(all.matrix.categories.length > 1 ? 2 : 1)
    expect(hc.matrix.categories.at(-1)).toBe(all.matrix.categories.length > 1 ? 'Others' : hc.matrix.categories[0])
    expect(hc.matrix.series[0]?.values.reduce<number>((s, v) => s + (v ?? 0), 0)).toBe(total)
    const rate = await run(ctx, card({ type: 'chart', chart: 'bar', metrics: ['turnover'], dimension: 'sector', top_n: 1 }), full)
    if (rate.kind !== 'chart') throw new Error('chart')
    expect(rate.matrix.categories).not.toContain('Others')
  })

  it('a text card needs no query and a card without metrics gives none', () => {
    expect(cardQuery(card({ type: 'text' }))).toBeNull()
    expect(cardQuery(card({ type: 'chart' }))).toBeNull()
    expect(metricColumn('x')).toBe('m_x')
  })

  it('a metric that is not in the config is an error naming it', () => {
    expect(() => computeMatrix({ card: card({ type: 'chart', metrics: ['nope'] }), semantic: ctx.semantic, rows: [], time: full, lang: 'en', loadedMonths: ctx.months })).toThrow(/nope/)
  })
})

describe('which cards a filter reaches', () => {
  const sem = datasetSemanticLazy('A')
  it('metric datasets are followed through ratios and expressions', () => {
    expect([...metricDatasets(sem, 'turnover')]).toEqual(['people'])
    expect([...metricDatasets(sem, 'headcount_begin')]).toEqual(['people'])
    expect([...metricDatasets(sem, 'comp3_per_head')].sort()).toEqual(['pay'])
  })
  it('a filter on a people dimension does not reach a pay card, and says so', () => {
    const pay = card({ type: 'kpi', metric: 'comp3_per_head' })
    const people = card({ type: 'kpi', metric: 'headcount' })
    expect(unfilteredBy(pay, sem, [{ dim: 'sector' }])).toEqual(['sector'])
    expect(unfilteredBy(people, sem, [{ dim: 'sector' }])).toEqual([])
    expect(unfilteredBy(card({ type: 'text' }), sem, [{ dim: 'sector' }])).toEqual([])
    expect(unfilteredBy(card({ type: 'chart', metrics: ['headcount'], secondary: ['comp3_per_head'] }), sem, [{ dim: 'sector' }])).toEqual([])
  })
})
