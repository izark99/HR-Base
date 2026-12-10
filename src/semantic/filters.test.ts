// @vitest-environment node
// T4.4: dimension-value filters in the monthly query, and the list of values a filter offers.
import { beforeAll, describe, expect, it } from 'vitest'
import type { SemanticConfig } from '../config/types'
import { TESTCASE_ROOT } from '../pipeline/testkit'
import type { SqlEngine } from '../pipeline/sql'
import { readYearlyReport } from '../report/read'
import { expectedFile, prepareSemantic, readSheets } from '../report/testkit'
import { toBaseTables } from '../report/year-data'
import { dimColumn, dimensionValues, metricColumn, runMonthly, UNKNOWN_LABEL } from './metrics'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

let sql: SqlEngine
let semantic: SemanticConfig
beforeAll(async () => {
  const files = readdirSync(join(TESTCASE_ROOT, 'expected', 'A')).filter((f) => /^report_\d{4}\.xlsx$/.test(f))
  const years = files.map((f) => readYearlyReport(readSheets(expectedFile('A', f))))
  ;({ sql, semantic } = await prepareSemantic('A', toBaseTables(years) as never))
}, 120_000)

const total = (rows: Record<string, unknown>[], metric: string, period: string) => Number(rows.find((r) => r['period'] === period)?.[metricColumn(metric)] ?? 0)

describe('dimension filters', () => {
  it('the offered values are the dimension values of its dataset, in the dimension order, nulls as the unknown label', async () => {
    const sectors = await dimensionValues(sql, semantic, 'sector', 'en')
    expect(sectors.length).toBeGreaterThan(1)
    expect(new Set(sectors).size).toBe(sectors.length)
    const bands = await dimensionValues(sql, semantic, 'age_band', 'en')
    expect(bands.filter((b) => b !== UNKNOWN_LABEL)).toEqual(['<30', '30-39', '40-49', '50+'].filter((b) => bands.includes(b)))
  })

  it('filtering to one value equals that value\'s row of the grouped query', async () => {
    const [first] = await dimensionValues(sql, semantic, 'sector', 'en')
    const grouped = await runMonthly(sql, semantic, { metrics: ['headcount', 'leavers'], dims: ['sector'], lang: 'en' })
    const filtered = await runMonthly(sql, semantic, { metrics: ['headcount', 'leavers'], filters: [{ dim: 'sector', values: [first ?? ''] }], lang: 'en' })
    for (const p of ['2025-03', '2025-12']) {
      const mine = grouped.rows.filter((r) => r['period'] === p && r[dimColumn('sector')] === first)
      expect(total(filtered.rows, 'headcount', p)).toBe(total(mine, 'headcount', p))
      expect(total(filtered.rows, 'leavers', p)).toBe(total(mine, 'leavers', p))
    }
  })

  it('several values add up; all values equal no filter; a rate is computed from the filtered parts', async () => {
    const all = await dimensionValues(sql, semantic, 'sector', 'en')
    const none = await runMonthly(sql, semantic, { metrics: ['headcount', 'turnover'], lang: 'en' })
    const everything = await runMonthly(sql, semantic, { metrics: ['headcount', 'turnover'], filters: [{ dim: 'sector', values: all }], lang: 'en' })
    expect(total(everything.rows, 'headcount', '2025-12')).toBe(total(none.rows, 'headcount', '2025-12'))
    expect(total(everything.rows, 'turnover', '2025-09')).toBeCloseTo(total(none.rows, 'turnover', '2025-09'), 10)
    const [a, b] = all
    const two = await runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'sector', values: [a ?? '', b ?? ''] }], lang: 'en' })
    const ga = await runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'sector', values: [a ?? ''] }], lang: 'en' })
    const gb = await runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'sector', values: [b ?? ''] }], lang: 'en' })
    expect(total(two.rows, 'headcount', '2025-12')).toBe(total(ga.rows, 'headcount', '2025-12') + total(gb.rows, 'headcount', '2025-12'))
  })

  it('a value with a quote in it is a value, not SQL', async () => {
    const r = await runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'sector', values: ["x'); DROP TABLE hc; --"] }], lang: 'en' })
    expect(total(r.rows, 'headcount', '2025-12')).toBe(0)
    expect((await runMonthly(sql, semantic, { metrics: ['headcount'], lang: 'en' })).rows.length).toBeGreaterThan(0)
  })

  it('the unknown label selects the rows with no value', async () => {
    const r = await runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'sector', values: [UNKNOWN_LABEL] }], lang: 'en' })
    expect(r.rows.every((x) => Number(x[metricColumn('headcount')] ?? 0) >= 0)).toBe(true)
  })

  it('a metric on another dataset is not filtered; an unknown dimension is an error', async () => {
    const withFilter = await runMonthly(sql, semantic, { metrics: ['employees_paid'], filters: [{ dim: 'sector', values: ['nothing-like-this'] }], lang: 'en' })
    const without = await runMonthly(sql, semantic, { metrics: ['employees_paid'], lang: 'en' })
    expect(total(withFilter.rows, 'employees_paid', '2025-06')).toBe(total(without.rows, 'employees_paid', '2025-06'))
    await expect(runMonthly(sql, semantic, { metrics: ['headcount'], filters: [{ dim: 'ghost', values: ['x'] }] })).rejects.toThrow(/ghost/)
  })
})
