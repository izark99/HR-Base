// ECharts option builder (T4.2): a pure function from card data and a palette to a plain option object, so the rules of
// DESIGN.md "Chart card" are unit-tested without a browser. Colours are never written here: the palette comes from the
// design tokens (read with getComputedStyle at render time), so a theme change only needs a new palette.
import { formatValue, type FormatContext } from '../i18n/money'
import type { DashboardCard } from '../config/types'
import type { Matrix } from './compute'

export interface Palette {
  /** --chart-1 .. --chart-5 in order. Status colours are never part of it. */
  series: string[]
  text: string
  muted: string
  line: string
  surface: string
}

const FONT = 12
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LEGEND_ROW = 20
const LEGEND_GAP = 12

/** Smallest of 1, 2, 2.5, 5 x 10^n that is at least `v` (0 gives 1). */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1
  const exp = Math.floor(Math.log10(v))
  const base = 10 ** exp
  for (const m of [1, 2, 2.5, 5, 10]) if (m * base >= v - v * 1e-12) return m * base
  return 10 * base
}

export const monthLabel = (period: string, withYear: boolean): string => `${MONTHS[Number(period.slice(5, 7)) - 1] ?? period}${withYear ? ` ${period.slice(2, 4)}` : ''}`

/** How many legend rows the names need at this card width (about 7 px per character at 12 px, plus marker and gap). */
export function legendRows(names: readonly string[], width: number): number {
  let rows = 1
  let used = 0
  for (const n of names) {
    const w = n.length * 7 + 38
    if (used > 0 && used + w > width) {
      rows++
      used = 0
    }
    used += w
  }
  return rows
}

function categoryLabels(m: Matrix): string[] {
  if (m.categoryKind === 'period') {
    const years = new Set(m.categories.map((c) => c.slice(0, 4)))
    return m.categories.map((c) => monthLabel(c, years.size > 1))
  }
  if (m.categoryKind === 'year') return m.categories.map((c, i) => (m.complete[i] === false ? `${c}*` : c))
  return m.categories
}

const text = (color: string) => ({ color, fontSize: FONT })

export interface OptionInput {
  chart: NonNullable<DashboardCard['chart']>
  matrix: Matrix
  palette: Palette
  fmt: FormatContext
  /** Card width in px, used for the legend height. */
  width: number
}

export function buildOption({ chart, matrix, palette, fmt, width }: OptionInput): Record<string, unknown> {
  const { series } = matrix
  const colors = (chart === 'donut' ? matrix.categories : series).map((_, i) => palette.series[i % palette.series.length] ?? palette.series[0])
  const labels = categoryLabels(matrix)
  const showLegend = chart === 'donut' ? false : series.length > 1
  const rows = showLegend ? legendRows(series.map((s) => s.name), width) : 0
  const legendHeight = showLegend ? rows * LEGEND_ROW + LEGEND_GAP : 0
  const base = {
    animation: false,
    color: colors,
    textStyle: text(palette.text),
    tooltip: {
      trigger: chart === 'donut' ? 'item' : 'axis',
      backgroundColor: palette.surface,
      borderColor: palette.line,
      textStyle: text(palette.text),
    },
    ...(showLegend ? { legend: { top: 0, left: 0, itemGap: 16, itemWidth: 12, itemHeight: 12, icon: 'roundRect', textStyle: text(palette.text), data: series.map((s) => s.name) } } : {}),
  }

  if (chart === 'donut') {
    const s = series[0]
    return {
      ...base,
      series: [{
        type: 'pie', radius: ['55%', '80%'], center: ['50%', '52%'],
        label: { show: true, formatter: '{b}', ...text(palette.text) }, labelLine: { lineStyle: { color: palette.line } },
        itemStyle: { borderColor: palette.surface, borderWidth: 2 },
        data: matrix.categories.map((c, i) => ({ name: c, value: s?.values[i] ?? 0 })),
      }],
    }
  }

  const horizontal = chart === 'horizontal'
  const axisFormat = (axis: 0 | 1) => {
    const f = series.find((s) => s.axis === axis)?.format ?? series[0]?.format ?? { kind: 'number' as const }
    return (v: number) => formatValue(v, f, fmt)
  }
  const valueAxis = (axis: 0 | 1) => {
    const vals = series.filter((s) => s.axis === axis).flatMap((s) => s.values.filter((v): v is number => v !== null))
    // A stack adds up, so its end is the largest column total
    const stacked = chart === 'stacked'
    const top = stacked
      ? Math.max(0, ...matrix.categories.map((_, i) => series.filter((s) => s.axis === axis).reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0)))
      : Math.max(0, ...vals)
    const low = Math.min(0, ...vals)
    const max = niceMax(top)
    const min = low < 0 ? -niceMax(-low) : 0
    return {
      type: 'value', min, max, interval: (max - min) / 2, position: axis === 1 ? (horizontal ? 'top' : 'right') : undefined,
      axisLabel: { ...text(palette.muted), formatter: axisFormat(axis) },
      axisLine: { show: false }, axisTick: { show: false },
      splitLine: { show: axis === 0, lineStyle: { color: palette.line } },
    }
  }
  const category = {
    type: 'category', data: labels, ...(horizontal ? { inverse: true } : {}),
    axisLabel: { ...text(palette.muted), interval: 'auto', hideOverlap: true },
    axisLine: { lineStyle: { color: palette.line } }, axisTick: { show: false },
  }
  const dual = chart === 'combo' && series.some((s) => s.axis === 1)
  const drawn = series.map((s, i) => {
    const common = { name: s.name, data: s.values, yAxisIndex: dual ? s.axis : 0 }
    if (chart === 'combo') return s.axis === 1 ? { ...common, type: 'line', symbol: 'circle', symbolSize: 6, lineStyle: { width: 2.5 } } : { ...common, type: 'bar', barMaxWidth: 32 }
    if (chart === 'line') return { ...common, type: 'line', symbol: 'circle', symbolSize: 6, lineStyle: { width: 2.5 } }
    if (chart === 'area') return { ...common, type: 'line', symbol: 'none', lineStyle: { width: 2 }, areaStyle: { opacity: 0.18, color: palette.series[i % palette.series.length] } }
    return { ...common, type: 'bar', barMaxWidth: 32, ...(chart === 'stacked' ? { stack: 'total' } : {}) }
  })
  return {
    ...base,
    grid: { top: legendHeight + 12, left: 8, right: 8, bottom: 4, containLabel: true },
    ...(horizontal ? { yAxis: category, xAxis: valueAxis(0) } : { xAxis: category, yAxis: dual ? [valueAxis(0), valueAxis(1)] : valueAxis(0) }),
    series: drawn,
  }
}
