// Converters between the pipeline's clean tables and the yearly report's data (R26, R27).
// One shape, `YearData`, is the only thing the semantic layer ever reads, in a one-run build, in a monthly YTD run and
// in the dashboard, so a field the sheets cannot carry shows up as a mismatch against the oracle in every path.
import type { Scalar } from '../config/types'
import { byCodePoint, HC_COLUMNS, PERIOD_RE, SOURCE_SEPARATOR, UNKNOWN_GRADE, type HcRow, type PayRow, type YearData } from './contract'

type Row = Record<string, Scalar>
export interface CleanTables {
  hc: readonly Row[]
  pay_items: readonly Row[]
  grade: readonly Row[]
}
export interface BaseTables {
  hc: Row[]
  pay_items: Row[]
  grade: Row[]
}

const text = (v: Scalar | undefined): string => (v === null || v === undefined ? '' : String(v).trim())
const cellValue = (v: Scalar | undefined): Scalar => (v === undefined || v === '' ? null : v)
export const yearOf = (period: string): number => Number(period.slice(0, 4))

export const hcKey = (r: { period: string; employee_id: string; status: string }): string => `${r.period}|${r.employee_id}|${r.status}`
const cmpHc = (a: HcRow, b: HcRow): number => byCodePoint(hcKey(a), hcKey(b))
const cmpPay = (a: PayRow, b: PayRow): number => byCodePoint(`${a.period}|${a.employee_id}`, `${b.period}|${b.employee_id}`)

/** Months of a year's data: the sorted union of the periods of both data sheets (the Months field of Meta). */
export function monthsOf(y: YearData): string[] {
  return [...new Set([...y.hc.map((r) => r.period), ...y.pay.map((r) => r.period)])].sort(byCodePoint)
}

/**
 * Pipeline output to year data, one entry per calendar year (R26). Pay rows are summed per person and month by raw item
 * name and carry the sorted source ids joined by "+"; every HC row gets the grade of its period or "Unknown" (R21).
 */
export function buildYearData(t: CleanTables): YearData[] {
  const grade = new Map<string, string>()
  for (const g of t.grade) {
    const k = `${text(g['period'])}|${text(g['employee_id'])}`
    const v = text(g['grade'])
    if (v !== '' && !grade.has(k)) grade.set(k, v)
  }
  const byYear = new Map<number, { hc: HcRow[]; pay: Map<string, { period: string; employee_id: string; sources: Set<string>; items: Record<string, number> }> }>()
  const slot = (period: string) => {
    if (!PERIOD_RE.test(period)) throw new Error(`Bad period "${period}" in the clean tables`)
    let s = byYear.get(yearOf(period))
    if (!s) byYear.set(yearOf(period), (s = { hc: [], pay: new Map() }))
    return s
  }
  for (const r of t.hc) {
    const period = text(r['period'])
    const row: Row = {}
    for (const [, field] of HC_COLUMNS) row[field] = cellValue(r[field])
    row['period'] = period
    row['employee_id'] = text(r['employee_id'])
    row['status'] = text(r['status'])
    slot(period).hc.push({ ...row, grade: grade.get(`${period}|${row['employee_id'] as string}`) ?? UNKNOWN_GRADE } as HcRow)
  }
  for (const r of t.pay_items) {
    const period = text(r['period'])
    const employee = text(r['employee_id'])
    const s = slot(period)
    const k = `${period}|${employee}`
    let p = s.pay.get(k)
    if (!p) s.pay.set(k, (p = { period, employee_id: employee, sources: new Set(), items: {} }))
    p.sources.add(text(r['source']))
    const item = text(r['raw_item'])
    p.items[item] = (p.items[item] ?? 0) + Number(r['amount'] ?? 0)
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, s]) => ({
      year,
      hc: s.hc.sort(cmpHc),
      pay: [...s.pay.values()]
        .map((p): PayRow => ({ period: p.period, employee_id: p.employee_id, sources: [...p.sources].sort(byCodePoint).join(SOURCE_SEPARATOR), items: p.items }))
        .sort(cmpPay),
    }))
}

/**
 * Year data to the base tables the semantic layer reads. `grade` is rebuilt per period and employee (the HC key includes
 * the status, so one person can have two HC rows in a month). A pay row's `source` is the "+" list of the month; the
 * double payroll rule tests membership in that list.
 */
export function toBaseTables(years: readonly YearData[]): BaseTables {
  const hc: Row[] = []
  const grade = new Map<string, Row>()
  const pay: Row[] = []
  for (const y of years) {
    for (const r of y.hc) {
      const { grade: g, ...rest } = r
      hc.push(rest)
      const k = `${r.period}|${r.employee_id}`
      if (!grade.has(k)) grade.set(k, { period: r.period, employee_id: r.employee_id, grade: g })
    }
    for (const p of y.pay) {
      for (const item of Object.keys(p.items).sort(byCodePoint)) {
        pay.push({ period: p.period, employee_id: p.employee_id, source: p.sources, raw_item: item, amount: p.items[item] ?? 0 })
      }
    }
  }
  return { hc, pay_items: pay, grade: [...grade.values()] }
}
