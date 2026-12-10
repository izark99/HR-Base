// Reads a yearly report (TEST_RULES R27) back into `YearData`. It looks only at the data sheets and Meta, finds each
// table by its header row (the first cell "Key" or "Field") and refuses anything without a valid Meta table.
import type { Scalar } from '../config/types'
import type { SheetData } from '../workers/data-core'
import {
  byCodePoint, GRADE_HEADER, HC_COLUMNS, META_FIELDS, PAY_FIXED_HEADERS, PERIOD_RE, REPORT_FORMAT, REPORT_SCHEMA_VERSION, ReportFormatError, SHEET, UNKNOWN_GRADE,
  type HcRow, type PayRow, type YearData,
} from './contract'
import { hcKey, monthsOf, yearOf } from './year-data'

const SCAN_ROWS = 30
const isBlank = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
const str = (v: unknown): string => (isBlank(v) ? '' : v instanceof Date ? isoDay(v) : String(v).trim())
const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Cell to a clean value: empty becomes null (never ''), a date cell becomes its ISO day, text is trimmed. */
function cell(v: unknown): Scalar {
  if (isBlank(v)) return null
  if (v instanceof Date) return isoDay(v)
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return String(v).trim()
}

interface Located {
  header: string[]
  /** Data rows with their 1-based sheet row number. */
  rows: { row: number; cells: unknown[] }[]
}

/** The table that starts at the row whose first cell equals `first`; it ends at the first completely blank row. */
function locate(sheet: SheetData, first: string): Located | null {
  const at = sheet.rows.slice(0, SCAN_ROWS).findIndex((r) => str(r[0]) === first)
  if (at < 0) return null
  const head = sheet.rows[at] ?? []
  let width = head.length
  while (width > 0 && isBlank(head[width - 1])) width--
  const header = head.slice(0, width).map(str)
  const rows: Located['rows'] = []
  for (let i = at + 1; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i] ?? []
    if (cells.every(isBlank)) break
    rows.push({ row: i + 1, cells })
  }
  return { header, rows }
}

function readMeta(sheets: readonly SheetData[]): { year: number; months: string[] } {
  const sheet = sheets.find((s) => s.name === SHEET.meta)
  const table = sheet ? locate(sheet, 'Field') : null
  if (!table) throw new ReportFormatError('NOT_A_REPORT', 'The file has no Meta table, so it is not an HR-Base yearly report', { sheet: SHEET.meta })
  const fields = new Map(table.rows.map((r) => [str(r.cells[0]), r.cells[1]]))
  if (str(fields.get(META_FIELDS.format)) !== REPORT_FORMAT)
    throw new ReportFormatError('BAD_FORMAT', `Meta says format "${str(fields.get(META_FIELDS.format))}", expected "${REPORT_FORMAT}"`, { found: str(fields.get(META_FIELDS.format)) })
  const version = Number(str(fields.get(META_FIELDS.version)))
  if (version !== REPORT_SCHEMA_VERSION)
    throw new ReportFormatError('BAD_VERSION', `Schema version ${str(fields.get(META_FIELDS.version))} is not supported (this build reads ${REPORT_SCHEMA_VERSION})`, { found: str(fields.get(META_FIELDS.version)), supported: REPORT_SCHEMA_VERSION })
  const yearText = str(fields.get(META_FIELDS.year))
  const year = Number(yearText)
  if (!/^\d{4}$/.test(yearText) || !Number.isInteger(year))
    throw new ReportFormatError('BAD_YEAR', `Meta has no valid year ("${yearText}")`, { found: yearText })
  const months = str(fields.get(META_FIELDS.months))
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '')
    .sort(byCodePoint)
  return { year, months }
}

function dataTable(sheets: readonly SheetData[], name: string): Located {
  const sheet = sheets.find((s) => s.name === name)
  if (!sheet) throw new ReportFormatError('MISSING_SHEET', `The report has no sheet "${name}"`, { sheet: name })
  const table = locate(sheet, 'Key')
  if (!table) throw new ReportFormatError('BAD_TABLE', `Sheet "${name}" has no header row that starts with "Key"`, { sheet: name, column: 'Key' })
  return table
}

/** Column index of every required header; refuses a missing or duplicated one. */
function columns(sheet: string, header: readonly string[], required: readonly string[]): Map<string, number> {
  const seen = new Map<string, number>()
  header.forEach((h, i) => {
    if (h === '') return
    if (seen.has(h)) throw new ReportFormatError('BAD_TABLE', `Sheet "${sheet}" has the column "${h}" twice`, { sheet, column: h })
    seen.set(h, i)
  })
  for (const h of required) if (!seen.has(h)) throw new ReportFormatError('BAD_TABLE', `Sheet "${sheet}" has no column "${h}"`, { sheet, column: h })
  return seen
}

const badRow = (sheet: string, row: number, message: string, extra: Record<string, string | number> = {}) =>
  new ReportFormatError('BAD_ROW', `${sheet} row ${row}: ${message}`, { sheet, row, ...extra })

function readHc(sheets: readonly SheetData[]): HcRow[] {
  const t = dataTable(sheets, SHEET.hc)
  const col = columns(SHEET.hc, t.header, [...HC_COLUMNS.map(([h]) => h), GRADE_HEADER])
  const at = (cells: unknown[], header: string) => cells[col.get(header) ?? -1]
  const seen = new Set<string>()
  return t.rows.map(({ row, cells }) => {
    const out: Record<string, Scalar> = {}
    for (const [header, field] of HC_COLUMNS) out[field] = cell(at(cells, header))
    const period = str(at(cells, 'Period'))
    const employee = str(at(cells, 'Employee ID'))
    const status = str(at(cells, 'Status'))
    if (!PERIOD_RE.test(period)) throw badRow(SHEET.hc, row, `"${period}" is not a period (YYYY-MM)`, { column: 'Period' })
    if (employee === '') throw badRow(SHEET.hc, row, 'the employee ID is empty', { column: 'Employee ID' })
    if (status === '') throw badRow(SHEET.hc, row, 'the status is empty', { column: 'Status' })
    const key = hcKey({ period, employee_id: employee, status })
    if (seen.has(key)) throw badRow(SHEET.hc, row, `the key ${key} appears twice`, { column: 'Key' })
    seen.add(key)
    return { ...out, period, employee_id: employee, status, grade: str(at(cells, GRADE_HEADER)) || UNKNOWN_GRADE } as HcRow
  })
}

function readPay(sheets: readonly SheetData[]): PayRow[] {
  const t = dataTable(sheets, SHEET.pay)
  const col = columns(SHEET.pay, t.header, PAY_FIXED_HEADERS)
  const fixed = new Set<string>(PAY_FIXED_HEADERS)
  const items = [...col.entries()].filter(([h]) => !fixed.has(h)).sort(([, a], [, b]) => a - b)
  const seen = new Set<string>()
  return t.rows.map(({ row, cells }) => {
    const period = str(cells[col.get('Period') ?? -1])
    const employee = str(cells[col.get('Employee ID') ?? -1])
    if (!PERIOD_RE.test(period)) throw badRow(SHEET.pay, row, `"${period}" is not a period (YYYY-MM)`, { column: 'Period' })
    if (employee === '') throw badRow(SHEET.pay, row, 'the employee ID is empty', { column: 'Employee ID' })
    const key = `${period}|${employee}`
    if (seen.has(key)) throw badRow(SHEET.pay, row, `the key ${key} appears twice`, { column: 'Key' })
    seen.add(key)
    const amounts: Record<string, number> = {}
    for (const [name, i] of items) {
      const v = cells[i]
      if (isBlank(v)) continue
      if (typeof v !== 'number' || !Number.isFinite(v)) throw badRow(SHEET.pay, row, `"${str(v)}" in "${name}" is not a number`, { column: name })
      amounts[name] = v
    }
    return { period, employee_id: employee, sources: str(cells[col.get('Sources') ?? -1]), items: amounts }
  })
}

/** Reads the sheets of a yearly report. Throws `ReportFormatError` for a file that is not a valid report. */
export function readYearlyReport(sheets: readonly SheetData[]): YearData {
  const meta = readMeta(sheets)
  const data: YearData = { year: meta.year, hc: readHc(sheets), pay: readPay(sheets) }
  const months = monthsOf(data)
  const outside = months.find((m) => yearOf(m) !== meta.year)
  if (outside !== undefined) throw new ReportFormatError('BAD_YEAR', `Period ${outside} is outside the report year ${meta.year}`, { period: outside, year: meta.year })
  if (months.join(',') !== meta.months.join(','))
    throw new ReportFormatError('BAD_MONTHS', `Meta lists the months "${meta.months.join(',')}" but the data sheets hold "${months.join(',')}"`, { expected: meta.months.join(','), found: months.join(',') })
  data.hc.sort((a, b) => byCodePoint(hcKey(a), hcKey(b)))
  data.pay.sort((a, b) => byCodePoint(`${a.period}|${a.employee_id}`, `${b.period}|${b.employee_id}`))
  return data
}
