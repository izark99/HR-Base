// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { Metric, MetricFilter, SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { createDatasets } from './datasets'
import { MetricError, compileMetrics, runMonthly } from './metrics'

const L = (s: string) => ({ vi: s, en: s })
const fmt = { kind: 'number' as const }
const leaf = (id: string, aggregation: NonNullable<Metric['form']>['aggregation'], extra: { column?: string; dataset?: string; filters?: MetricFilter[] } = {}): Metric => ({
  id, label: L(id), tier: 1, time_behaviour: 'flow', higher_is_better: true, format: fmt,
  form: { dataset: extra.dataset ?? 'people', aggregation, ...(extra.column ? { column: extra.column } : {}), ...(extra.filters ? { filters: extra.filters } : {}) },
})
const expr = (id: string, expression: string): Metric => ({ id, label: L(id), tier: 2, time_behaviour: 'stock', higher_is_better: true, format: fmt, expression })
const ratio = (id: string, numerator: string, denominator: string): Metric => ({
  id, label: L(id), tier: 1, time_behaviour: 'rate', higher_is_better: false, format: fmt, form: { aggregation: 'ratio', numerator, denominator },
})
const active: MetricFilter = { column: 'status', op: '=', value: 'Active' }

const semantic: SemanticConfig = {
  datasets: [
    { id: 'people', label: L('People'), table: 'hc' },
    { id: 'roster_ds', label: L('Roster'), table: 'roster', period_column: null },
  ],
  dimensions: [
    { id: 'dept', label: L('Dept'), dataset: 'people', column: 'dept' },
    { id: 'grade_dim', label: L('Grade'), dataset: 'roster_ds', column: 'grade' },
  ],
  metrics: [
    leaf('headcount', 'count', { filters: [active] }),
    leaf('leavers', 'count', { filters: [{ column: 'status', op: '=', value: 'Inactive' }] }),
    leaf('retired_sum', 'sum', { column: 'amount', filters: [{ column: 'status', op: '=', value: 'Retired' }] }),
    leaf('distinct_emp', 'count_distinct', { column: 'employee_id' }),
    leaf('avg_active', 'avg', { column: 'amount', filters: [active] }),
    leaf('median_amt', 'median', { column: 'amount' }),
    leaf('max_amt', 'max', { column: 'amount' }),
    leaf('min_amt', 'min', { column: 'amount' }),
    leaf('zero', 'count', { filters: [{ column: 'status', op: '=', value: 'Nobody' }] }),
    leaf('roster_size', 'count', { dataset: 'roster_ds' }),
    expr('hc_begin', '{{headcount:prev}}'),
    expr('hc_den', 'CASE WHEN {{hc_begin}} IS NULL THEN {{headcount}} ELSE ({{hc_begin}} + {{headcount}}) / 2.0 END'),
    ratio('turnover', 'leavers', 'hc_den'),
    ratio('over_zero', 'leavers', 'zero'),
    ratio('over_begin', 'leavers', 'hc_begin'),
    expr('it_only', "CASE WHEN [[dept]] = 'IT' THEN {{headcount}} ELSE 0 END"),
    expr('hc-twice', '{{headcount}} * 2'),
  ],
}

let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
  // 2025-03 is missing on purpose: previous-month logic must use dates, not row order
  await sql.exec(`CREATE TABLE hc AS SELECT * FROM (VALUES
    ('2025-01', 'e1', 'Active', 'IT', 100), ('2025-01', 'e2', 'Active', 'Sales', 200),
    ('2025-02', 'e1', 'Active', 'IT', 100), ('2025-02', 'e2', 'Inactive', 'Sales', 200), ('2025-02', 'e3', 'Active', 'IT', 50),
    ('2025-04', 'e1', 'Active', 'IT', 100), ('2025-04', 'e3', 'Active', 'IT', 50)) t(period, employee_id, status, dept, amount)`)
  await sql.exec("CREATE TABLE roster AS SELECT * FROM (VALUES ('e1', 'G1'), ('e2', 'G1'), ('e3', 'G2')) t(employee_id, grade)")
  const made = await createDatasets(sql, semantic.datasets ?? [], ['hc', 'roster'])
  expect(made.errors).toEqual([])
}, 60_000)

const run = async (metrics: string[], dims: string[] = [], sem: SemanticConfig = semantic) => (await runMonthly(sql, sem, { metrics, dims })).rows
const col = (rows: Record<string, unknown>[], key: string) => rows.map((r) => r[key])

describe('tier 1 leaf aggregations (one value per month; a month the dataset has gives 0, a month it lacks gives no row)', () => {
  it('count with a filter is 0 for a month without matches, and the gap month has no row', async () => {
    const rows = await run(['headcount', 'leavers'])
    expect(col(rows, 'period')).toEqual(['2025-01', '2025-02', '2025-04'])
    expect(col(rows, 'm_headcount')).toEqual([2, 2, 2])
    expect(col(rows, 'm_leavers')).toEqual([0, 1, 0])
  })
  it('sum with no matching rows is 0 inside an existing month', async () => {
    expect(col(await run(['retired_sum']), 'm_retired_sum')).toEqual([0, 0, 0])
  })
  it('count_distinct, avg, median, min and max', async () => {
    const rows = await run(['distinct_emp', 'avg_active', 'median_amt', 'max_amt', 'min_amt'])
    expect(col(rows, 'm_distinct_emp')).toEqual([2, 3, 2])
    expect(col(rows, 'm_avg_active')).toEqual([150, 75, 75])
    expect(col(rows, 'm_median_amt')).toEqual([150, 100, 75])
    expect(col(rows, 'm_max_amt')).toEqual([200, 200, 100])
    expect(col(rows, 'm_min_amt')).toEqual([100, 50, 50])
  })
  it('an avg with no matching rows is null, not 0', async () => {
    const sem: SemanticConfig = { ...semantic, metrics: [...(semantic.metrics ?? []), leaf('avg_none', 'avg', { column: 'amount', filters: [{ column: 'status', op: '=', value: 'Nobody' }] })] }
    expect(col(await run(['avg_none'], [], sem), 'm_avg_none')).toEqual([null, null, null])
  })
})

describe('filters', () => {
  const count = async (filters: MetricFilter[]) => {
    const sem: SemanticConfig = { ...semantic, metrics: [leaf('c', 'count', { filters })] }
    return col(await run(['c'], [], sem), 'm_c')
  }
  it('every operator', async () => {
    expect(await count([{ column: 'dept', op: 'in', value: ['IT', 'Ops'] }])).toEqual([1, 2, 2])
    expect(await count([{ column: 'dept', op: 'not_in', value: ['IT'] }])).toEqual([1, 1, 0])
    expect(await count([{ column: 'amount', op: '>=', value: 100 }])).toEqual([2, 2, 1])
    expect(await count([{ column: 'amount', op: '<', value: 100 }])).toEqual([0, 1, 1])
    expect(await count([{ column: 'dept', op: '!=', value: 'IT' }])).toEqual([1, 1, 0])
    expect(await count([{ column: 'dept', op: 'is_null' }])).toEqual([0, 0, 0])
    expect(await count([{ column: 'dept', op: 'not_null' }])).toEqual([2, 3, 2])
    expect(await count([{ column: 'dept', op: 'in', value: [] }])).toEqual([0, 0, 0])
    expect(await count([{ column: 'dept', op: '=', value: 'IT' }, { column: 'status', op: '=', value: 'Active' }])).toEqual([1, 2, 2])
  })
  it('values are escaped: an injection attempt is just a string that matches nothing', async () => {
    expect(await count([{ column: 'dept', op: '=', value: "x'); DROP TABLE hc; --" }])).toEqual([0, 0, 0])
    expect((await sql.query('SELECT count(*) AS n FROM hc'))[0]).toEqual({ n: 7n })
  })
})

describe('tier 2 expressions and ratios', () => {
  it('{{id:prev}} is the value one calendar month earlier, null when that month is not loaded', async () => {
    const rows = await run(['hc_begin'])
    expect(col(rows, 'period')).toEqual(['2025-01', '2025-02', '2025-04'])
    expect(col(rows, 'm_hc_begin')).toEqual([null, 2, null])
  })
  it('the average denominator falls back to the end headcount when there is no begin headcount', async () => {
    expect(col(await run(['hc_den']), 'm_hc_den')).toEqual([2, 2, 2])
  })
  it('a ratio divides the two metrics; zero denominator gives 0; null denominator gives null', async () => {
    const rows = await run(['turnover', 'over_zero', 'over_begin'])
    expect(col(rows, 'm_turnover')).toEqual([0, 0.5, 0])
    expect(col(rows, 'm_over_zero')).toEqual([0, 0, 0])
    expect(col(rows, 'm_over_begin')).toEqual([null, 0.5, null])
  })
  it('the result holds every metric the request depends on, so windows can use numerators and denominators', async () => {
    const out = await runMonthly(sql, semantic, { metrics: ['turnover'], dims: [] })
    expect(out.columns).toEqual(expect.arrayContaining(['period', 'm_turnover', 'm_leavers', 'm_hc_den', 'm_hc_begin', 'm_headcount']))
  })
  it('metric ids may contain hyphens', async () => {
    expect(col(await run(['hc-twice']), 'm_hc-twice')).toEqual([4, 4, 4])
  })
})

describe('dimensions', () => {
  it('groups by the dimension; every group of an existing month appears, with 0 when nothing matches', async () => {
    const rows = await run(['headcount'], ['dept'])
    expect(rows.map((r) => [r['period'], r['d_dept'], r['m_headcount']])).toEqual([
      ['2025-01', 'IT', 1], ['2025-01', 'Sales', 1], ['2025-02', 'IT', 2], ['2025-02', 'Sales', 0], ['2025-04', 'IT', 2],
    ])
  })
  it('[[dim]] in an expression is the grouping value', async () => {
    const rows = await run(['it_only'], ['dept'])
    expect(rows.map((r) => r['m_it_only'])).toEqual([1, 0, 2, 0, 2])
  })
  it(':prev follows the same group', async () => {
    const rows = await run(['hc_begin'], ['dept'])
    expect(rows.map((r) => [r['period'], r['d_dept'], r['m_hc_begin']])).toEqual([
      ['2025-01', 'IT', null], ['2025-01', 'Sales', null], ['2025-02', 'IT', 1], ['2025-02', 'Sales', 1], ['2025-04', 'IT', null],
    ])
  })
  it(':prev of a count is 0 for a group missing from a month that IS loaded, and still null when the month is not loaded', async () => {
    await sql.exec(`CREATE TABLE hc_g AS SELECT * FROM (VALUES ('2025-01', 'IT'), ('2025-02', 'IT'), ('2025-02', 'Ops'), ('2025-04', 'Ops')) t(period, dept)`)
    const sem: SemanticConfig = {
      datasets: [{ id: 'g', label: L('G'), table: 'hc_g' }],
      dimensions: [{ id: 'dept', label: L('Dept'), dataset: 'g', column: 'dept' }],
      metrics: [leaf('n', 'count', { dataset: 'g' }), expr('n_begin', '{{n:prev}}')],
    }
    expect((await createDatasets(sql, sem.datasets ?? [], ['hc_g'])).errors).toEqual([])
    const grouped = await runMonthly(sql, sem, { metrics: ['n_begin'], dims: ['dept'] })
    expect(grouped.rows.map((r) => [r['period'], r['d_dept'], r['m_n_begin']])).toEqual([
      ['2025-01', 'IT', null], ['2025-02', 'IT', 1], ['2025-02', 'Ops', 0], ['2025-04', 'Ops', null],
    ])
    const total = await runMonthly(sql, sem, { metrics: ['n_begin'] })
    expect(total.rows.map((r) => [r['period'], r['m_n_begin']])).toEqual([['2025-01', null], ['2025-02', 1], ['2025-04', null]])
  })
  it('a timeless dataset has one row without a period, sorted last', async () => {
    const rows = await run(['headcount', 'roster_size'])
    expect(rows.map((r) => [r['period'], r['m_headcount'], r['m_roster_size']])).toEqual([
      ['2025-01', 2, null], ['2025-02', 2, null], ['2025-04', 2, null], [null, null, 3],
    ])
  })
})

describe('errors name the metric and say what to change', () => {
  const fails = (req: { metrics: string[]; dims?: string[] }, msg: RegExp, sem: SemanticConfig = semantic) =>
    expect(compileMetrics(sql, sem, req)).rejects.toThrow(msg)
  const withMetrics = (...m: Metric[]): SemanticConfig => ({ ...semantic, metrics: m })

  it('unknown metric, dimension, dataset', async () => {
    await fails({ metrics: ['ghost'] }, /metric "ghost"/i)
    await fails({ metrics: ['headcount'], dims: ['ghost'] }, /dimension "ghost"/i)
    await fails({ metrics: ['c'] }, /dataset "nope"/i, withMetrics(leaf('c', 'count', { dataset: 'nope' })))
    await fails({ metrics: ['e'] }, /metric "ghost"/i, withMetrics(expr('e', '{{ghost}}')))
  })
  it('a dimension from another dataset than the metric', async () => {
    await fails({ metrics: ['headcount'], dims: ['grade_dim'] }, /dimension "grade_dim".*dataset "roster_ds".*"headcount".*"people"/i)
  })
  it('[[dim]] without that dimension in the query', async () => {
    await fails({ metrics: ['it_only'] }, /"it_only".*dimension "dept".*not in the query/i)
  })
  it('cycles are reported with the path', async () => {
    await fails({ metrics: ['a'] }, /cycle: a -> b -> a/, withMetrics(expr('a', '{{b}}'), expr('b', '{{a}}')))
  })
  it('expressions go through the guard: file functions, subqueries and statements are refused', async () => {
    await fails({ metrics: ['e'] }, /"e".*not allowed/i, withMetrics(leaf('headcount', 'count'), expr('e', "length(read_text('x')) + {{headcount}}")))
    await fails({ metrics: ['e'] }, /"e".*subquer/i, withMetrics(leaf('headcount', 'count'), expr('e', '(SELECT 1) + {{headcount}}')))
    await fails({ metrics: ['e'] }, /"e"/i, withMetrics(leaf('headcount', 'count'), expr('e', '{{headcount}}; DROP TABLE hc')))
  })
  it('MetricError carries the metric id', async () => {
    await expect(compileMetrics(sql, semantic, { metrics: ['ghost'] })).rejects.toBeInstanceOf(MetricError)
  })
})
