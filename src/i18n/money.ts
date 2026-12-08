import type { Lang } from './i18n'

export const MONEY_UNITS = ['dong', 'thousand', 'million', 'billion'] as const
export type MoneyUnit = (typeof MONEY_UNITS)[number]

const DIVISOR: Record<MoneyUnit, number> = { dong: 1, thousand: 1e3, million: 1e6, billion: 1e9 }
const DEFAULT_DECIMALS: Record<MoneyUnit, number> = { dong: 0, thousand: 0, million: 1, billion: 2 }
const UNIT_LABEL: Record<MoneyUnit, Record<Lang, string>> = {
  dong: { vi: 'đồng', en: 'VND' },
  thousand: { vi: 'nghìn đồng', en: 'thousand VND' },
  million: { vi: 'triệu đồng', en: 'million VND' },
  billion: { vi: 'tỷ đồng', en: 'billion VND' },
}
const LOCALE: Record<Lang, string> = { vi: 'vi-VN', en: 'en-US' }
export const EMPTY = '–'

export const moneyUnitLabel = (unit: MoneyUnit, lang: Lang) => UNIT_LABEL[unit][lang]

function num(value: number, decimals: number, lang: Lang) {
  return new Intl.NumberFormat(LOCALE[lang], { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value)
}

/** Format an amount stored in dong for display in the chosen unit. */
export function formatMoney(value: number | null | undefined, unit: MoneyUnit, lang: Lang, opts: { decimals?: number } = {}) {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY
  return num(value / DIVISOR[unit], opts.decimals ?? DEFAULT_DECIMALS[unit], lang)
}

export interface ValueFormat {
  kind: 'number' | 'percent' | 'money'
  decimals?: number
}
export interface FormatContext {
  lang: Lang
  unit: MoneyUnit
}

/** Format a metric value by its configured format. Percent values are ratios (0.05 = 5%). */
export function formatValue(value: number | null | undefined, format: ValueFormat, ctx: FormatContext) {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY
  if (format.kind === 'money') return formatMoney(value, ctx.unit, ctx.lang, format.decimals === undefined ? {} : { decimals: format.decimals })
  if (format.kind === 'percent') return num(value * 100, format.decimals ?? 1, ctx.lang) + '%'
  return num(value, format.decimals ?? 0, ctx.lang)
}
