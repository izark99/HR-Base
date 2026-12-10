// Card data for the dashboard (T4.2): pure functions from the monthly series (semantic/metrics.ts runMonthly) and the
// time state to what a card shows. No DuckDB and no React here, so the numbers are checked against the oracle in Node.
import type { DashboardCard, Metric, SemanticConfig } from '../config/types'
import type { Lang } from '../i18n/i18n'
import { dimColumn } from '../semantic/metrics'
import { metricRefs } from '../semantic/rules'
import {
  addMonths, compareValues, compareWindow, groupSeries, monthsOfWindow, trendWindows, windowValue,
  type ByPeriod, type Compare, type Comparison, type View, type WindowValue,
} from '../semantic/windows'

export interface TimeState {
  asOf: string
  view: View
  compare: Compare
}
export type MetricInfo = { id: string; label: string; format: Metric['format']; higherIsBetter: boolean; behaviour: Metric['time_behaviour'] }
export interface MatrixSeries {
  id: string
  name: string
  values: (number | null)[]
  axis: 0 | 1
  format: Metric['format']
}
export interface Matrix {
  /** `period`: YYYY-MM, `quarter`: YYYY-Qn, `year`: YYYY, `label`: a dimension value. */
  categoryKind: 'period' | 'quarter' | 'year' | 'label'
  categories: string[]
  /** Per category: false when a year or quarter window is only partly loaded (year grain). */
  complete: boolean[]
  series: MatrixSeries[]
}
export type CardData =
  | { kind: 'kpi'; metric: MetricInfo; value: number | null; comparison: Comparison | null; window: WindowValue; priorMonths: string[] | null; spark: (number | null)[] }
  | { kind: 'chart'; chart: NonNullable<DashboardCard['chart']>; matrix: Matrix }
  | { kind: 'table'; matrix: Matrix }
  | { kind: 'text' }

const OTHERS = { vi: 'Khác', en: 'Others' }
import { UNKNOWN_LABEL } from './../semantic/metrics'
const UNKNOWN = UNKNOWN_LABEL

export const cardMetrics = (c: DashboardCard): string[] => (c.metrics && c.metrics.length > 0 ? c.metrics : c.metric ? [c.metric] : [])
export const cardDims = (c: DashboardCard): string[] => [c.dimension, c.series].filter((x): x is string => x !== undefined)

/** What the card needs from the monthly query; text cards need nothing. */
export function cardQuery(c: DashboardCard): { metrics: string[]; dims: string[] } | null {
  if (c.type === 'text') return null
  const metrics = [...new Set([...cardMetrics(c), ...(c.secondary ?? [])])]
  return metrics.length === 0 ? null : { metrics, dims: cardDims(c) }
}
export const queryKey = (q: { metrics: string[]; dims: string[] }): string => `${[...q.metrics].sort().join(',')}|${q.dims.join(',')}`

const info = (m: Metric, lang: Lang): MetricInfo => ({ id: m.id, label: m.label[lang], format: m.format, higherIsBetter: m.higher_is_better, behaviour: m.time_behaviour })
const quarterOf = (p: string): string => `${p.slice(0, 4)}-Q${Math.floor((Number(p.slice(5, 7)) - 1) / 3) + 1}`

interface Cat {
  key: string
  periods: string[]
  complete?: boolean
}

/** Time categories of a card without a category dimension: months, quarters or years of the current window. */
function timeCategories(grain: DashboardCard['grain'], time: TimeState, loadedYears: string[]): { kind: Matrix['categoryKind']; cats: Cat[] } {
  const window = monthsOfWindow(time.view, time.asOf)
  if (grain === 'year') return { kind: 'year', cats: trendWindows(time.view, time.asOf, loadedYears).map((w) => ({ key: w.year, periods: w.periods })) }
  if (grain === 'quarter') {
    const by = new Map<string, string[]>()
    for (const p of window) by.set(quarterOf(p), [...(by.get(quarterOf(p)) ?? []), p])
    return { kind: 'quarter', cats: [...by.entries()].map(([key, periods]) => ({ key, periods })) }
  }
  return { kind: 'period', cats: window.map((p) => ({ key: p, periods: [p] })) }
}

export interface ComputeInput {
  card: DashboardCard
  semantic: SemanticConfig
  rows: readonly Record<string, unknown>[]
  time: TimeState
  lang: Lang
  /** Every month with data in the library, sorted. */
  loadedMonths: readonly string[]
}

const metricMap = (s: SemanticConfig) => new Map((s.metrics ?? []).map((m) => [m.id, m]))

function dimOrder(s: SemanticConfig, dimId: string, lang: Lang): string[] | null {
  const d = s.dimensions?.find((x) => x.id === dimId)
  if (!d) return null
  if (d.bins && d.bins.length > 0) return d.bins.map((b) => b.label[lang])
  return d.sort && d.sort.length > 0 ? d.sort : null
}
const labelOf = (v: unknown): string => (v === null || v === undefined || v === '' ? UNKNOWN : String(v))

function sortLabels(values: string[], order: string[] | null): string[] {
  const rank = (v: string) => {
    const i = order ? order.indexOf(v) : -1
    return i >= 0 ? i : order ? order.length : 0
  }
  return [...values].sort((a, b) => (a === UNKNOWN ? 1 : b === UNKNOWN ? -1 : rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0)))
}

/** The values a card plots: categories x series, each cell a window value (R29). */
export function computeMatrix({ card, semantic, rows, time, lang, loadedMonths }: ComputeInput): Matrix {
  const all = metricMap(semantic)
  const metricOf = (id: string): Metric => {
    const m = all.get(id)
    if (!m) throw new Error(`Metric "${id}" is not in the config`)
    return m
  }
  const primary = cardMetrics(card)
  const secondary = card.secondary ?? []
  const dimCols = cardDims(card).map(dimColumn)
  const groups = groupSeries(rows, dimCols)
  const window = monthsOfWindow(time.view, time.asOf)
  const loadedYears = [...new Set(loadedMonths.map((p) => p.slice(0, 4)))].sort()
  const cell = (byPeriod: ByPeriod, id: string, periods: readonly string[]): WindowValue => windowValue(metricOf(id), all, byPeriod, periods)
  const fmtOf = (id: string) => metricOf(id).format
  const nameOf = (id: string) => metricOf(id).label[lang]

  // 1. categories: a dimension, or time
  const catDim = card.dimension
  const serDim = card.series
  let kind: Matrix['categoryKind']
  let cats: Cat[]
  if (catDim) {
    kind = 'label'
    const labels = new Set(groups.map((g) => labelOf(g.key[dimColumn(catDim)])))
    cats = sortLabels([...labels], dimOrder(semantic, catDim, lang)).map((key) => ({ key, periods: window }))
  } else {
    const t = timeCategories(card.grain, time, loadedYears)
    kind = t.kind
    cats = t.cats
  }
  const find = (cat: string, ser: string | null): ByPeriod => {
    const g = groups.find(
      (x) => (!catDim || labelOf(x.key[dimColumn(catDim)]) === cat) && (!serDim || ser === null || labelOf(x.key[dimColumn(serDim)]) === ser),
    )
    return g?.byPeriod ?? new Map()
  }
  const complete: boolean[] = []
  const valueAt = (cat: Cat, byPeriod: ByPeriod, id: string): number | null => {
    const v = cell(byPeriod, id, cat.periods)
    return v.value
  }

  // 2. series: the metrics, or the values of the series dimension for the first metric
  let series: MatrixSeries[]
  if (serDim) {
    const id = primary[0]
    if (!id) throw new Error(`Card ${card.id} has no metric`)
    const labels = sortLabels([...new Set(groups.map((g) => labelOf(g.key[dimColumn(serDim)])))], dimOrder(semantic, serDim, lang))
    series = labels.map((s) => ({ id: s, name: s, axis: 0, format: fmtOf(id), values: cats.map((c) => valueAt(c, find(c.key, s), id)) }))
  } else {
    series = [...primary.map((id) => [id, 0] as const), ...secondary.map((id) => [id, 1] as const)].map(([id, axis]) => ({
      id, name: nameOf(id), axis, format: fmtOf(id), values: cats.map((c) => valueAt(c, find(c.key, null), id)),
    }))
  }
  for (const c of cats) {
    const first = primary[0] ?? secondary[0]
    complete.push(c.complete ?? (first ? cell(find(c.key, serDim ? (series[0]?.id ?? null) : null), first, c.periods).complete : true))
  }

  let out: Matrix = { categoryKind: kind, categories: cats.map((c) => c.key), complete, series }
  if (kind === 'label') out = sortAndTrim(out, card, semantic, lang)
  return out
}

/** Sort by value and keep the top N; the rest become "Others" only when the metric adds up across groups (flow or stock counts). */
function sortAndTrim(m: Matrix, card: DashboardCard, semantic: SemanticConfig, lang: Lang): Matrix {
  const first = m.series[0]
  if (!first || (!card.sort && !card.top_n)) return m
  const idx = m.categories.map((_, i) => i)
  const sort = card.sort ?? (card.top_n ? 'value_desc' : 'dimension')
  if (sort !== 'dimension') {
    const dir = sort === 'value_desc' ? -1 : 1
    idx.sort((a, b) => dir * ((first.values[a] ?? -Infinity) - (first.values[b] ?? -Infinity)) || a - b)
  }
  let keep = idx
  let rest: number[] = []
  if (card.top_n && idx.length > card.top_n) {
    keep = idx.slice(0, card.top_n)
    rest = idx.slice(card.top_n)
  }
  const additive = (id: string | undefined) => {
    const agg = semantic.metrics?.find((x) => x.id === id)?.form?.aggregation
    return agg === 'count' || agg === 'count_distinct' || agg === 'sum'
  }
  // With a series dimension every series is the first metric; otherwise each series is its own metric
  const idOf = (s: MatrixSeries) => (card.series ? cardMetrics(card)[0] : s.id)
  const addOthers = rest.length > 0 && m.series.every((s) => additive(idOf(s)))
  const pick = <T,>(arr: T[]): T[] => keep.map((i) => arr[i] as T)
  const series = m.series.map((s) => {
    const values = pick(s.values)
    if (addOthers) values.push(rest.reduce((sum, i) => sum + (s.values[i] ?? 0), 0))
    return { ...s, values }
  })
  const categories = pick(m.categories)
  const complete = pick(m.complete)
  if (addOthers) {
    categories.push(OTHERS[lang])
    complete.push(true)
  }
  return { ...m, categories, complete, series }
}

export function computeCard(input: ComputeInput): CardData {
  const { card, semantic, rows, time } = input
  if (card.type === 'text') return { kind: 'text' }
  if (card.type === 'table') return { kind: 'table', matrix: computeMatrix(input) }
  if (card.type === 'chart') return { kind: 'chart', chart: card.chart ?? 'bar', matrix: computeMatrix(input) }
  const id = cardMetrics(card)[0]
  const metric = semantic.metrics?.find((m) => m.id === id)
  if (!metric) throw new Error(`Metric "${id ?? ''}" is not in the config`)
  const all = metricMap(semantic)
  const byPeriod = groupSeries(rows, [])[0]?.byPeriod ?? new Map()
  const current = windowValue(metric, all, byPeriod, monthsOfWindow(time.view, time.asOf))
  const mode = card.comparison ?? time.compare
  const priorMonths = compareWindow(time.view, time.asOf, mode)
  const comparison = priorMonths ? compareValues(current, windowValue(metric, all, byPeriod, priorMonths), metric) : null
  const spark = card.sparkline ? Array.from({ length: 12 }, (_, i) => addMonths(time.asOf, i - 11)).map((p) => windowValue(metric, all, byPeriod, [p]).value) : []
  return { kind: 'kpi', metric: info(metric, input.lang), value: current.value, comparison, window: current, priorMonths, spark }
}

/** Datasets a metric reads, through the metrics it is built from. */
export function metricDatasets(semantic: SemanticConfig, id: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>()
  const m = semantic.metrics?.find((x) => x.id === id)
  if (!m || seen.has(id)) return out
  seen.add(id)
  if (m.form?.dataset) out.add(m.form.dataset)
  for (const r of metricRefs(m)) for (const d of metricDatasets(semantic, r.metric, seen)) out.add(d)
  return out
}

/** Active filters that do not reach a card: none of its metrics reads the filter dimension's dataset. */
export function unfilteredBy(card: DashboardCard, semantic: SemanticConfig, active: readonly { dim: string }[]): string[] {
  if (card.type === 'text') return []
  const ids = [...cardMetrics(card), ...(card.secondary ?? [])]
  const datasets = new Set(ids.flatMap((id) => [...metricDatasets(semantic, id)]))
  return active.filter((f) => !datasets.has(semantic.dimensions?.find((d) => d.id === f.dim)?.dataset ?? '')).map((f) => f.dim)
}
