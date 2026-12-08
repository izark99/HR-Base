// Cell value parsers of the pipeline. Pure functions, no DOM, no time-zone dependence.
export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string }
const good = <T>(value: T): Parsed<T> => ({ ok: true, value })
const bad = (reason: string): Parsed<never> => ({ ok: false, reason })
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
const shown = (v: unknown) => `"${typeof v === 'string' ? v : String(v)}"`
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** R7: numbers as they are (rounded to whole units); text with ".", "," or spaces as thousands separators; "(x)" and "-x" are negative. */
export function parseAmount(v: unknown): Parsed<number | null> {
  if (isEmpty(v)) return good(null)
  if (typeof v === 'number') return Number.isFinite(v) ? good(Math.round(v)) : bad(`not an amount: ${shown(v)}`)
  if (typeof v !== 'string') return bad(`not an amount: ${shown(v)}`)
  const s = v.trim()
  if (!/^\(?-?[\d.,\s]+\)?$/.test(s) || !/\d/.test(s)) return bad(`not an amount: ${shown(s)}`)
  const n = Number(s.replace(/\D/g, ''))
  return good(s.startsWith('(') || s.startsWith('-') ? -n : n)
}

export function parseNumber(v: unknown): Parsed<number | null> {
  if (isEmpty(v)) return good(null)
  if (typeof v === 'number') return Number.isFinite(v) ? good(v) : bad(`not a number: ${shown(v)}`)
  const s = String(v).trim()
  return /^-?\d+(\.\d+)?$/.test(s) ? good(Number(s)) : bad(`not a number: ${shown(s)}`)
}

export function parseInteger(v: unknown): Parsed<number | null> {
  const r = parseNumber(v)
  if (!r.ok || r.value === null) return r
  return Number.isInteger(r.value) ? r : bad(`not an integer: ${shown(v)}`)
}

const TRUE = new Set(['true', 'yes', 'y', '1', 'x', 'có'])
const FALSE = new Set(['false', 'no', 'n', '0', 'không'])
export function parseBoolean(v: unknown): Parsed<boolean | null> {
  if (isEmpty(v)) return good(null)
  const s = String(v).trim().toLowerCase()
  if (TRUE.has(s)) return good(true)
  if (FALSE.has(s)) return good(false)
  return bad(`not a yes/no value: ${shown(v)}`)
}

const iso = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`
function realDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? iso(y, m, d) : null
}

/**
 * R19: Excel date cells (Date objects or serial numbers) and dd/mm/yyyy text; ISO text is accepted too.
 * A Date cell holds the calendar day in local time (SheetJS), so the day is read with local getters after a 10 minute drift tolerance. Never use toISOString(): it shifts the day by one east of UTC (Vietnam is UTC+7).
 */
const DRIFT_MS = 10 * 60 * 1000

export function parseDate(v: unknown): Parsed<string | null> {
  if (isEmpty(v)) return good(null)
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return bad('not a date: invalid date')
    // SheetJS can land a few minutes off local midnight (historic zone offsets), so shift by a small tolerance and
    // keep the local calendar day. A real afternoon time must stay on its own day.
    const d = new Date(v.getTime() + DRIFT_MS)
    return good(iso(d.getFullYear(), d.getMonth() + 1, d.getDate()))
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 1 || v >= 2958466) return bad(`not a date: ${shown(v)}`)
    const d = new Date(Date.UTC(1899, 11, 30 + Math.floor(v)))
    return good(iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()))
  }
  const s = String(v).trim()
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  const r = dmy ? realDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1])) : ymd ? realDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3])) : null
  return r ? good(r) : bad(`not a date: ${shown(s)}`)
}

/** Text is trimmed; dates become ISO text; whole numbers lose any ".0". */
export function parseText(v: unknown): Parsed<string> {
  if (v === null || v === undefined) return good('')
  if (v instanceof Date) {
    const r = parseDate(v)
    return r.ok && r.value ? good(r.value) : good('')
  }
  return good(String(v).trim())
}
