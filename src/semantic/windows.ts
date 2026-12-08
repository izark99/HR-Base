// Time windows over the monthly series (T2.4, rules R29 and R30). Pure functions, no DuckDB.
//
// The monthly series (metrics.ts) is computed over ALL loaded months first, so a January window can use December of
// the year before. Here a window is just a list of months; a month without data is simply absent from the series.
import type { Metric } from '../config/types'

export type View = 'month' | 'qtd' | 'ytd' | '12m' | 'year'
export type Compare = 'sply' | 'previous' | 'none'
/** One metric's values by period, e.g. { '2025-01': { headcount: 61 } }. A missing period means no data. */
export type ByPeriod = Map<string, Record<string, number | null>>

export interface WindowValue {
  value: number | null
  /** Months of the window in which the metric has data. */
  months: number
  /** Calendar months the window covers. */
  expected: number
  /** True when every month of the window has data. Partial windows are never compared. */
  complete: boolean
}
export interface Comparison {
  current: number | null
  prior: number | null
  change: number | null
  /** Empty for rates (they show a point difference), for a zero prior and for no prior. */
  changePct: number | null
}

const parse = (p: string): [number, number] => [Number(p.slice(0, 4)), Number(p.slice(5, 7))]
const fmt = (y: number, m: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`

export function addMonths(period: string, n: number): string {
  const [y, m] = parse(period)
  const idx = y * 12 + (m - 1) + n
  return fmt(Math.floor(idx / 12), (idx % 12) + 1)
}
const range = (from: string, to: string): string[] => {
  const out: string[] = []
  for (let p = from; p <= to; p = addMonths(p, 1)) out.push(p)
  return out
}

/** The calendar months of a view as of a month ('as_of' means the month itself). */
export function monthsOfWindow(view: View | 'as_of', asOf: string): string[] {
  const [y, m] = parse(asOf)
  switch (view) {
    case 'month':
    case 'as_of':
      return [asOf]
    case 'qtd':
      return range(fmt(y, Math.floor((m - 1) / 3) * 3 + 1), asOf)
    case 'ytd':
      return range(fmt(y, 1), asOf)
    case '12m':
      return range(addMonths(asOf, -11), asOf)
    case 'year':
      return range(fmt(y, 1), fmt(y, 12))
  }
}

/** The window to compare with: the same months one year earlier, or the window of equal length right before. */
export function compareWindow(view: View | 'as_of', asOf: string, mode: Compare): string[] | null {
  if (mode === 'none') return null
  const months = monthsOfWindow(view, asOf)
  if (mode === 'sply') return months.map((p) => addMonths(p, -12))
  const first = months[0] ?? asOf
  return range(addMonths(first, -months.length), addMonths(first, -1))
}

export function asOfInYear(asOf: string, year: string): string {
  return `${year}${asOf.slice(4)}`
}

/** The same window for every year (the "year to date, N years" table). */
export function trendWindows(view: View | 'as_of', asOf: string, years: string[]): { year: string; periods: string[] }[] {
  return years.map((year) => ({ year, periods: monthsOfWindow(view, asOfInYear(asOf, year)) }))
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

/** The value of a metric over the months of a window, by its time behaviour. */
export function windowValue(metric: Metric, all: ReadonlyMap<string, Metric>, byPeriod: ByPeriod, periods: readonly string[]): WindowValue {
  const expected = periods.length
  const result = (value: number | null, months: number): WindowValue => ({ value, months, expected, complete: months === expected && expected > 0 })
  const at = (p: string, id: string) => num(byPeriod.get(p)?.[id])
  const form = metric.form
  const isRatio = form?.aggregation === 'ratio'

  if (isRatio && (metric.time_behaviour === 'rate' || metric.time_behaviour === 'average')) {
    const n = form.numerator ?? ''
    const d = form.denominator ?? ''
    if (!all.has(n) || !all.has(d)) return result(null, 0)
    // Months count when the denominator has data; the numerator of such a month counts as 0 when it has none
    const used = periods.filter((p) => at(p, d) !== null)
    if (used.length === 0) return result(null, 0)
    const sumNum = used.reduce((s, p) => s + (at(p, n) ?? 0), 0)
    const sumDen = used.reduce((s, p) => s + (at(p, d) ?? 0), 0)
    if (metric.time_behaviour === 'average') return result(sumDen === 0 ? 0 : sumNum / sumDen, used.length)
    const meanDen = sumDen / used.length
    return result(meanDen === 0 ? 0 : ((sumNum / meanDen) * 12) / used.length, used.length)
  }

  const present = periods.filter((p) => at(p, metric.id) !== null)
  if (present.length === 0) return result(null, 0)
  if (metric.time_behaviour === 'stock') return result(at(present[present.length - 1] ?? '', metric.id), present.length)
  return result(present.reduce((s, p) => s + (at(p, metric.id) ?? 0), 0), present.length)
}

/** Current vs prior (R30). A prior window that is not complete is not compared. */
export function compareValues(current: WindowValue, prior: WindowValue | null, metric: Metric): Comparison {
  const p = prior?.complete ? prior.value : null
  const c = current.value
  const change = p !== null && c !== null ? c - p : null
  const isRate = metric.time_behaviour === 'rate'
  const changePct = change === null || p === 0 || p === null || isRate ? null : change / p
  return { current: c, prior: p, change, changePct }
}

export interface Group {
  /** Dimension column values of the group, e.g. { d_dept: 'IT' }; empty when not grouped. */
  key: Record<string, unknown>
  byPeriod: ByPeriod
}

/** Splits monthly rows (period + dimension columns + `m_<id>` columns) into one series per dimension group. */
export function groupSeries(rows: readonly Record<string, unknown>[], dimColumns: readonly string[]): Group[] {
  const groups = new Map<string, Group>()
  for (const r of rows) {
    const key = Object.fromEntries(dimColumns.map((c) => [c, r[c] ?? null]))
    const id = JSON.stringify(dimColumns.map((c) => key[c]))
    let g = groups.get(id)
    if (!g) {
      g = { key, byPeriod: new Map() }
      groups.set(id, g)
    }
    const period = r['period']
    if (typeof period !== 'string') continue
    const values: Record<string, number | null> = {}
    for (const [col, v] of Object.entries(r)) if (col.startsWith('m_')) values[col.slice(2)] = num(v)
    g.byPeriod.set(period, values)
  }
  return [...groups.values()]
}
