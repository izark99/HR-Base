// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { Metric, SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { createDatasets } from './datasets'
import { runMonthly } from './metrics'
import { asOfInYear, compareValues, compareWindow, groupSeries, monthsOfWindow, trendWindows, windowValue } from './windows'

const L = (s: string) => ({ vi: s, en: s })
const base = { label: L('x'), higher_is_better: true, format: { kind: 'number' as const } }
const leaf = (id: string, time_behaviour: Metric['time_behaviour']): Metric => ({ id, tier: 1, time_behaviour, ...base, form: { dataset: 'd', aggregation: 'count' } })
const ratio = (id: string, time_behaviour: Metric['time_behaviour'], numerator: string, denominator: string): Metric => ({
  id, tier: 1, time_behaviour, ...base, form: { aggregation: 'ratio', numerator, denominator },
})
const metrics = new Map<string, Metric>([
  ['flow', leaf('flow', 'flow')],
  ['stock', leaf('stock', 'stock')],
  ['num', leaf('num', 'flow')],
  ['den', leaf('den', 'stock')],
  ['rate', ratio('rate', 'rate', 'num', 'den')],
  ['avg', ratio('avg', 'average', 'num', 'den')],
])
const series = (rows: Record<string, Record<string, number | null>>) => new Map(Object.entries(rows))

describe('monthsOfWindow', () => {
  it.each([
    ['ytd', '2025-09', ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09']],
    ['qtd', '2025-05', ['2025-04', '2025-05']],
    ['qtd', '2025-06', ['2025-04', '2025-05', '2025-06']],
    ['qtd', '2025-01', ['2025-01']],
    ['month', '2025-03', ['2025-03']],
    ['as_of', '2025-03', ['2025-03']],
  ] as const)('%s as of %s', (view, asOf, expected) => {
    expect(monthsOfWindow(view, asOf)).toEqual(expected)
  })
  it('12m crosses the year boundary and has 12 months', () => {
    const w = monthsOfWindow('12m', '2025-03')
    expect(w).toHaveLength(12)
    expect([w[0], w[11]]).toEqual(['2024-04', '2025-03'])
  })
  it('year is January to December of the as-of year, even before December', () => {
    const w = monthsOfWindow('year', '2025-03')
    expect([w[0], w[11], w.length]).toEqual(['2025-01', '2025-12', 12])
  })
})

describe('compareWindow', () => {
  it('same period last year shifts every month back 12', () => {
    expect(compareWindow('ytd', '2025-09', 'sply')).toEqual(monthsOfWindow('ytd', '2024-09'))
    expect(compareWindow('year', '2025-03', 'sply')).toEqual(monthsOfWindow('year', '2024-03'))
    expect(compareWindow('12m', '2025-03', 'sply')?.[0]).toBe('2023-04')
  })
  it('previous period is the window of the same length immediately before', () => {
    expect(compareWindow('month', '2025-03', 'previous')).toEqual(['2025-02'])
    expect(compareWindow('month', '2025-01', 'previous')).toEqual(['2024-12'])
    expect(compareWindow('ytd', '2025-03', 'previous')).toEqual(['2024-10', '2024-11', '2024-12'])
    expect(compareWindow('qtd', '2025-05', 'previous')).toEqual(['2025-02', '2025-03'])
    expect(compareWindow('12m', '2025-03', 'previous')?.[0]).toBe('2023-04')
    expect(compareWindow('year', '2025-03', 'previous')).toEqual(monthsOfWindow('year', '2024-12'))
  })
  it('none gives no window', () => {
    expect(compareWindow('ytd', '2025-09', 'none')).toBeNull()
  })
})

describe('asOfInYear and trendWindows', () => {
  it('keeps the month and changes the year', () => {
    expect(asOfInYear('2025-09', '2023')).toBe('2023-09')
  })
  it('the same window for every year, each with its expected month count', () => {
    const t = trendWindows('ytd', '2025-09', ['2023', '2024', '2025'])
    expect(t.map((x) => x.year)).toEqual(['2023', '2024', '2025'])
    expect(t.every((x) => x.periods.length === 9)).toBe(true)
    expect(t[0]?.periods[0]).toBe('2023-01')
    expect(t[2]?.periods[8]).toBe('2025-09')
  })
})

describe('windowValue by time behaviour', () => {
  const win = ['2025-01', '2025-02', '2025-03', '2025-04']
  it('flow: sum over the months that have data', () => {
    const s = series({ '2025-01': { flow: 1 }, '2025-02': { flow: 2 }, '2025-04': { flow: 4 }, '2024-12': { flow: 100 } })
    expect(windowValue(metrics.get('flow') as Metric, metrics, s, win)).toEqual({ value: 7, months: 3, expected: 4, complete: false })
  })
  it('stock: the last month of the window that has data', () => {
    const s = series({ '2025-01': { stock: 5 }, '2025-02': { stock: 6 }, '2025-03': { stock: null } })
    expect(windowValue(metrics.get('stock') as Metric, metrics, s, win)).toEqual({ value: 6, months: 2, expected: 4, complete: false })
  })
  it('no data in the window gives a null value and 0 months', () => {
    expect(windowValue(metrics.get('flow') as Metric, metrics, series({}), win)).toEqual({ value: null, months: 0, expected: 4, complete: false })
  })
  it('rate: sum of numerator / mean of denominator x 12 / months with data (hand-computed)', () => {
    const s = series({ '2025-01': { num: 0, den: 2 }, '2025-02': { num: 1, den: 2 }, '2025-04': { num: 0, den: 2 } })
    // 1 / 2 * 12 / 3 = 2
    expect(windowValue(metrics.get('rate') as Metric, metrics, s, win)).toEqual({ value: 2, months: 3, expected: 4, complete: false })
  })
  it('rate over one month is annualised too (x12)', () => {
    const s = series({ '2025-02': { num: 1, den: 40 } })
    expect(windowValue(metrics.get('rate') as Metric, metrics, s, ['2025-02'])?.value).toBeCloseTo(0.3, 10)
  })
  it('rate: months without a denominator are not counted and their numerator is ignored; zero mean gives 0', () => {
    expect(windowValue(metrics.get('rate') as Metric, metrics, series({ '2025-01': { num: 3, den: null }, '2025-02': { num: 1, den: 4 } }), win).value).toBeCloseTo((1 / 4) * 12, 10)
    expect(windowValue(metrics.get('rate') as Metric, metrics, series({ '2025-01': { num: 3, den: 0 } }), win).value).toBe(0)
  })
  it('average: sum of numerator / sum of denominator (cost per employee-month), 0 when the denominator is 0', () => {
    const s = series({ '2025-01': { num: 300, den: 2 }, '2025-02': { num: 450, den: 3 }, '2025-04': { num: 300, den: 2 } })
    expect(windowValue(metrics.get('avg') as Metric, metrics, s, win)).toEqual({ value: 150, months: 3, expected: 4, complete: false })
    expect(windowValue(metrics.get('avg') as Metric, metrics, series({ '2025-01': { num: 5, den: 0 } }), win).value).toBe(0)
  })
  it('a complete window says so', () => {
    const s = series({ '2025-01': { flow: 1 }, '2025-02': { flow: 1 }, '2025-03': { flow: 1 }, '2025-04': { flow: 1 } })
    expect(windowValue(metrics.get('flow') as Metric, metrics, s, win).complete).toBe(true)
  })
})

describe('compareValues (R30)', () => {
  const cur = (value: number, months = 9, expected = 9) => ({ value, months, expected, complete: months === expected })
  it('change and change % for a count', () => {
    expect(compareValues(cur(12), cur(10), metrics.get('flow') as Metric)).toEqual({ current: 12, prior: 10, change: 2, changePct: 0.2 })
  })
  it('a rate has a point difference and no percent', () => {
    expect(compareValues(cur(0.15), cur(0.1), metrics.get('rate') as Metric)).toEqual({ current: 0.15, prior: 0.1, change: expect.closeTo(0.05, 10), changePct: null })
  })
  it('a partial prior window gives no comparison at all', () => {
    expect(compareValues(cur(12), cur(10, 8, 9), metrics.get('flow') as Metric)).toEqual({ current: 12, prior: null, change: null, changePct: null })
  })
  it('a zero prior has a change but no percent; no prior window is empty', () => {
    expect(compareValues(cur(3), cur(0), metrics.get('flow') as Metric)).toEqual({ current: 3, prior: 0, change: 3, changePct: null })
    expect(compareValues(cur(3), null, metrics.get('flow') as Metric)).toEqual({ current: 3, prior: null, change: null, changePct: null })
  })
})

describe('end to end: monthly query -> window (the 2025-03 gap is a month without data, not a zero)', () => {
  let sql: SqlEngine
  const semantic: SemanticConfig = {
    datasets: [{ id: 'people', label: L('People'), table: 'hc' }],
    dimensions: [{ id: 'dept', label: L('Dept'), dataset: 'people', column: 'dept' }],
    metrics: [
      { id: 'headcount', tier: 1, time_behaviour: 'stock', ...base, form: { dataset: 'people', aggregation: 'count', filters: [{ column: 'status', op: '=', value: 'Active' }] } },
      { id: 'leavers', tier: 1, time_behaviour: 'flow', ...base, form: { dataset: 'people', aggregation: 'count', filters: [{ column: 'status', op: '=', value: 'Inactive' }] } },
      { id: 'turnover', tier: 1, time_behaviour: 'rate', ...base, form: { aggregation: 'ratio', numerator: 'leavers', denominator: 'headcount' } },
    ],
  }
  beforeAll(async () => {
    sql = await createNodeSql()
    await sql.exec(`CREATE TABLE hc AS SELECT * FROM (VALUES
      ('2025-01', 'Active', 'IT'), ('2025-01', 'Active', 'IT'),
      ('2025-02', 'Active', 'IT'), ('2025-02', 'Inactive', 'IT'), ('2025-02', 'Active', 'Ops'),
      ('2025-04', 'Active', 'IT'), ('2025-04', 'Active', 'Ops')) t(period, status, dept)`)
    expect((await createDatasets(sql, semantic.datasets ?? [], ['hc'])).errors).toEqual([])
  }, 60_000)

  it('turnover as of 2025-04, YTD: 1 / mean(2, 2, 2) x 12 / 3 months with data = 2, window incomplete (3 of 4)', async () => {
    const out = await runMonthly(sql, semantic, { metrics: ['turnover'] })
    const groups = groupSeries(out.rows, [])
    expect(groups).toHaveLength(1)
    const all = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
    const w = windowValue(all.get('turnover') as Metric, all, groups[0]?.byPeriod ?? new Map(), monthsOfWindow('ytd', '2025-04'))
    expect(w).toEqual({ value: 2, months: 3, expected: 4, complete: false })
  })
  it('per group: the window is applied inside each dimension value', async () => {
    const out = await runMonthly(sql, semantic, { metrics: ['headcount'], dims: ['dept'] })
    const groups = groupSeries(out.rows, ['d_dept'])
    const all = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
    const byDept = Object.fromEntries(groups.map((g) => [g.key['d_dept'], windowValue(all.get('headcount') as Metric, all, g.byPeriod, ['2025-01', '2025-02', '2025-03', '2025-04']).value]))
    expect(byDept).toEqual({ IT: 1, Ops: 1 })
  })
})
