// The yearly report data contract (TEST_RULES R26, R27). Everything the semantic layer needs from one calendar year is
// what Data_HC, Data_Pay and Meta can carry, so a report written by the Tool and read back again loses nothing.
import type { Scalar } from '../config/types'

export const REPORT_FORMAT = 'HR-Base yearly report'
export const REPORT_SCHEMA_VERSION = 1

export const SHEET = { hc: 'Data_HC', pay: 'Data_Pay', meta: 'Meta' } as const
export const TABLE = { hc: 'tbl_data_hc', pay: 'tbl_data_pay', meta: 'tbl_meta' } as const
export const META_FIELDS = { format: 'Format', version: 'Schema version', year: 'Year', months: 'Months' } as const

/** Data_HC columns after the key, in order: sheet header and the clean `hc` column it carries. Grade comes last (R21). */
export const HC_COLUMNS: readonly (readonly [header: string, field: string])[] = [
  ['Period', 'period'], ['Employee ID', 'employee_id'], ['Full name', 'full_name'], ['Status', 'status'],
  ['Gender', 'gender'], ['Birth date', 'birth_date'], ['Nationality', 'nationality'], ['Education', 'education'],
  ['Hire date', 'hire_date'], ['Recruit reason', 'recruit_reason'], ['Resign date', 'resign_date'],
  ['Resign reason', 'resign_reason'], ['Contract type', 'contract_type'], ['Location', 'location'], ['Dept', 'dept'],
  ['Sector', 'sector'], ['Position code', 'position_code'], ['Position group', 'position_group'],
  ['Position title', 'position_title'], ['Age', 'age'], ['Service years', 'service_years'],
]
export const GRADE_HEADER = 'Grade'
export const UNKNOWN_GRADE = 'Unknown'
export const PAY_FIXED_HEADERS = ['Key', 'Period', 'Employee ID', 'Sources'] as const
export const SOURCE_SEPARATOR = '+'

export type HcRow = Record<string, Scalar> & { period: string; employee_id: string; status: string; grade: string }
export interface PayRow {
  period: string
  employee_id: string
  /** Sorted source ids joined by "+" (R27). */
  sources: string
  /** Amount per raw pay item name; an item the person did not receive is absent. */
  items: Record<string, number>
}

/** One calendar year of data: exactly the content of Data_HC and Data_Pay. */
export interface YearData {
  year: number
  hc: HcRow[]
  pay: PayRow[]
}

export type ReportErrorCode =
  | 'NOT_A_REPORT' // no Meta sheet or table: not a yearly report at all
  | 'BAD_FORMAT' // Meta says another format
  | 'BAD_VERSION' // schema version this build cannot read
  | 'BAD_YEAR' // year missing, or a period outside the year
  | 'BAD_MONTHS' // Months does not equal the periods of the data sheets
  | 'MISSING_SHEET' // Data_HC or Data_Pay absent
  | 'BAD_TABLE' // a data sheet without its header row or required column
  | 'BAD_ROW' // a data row with a bad period, empty ID, duplicate key or non-numeric amount

export class ReportFormatError extends Error {
  constructor(
    readonly code: ReportErrorCode,
    message: string,
    /** Values for the translated message (sheet, column, row, ...). */
    readonly params: Record<string, string | number> = {},
  ) {
    super(message)
    this.name = 'ReportFormatError'
  }
}

/** Plain code-point order (never locale order): the sheet's item columns must equal the oracle's order exactly. */
export const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/
export const rowKey = (...parts: string[]): string => parts.join('|')
