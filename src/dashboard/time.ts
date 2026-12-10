// Words and defaults for the dashboard's time controls (DESIGN "Dashboard time controls"). Pure.
import type { DashboardConfig, Metric } from '../config/types'
import type { Lang } from '../i18n/i18n'
import { formatValue, type FormatContext } from '../i18n/money'
import type { Comparison } from '../semantic/windows'
import type { TimeState } from './compute'

const EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthName = (period: string, lang: Lang): string => {
  const m = Number(period.slice(5, 7))
  return lang === 'vi' ? `T${m}` : (EN[m - 1] ?? period)
}

/** "Sep 2025", "Jan–Sep 2025", "Nov 2024–Jan 2025"; a whole calendar year is just "2024". */
export function windowWords(months: readonly string[], lang: Lang): string {
  const first = months[0]
  const last = months.at(-1)
  if (!first || !last) return ''
  if (first === last) return `${monthName(first, lang)} ${first.slice(0, 4)}`
  if (first.slice(0, 4) === last.slice(0, 4)) {
    if (first.slice(5) === '01' && last.slice(5) === '12') return first.slice(0, 4)
    return `${monthName(first, lang)}–${monthName(last, lang)} ${first.slice(0, 4)}`
  }
  return `${monthName(first, lang)} ${first.slice(0, 4)}–${monthName(last, lang)} ${last.slice(0, 4)}`
}

/** As of the latest loaded month, with the view and comparison the dashboard config names. */
export function defaultTime(months: readonly string[], defaults: DashboardConfig['time_defaults']): TimeState | null {
  const asOf = months.at(-1)
  if (!asOf) return null
  const w = defaults?.window
  return { asOf, view: w === undefined ? 'ytd' : w === 'as_of' ? 'month' : w, compare: defaults?.compare ?? 'sply' }
}

const WORDS = { vi: { vs: 'so với', above: 'cao hơn', below: 'thấp hơn', pt: 'điểm' }, en: { vs: 'vs', above: 'above', below: 'below', pt: 'pt' } }

/** KPI caption: "+3 vs Sep 2024", "0.8 pt below Jan–Sep 2024". Empty when there is nothing to compare. */
export function captionOf(c: Pick<Comparison, 'change' | 'changePct'>, format: Metric['format'], prior: readonly string[], f: FormatContext): string {
  if (c.change === null) return ''
  const w = WORDS[f.lang]
  const where = windowWords(prior, f.lang)
  if (format.kind === 'percent') {
    const dir = c.change < 0 ? w.below : w.above
    return `${formatValue(Math.abs(c.change * 100), { kind: 'number', decimals: format.decimals ?? 1 }, f)} ${w.pt} ${dir} ${where}`
  }
  const sign = c.change > 0 ? '+' : c.change < 0 ? '−' : ''
  const pct = c.changePct === null ? '' : ` (${c.changePct > 0 ? '+' : c.changePct < 0 ? '−' : ''}${formatValue(Math.abs(c.changePct * 100), { kind: 'number', decimals: 1 }, f)}%)`
  return `${sign}${formatValue(Math.abs(c.change), format, f)}${format.kind === 'money' ? pct : ''} ${w.vs} ${where}`
}
