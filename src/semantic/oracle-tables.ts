// Builds the summary tables of the acceptance rules (TEST_RULES "Report comparison") from the semantic layer, so gate G2
// can compare them with the oracle's tables. The report writer (Phase 3) and the dashboard (Phase 4) use the same
// metrics and windows; this file only says which metric fills which column.
import type { Metric, SemanticConfig } from '../config/types'
import type { SqlEngine } from '../pipeline/sql'
import { dimColumn, metricColumn, runMonthly } from './metrics'
import { runDataQuality } from './quality'
import { compareValues, compareWindow, groupSeries, monthsOfWindow, trendWindows, windowValue, type ByPeriod } from './windows'

export type Cell = string | number | null
export interface Table {
  headers: string[]
  rows: Cell[][]
}

const MONTHLY_IDS = [
  'headcount', 'headcount_male', 'headcount_female', 'average_age', 'average_service',
  'headcount_begin', 'hires', 'hires_new', 'hires_replacement', 'hires_unspecified',
  'leavers', 'leavers_voluntary', 'leavers_fail_probation', 'leavers_other', 'turnover', 'turnover_voluntary',
  'employees_paid', 'cost_base', 'cost_allow', 'cost_var', 'cost_lti', 'cost_ben', 'cost_excl',
  'comp1_per_head', 'comp2_per_head', 'comp3_per_head', 'comp4_per_head', 'comp5_per_head', 'comp3_cost', 'comp5_cost',
]

const asCell = (v: unknown): Cell => (typeof v === 'number' || typeof v === 'string' ? v : null)

/** The tables of a dashboard export that depend only on metrics, in the oracle's names. */
export async function buildTables(sql: SqlEngine, semantic: SemanticConfig, opts: { asOf?: string; tables?: readonly string[] } = {}): Promise<Record<string, Table>> {
  const all = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
  const metric = (id: string): Metric => {
    const m = all.get(id)
    if (!m) throw new Error(`Metric "${id}" is not in the config`)
    return m
  }

  // Monthly values over every loaded month (R28/R29: compute first, window afterwards)
  const monthly = await runMonthly(sql, semantic, { metrics: MONTHLY_IDS })
  const byPeriod: ByPeriod = groupSeries(monthly.rows, [])[0]?.byPeriod ?? new Map()
  const val = (p: string, id: string) => byPeriod.get(p)?.[id] ?? null
  const periods = [...byPeriod.keys()].sort()
  const hcPeriods = periods.filter((p) => val(p, 'headcount') !== null)
  const payPeriods = periods.filter((p) => val(p, 'employees_paid') !== null)
  const lastHc = hcPeriods[hcPeriods.length - 1] ?? ''
  const lastPay = payPeriods[payPeriods.length - 1] ?? ''
  const asOf = opts.asOf ?? lastHc
  const win = (id: string, months: readonly string[]) => windowValue(metric(id), all, byPeriod, months)

  const t: Record<string, Table> = {}

  t['tbl_overview'] = {
    headers: ['Metric', 'Value'],
    rows: [
      ['Headcount (last period)', val(lastHc, 'headcount')],
      ['Hires', win('hires', periods).value],
      ['Leavers', win('leavers', periods).value],
      ['Annualised turnover', win('turnover', periods).value],
      ['Annualised voluntary turnover', win('turnover_voluntary', periods).value],
      ['Average COMP 3 per head per month (last period)', val(lastPay, 'comp3_per_head')],
      ['Total COMP 5 cost', win('comp5_cost', periods).value],
    ],
  }
  t['tbl_headcount_monthly'] = {
    headers: ['Period', 'Headcount', 'Male', 'Female', 'Average age', 'Average service years'],
    rows: hcPeriods.map((p) => [p, ...['headcount', 'headcount_male', 'headcount_female', 'average_age', 'average_service'].map((id) => val(p, id))]),
  }
  t['tbl_movement_monthly'] = {
    headers: ['Period', 'Begin headcount', 'End headcount', 'Hires', 'Hires new', 'Hires replacement', 'Hires unspecified', 'Leavers', 'Voluntary', 'Fail probation', 'Other reasons', 'Turnover', 'Voluntary turnover'],
    rows: hcPeriods.map((p) => [p, ...['headcount_begin', 'headcount', 'hires', 'hires_new', 'hires_replacement', 'hires_unspecified', 'leavers', 'leavers_voluntary', 'leavers_fail_probation', 'leavers_other', 'turnover', 'turnover_voluntary'].map((id) => val(p, id))]),
  }
  t['tbl_comp_monthly'] = {
    headers: ['Period', 'Employees paid', 'Base', 'Allowances', 'Variable', 'LTI', 'Benefits', 'Excluded', 'COMP 1 per head', 'COMP 2 per head', 'COMP 3 per head', 'COMP 4 per head', 'COMP 5 per head'],
    rows: payPeriods.map((p) => [p, ...['employees_paid', 'cost_base', 'cost_allow', 'cost_var', 'cost_lti', 'cost_ben', 'cost_excl', 'comp1_per_head', 'comp2_per_head', 'comp3_per_head', 'comp4_per_head', 'comp5_per_head'].map((id) => val(p, id))]),
  }

  // Headcount of the last HC month by sector, age band and service band
  const atLast = async (dim: string) => {
    const out = await runMonthly(sql, semantic, { metrics: ['headcount'], dims: [dim] })
    return out.rows.filter((r) => r['period'] === lastHc).map((r) => [asCell(r[dimColumn(dim)]), asCell(r[metricColumn('headcount')])] as const)
  }
  t['tbl_headcount_sector'] = { headers: ['Sector', 'Headcount (last period)'], rows: (await atLast('sector')).filter(([k, n]) => k !== null && Number(n ?? 0) > 0).map(([k, n]) => [k, n]) }
  for (const [name, dim, header] of [['tbl_headcount_age', 'age_band', 'Age band'], ['tbl_headcount_service', 'service_band', 'Service band']] as const) {
    const got = new Map(await atLast(dim))
    const bins = semantic.dimensions?.find((d) => d.id === dim)?.bins ?? []
    t[name] = { headers: [header, 'Headcount (last period)'], rows: bins.map((b) => [b.label.en, got.get(b.label.en) ?? 0]) }
  }

  // Per employee annual compensation (timeless dataset)
  const comp = await runMonthly(sql, semantic, { metrics: ['annual_employees', 'annual_comp1', 'annual_comp2', 'annual_comp3', 'annual_comp4', 'annual_comp5'], dims: ['annual_sector'] })
  t['tbl_comp_sector'] = {
    headers: ['Sector', 'Employees', 'COMP 1 annual average', 'COMP 2 annual average', 'COMP 3 annual average', 'COMP 4 annual average', 'COMP 5 annual average'],
    rows: comp.rows.map((r) => [asCell(r[dimColumn('annual_sector')]), ...['annual_employees', 'annual_comp1', 'annual_comp2', 'annual_comp3', 'annual_comp4', 'annual_comp5'].map((id) => asCell(r[metricColumn(id)]))]),
  }
  const bench = await runMonthly(sql, semantic, { metrics: ['annual_employees', 'annual_comp1_p50', 'market_p50', 'compa_ratio'], dims: ['job_code', 'job_title'] })
  t['tbl_benchmark'] = {
    headers: ['Job code', 'Job title', 'Employees', 'COMP 1 P50', 'Market P50', 'Compa-ratio'],
    rows: bench.rows
      .filter((r) => r[dimColumn('job_code')] !== null)
      .map((r) => [asCell(r[dimColumn('job_code')]), asCell(r[dimColumn('job_title')]), ...['annual_employees', 'annual_comp1_p50', 'market_p50', 'compa_ratio'].map((id) => asCell(r[metricColumn(id)]))]),
  }

  // Time comparison: YTD as of the latest HC month vs the same months one year earlier (R29, R30), and the same window for every year
  const compareMetrics: [string, string][] = [
    ['Headcount (end of period)', 'headcount'], ['Hires', 'hires'], ['Leavers', 'leavers'], ['Annualised turnover', 'turnover'],
    ['Annualised voluntary turnover', 'turnover_voluntary'], ['Total COMP 5 cost', 'comp5_cost'], ['Average COMP 3 per head per month', 'comp3_per_head'],
  ]
  const current = monthsOfWindow('ytd', asOf)
  const prior = compareWindow('ytd', asOf, 'sply') ?? []
  t['tbl_ytd_compare'] = {
    headers: ['Metric', 'Current', 'Same period last year', 'Change', 'Change %'],
    rows: compareMetrics.map(([label, id]) => {
      const c = compareValues(win(id, current), win(id, prior), metric(id))
      return [label, c.current, c.prior, c.change, c.changePct]
    }),
  }
  const years = [...new Set(hcPeriods.map((p) => p.slice(0, 4)))].sort()
  t['tbl_ytd_trend'] = {
    headers: ['Year', 'Months', 'Window', 'Headcount (end of period)', 'Hires', 'Leavers', 'Annualised turnover', 'Total COMP 5 cost'],
    rows: trendWindows('ytd', asOf, years).flatMap(({ year, periods: w }) => {
      const hc = win('headcount', w)
      if (hc.months === 0) return []
      return [[year, hc.months, hc.months === w.length ? 'complete' : 'partial', hc.value, win('hires', w).value, win('leavers', w).value, win('turnover', w).value, win('comp5_cost', w).value]]
    }),
  }
  if (opts.tables) {
    const dq = await runDataQuality(sql, semantic, opts.tables, { sampleRows: 0 })
    t['tbl_data_quality'] = { headers: ['Check', 'Status', 'Count'], rows: dq.map((r) => [r.id, r.status, r.count]) }
  }
  return t
}

export interface TableDiff {
  table: string
  message: string
}

/** Oracle tolerance: 0.5 for |value| >= 1000, otherwise 0.0001. Rows are matched by the first column; empty equals null. */
export function compareTables(name: string, got: Table | undefined, expected: { headers: Cell[]; rows: Cell[][] }): TableDiff[] {
  const diffs: TableDiff[] = []
  const bad = (message: string) => diffs.push({ table: name, message })
  if (!got) return [{ table: name, message: 'table was not built' }]
  if (got.headers.length !== expected.headers.length) bad(`column count ${got.headers.length} vs expected ${expected.headers.length}`)
  else if (got.headers.some((h, i) => h !== String(expected.headers[i] ?? ''))) bad(`headers [${got.headers.join(', ')}] vs expected [${expected.headers.join(', ')}]`)
  const key = (r: Cell[]) => String(r[0] ?? '')
  const mine = new Map(got.rows.map((r) => [key(r), r]))
  if (mine.size !== got.rows.length) bad('duplicate first-column keys in the built table')
  if (got.rows.length !== expected.rows.length) bad(`row count ${got.rows.length} vs expected ${expected.rows.length}`)
  for (const e of expected.rows) {
    const g = mine.get(key(e))
    if (!g) {
      bad(`missing row "${key(e)}"`)
      continue
    }
    e.forEach((ev, i) => {
      if (i === 0) return
      const gv = g[i] ?? null
      const ex = ev === '' ? null : ev
      if (ex === null || gv === null) {
        if (ex !== gv) bad(`row "${key(e)}", ${expected.headers[i] ?? i}: ${String(gv)} vs expected ${String(ex)}`)
      } else if (typeof ex === 'number' && typeof gv === 'number') {
        const tol = Math.abs(ex) >= 1000 ? 0.5 : 0.0001
        if (Math.abs(gv - ex) > tol) bad(`row "${key(e)}", ${expected.headers[i] ?? i}: ${gv} vs expected ${ex} (tolerance ${tol})`)
      } else if (String(gv) !== String(ex)) bad(`row "${key(e)}", ${expected.headers[i] ?? i}: ${String(gv)} vs expected ${String(ex)}`)
    })
  }
  return diffs
}
