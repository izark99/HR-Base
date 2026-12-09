// @vitest-environment node
// T3.1: the yearly report reader reads the data sheets (R27) and refuses anything without a valid Meta table.
import { describe, expect, it } from 'vitest'
import { HC_COLUMNS, ReportFormatError, type ReportErrorCode } from './contract'
import { readYearlyReport } from './read'
import { expectedFile, readSheets } from './testkit'
import type { SheetData } from '../workers/data-core'

const load = (ds: string, name: string): SheetData[] => readSheets(expectedFile(ds, name))
const clone = (sheets: SheetData[]): SheetData[] => sheets.map((s) => ({ ...s, rows: s.rows.map((r) => [...r]) }))
const refusal = (fn: () => unknown): ReportFormatError => {
  try {
    fn()
  } catch (e) {
    if (e instanceof ReportFormatError) return e
    throw e
  }
  throw new Error('expected the reader to refuse the file')
}
const code = (fn: () => unknown): ReportErrorCode => refusal(fn).code

/** Finds the `Value` cell of a Meta field in a (mutable copy of the) sheets. */
function metaCell(sheets: SheetData[], field: string): unknown[] {
  const meta = sheets.find((s) => s.name === 'Meta')
  const row = meta?.rows.find((r) => r[0] === field)
  if (!row) throw new Error(`no Meta field ${field}`)
  return row
}

describe('reads the oracle yearly reports', () => {
  it('A 2025: year, months, rows and values of the data sheets', () => {
    const y = readYearlyReport(load('A', 'report_2025.xlsx'))
    expect(y.year).toBe(2025)
    expect([...new Set(y.hc.map((r) => r.period))].sort()).toHaveLength(12)
    expect(y.hc.length).toBeGreaterThan(500)
    const first = y.hc[0]
    expect(first).toBeDefined()
    // typed: numbers stay numbers, dates stay ISO text, empty cells are null (never '')
    expect(typeof first?.['age']).toBe('number')
    expect(first?.['birth_date']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(y.hc.some((r) => r['resign_date'] === null)).toBe(true)
    expect(y.hc.every((r) => Object.values(r).every((v) => v !== ''))).toBe(true)
    expect(y.hc.every((r) => typeof r.grade === 'string' && r.grade !== '')).toBe(true)
    // pay: sources joined by "+", items by raw name, absent items not present
    const withBoth = y.pay.find((p) => p.sources.includes('PAY_OFFICE') && p.sources.includes('PAY_SALES'))
    expect(withBoth?.sources).toMatch(/PAY_OFFICE\+PAY_SALES/)
    expect(y.pay.every((p) => Object.values(p.items).every((v) => typeof v === 'number'))).toBe(true)
    expect(y.pay.some((p) => Object.keys(p.items).length < 6)).toBe(true)
  })
  it('B 2025 has no begin headcount source before January (R26): its months start in 2025-01', () => {
    const y = readYearlyReport(load('B', 'report_2025.xlsx'))
    expect(y.year).toBe(2025)
    expect(Math.min(...y.hc.map((r) => Number(r.period.slice(5))))).toBe(1)
    expect(y.hc.every((r) => r.period.startsWith('2025-'))).toBe(true)
  })
  it('C 2025 is a part year: nine months', () => {
    const y = readYearlyReport(load('C', 'report_2025.xlsx'))
    expect(new Set(y.hc.map((r) => r.period)).size).toBe(9)
  })
  it('every Data_HC column of R27 is read', () => {
    const y = readYearlyReport(load('A', 'report_2025.xlsx'))
    const fields = HC_COLUMNS.map(([, f]) => f)
    for (const f of fields) expect(Object.keys(y.hc[0] ?? {}), f).toContain(f)
  })
})

describe('refuses files that are not valid yearly reports', () => {
  it('the dashboard export has no Meta table', () => {
    expect(code(() => readYearlyReport(load('A', 'dashboard_expected.xlsx')))).toBe('NOT_A_REPORT')
  })
  it('a raw HR file is not a report', () => {
    const sheets: SheetData[] = [{ name: 'Sheet1', rows: [['Mã NV', 'Họ tên'], ['NV0001', 'X']], totalRows: 2 }]
    expect(code(() => readYearlyReport(sheets))).toBe('NOT_A_REPORT')
  })
  it('another Format value', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    metaCell(s, 'Format')[1] = 'Some other report'
    expect(code(() => readYearlyReport(s))).toBe('BAD_FORMAT')
  })
  it('schema version 2', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    metaCell(s, 'Schema version')[1] = 2
    expect(code(() => readYearlyReport(s))).toBe('BAD_VERSION')
  })
  it('a year that does not match the periods', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    metaCell(s, 'Year')[1] = 2024
    expect(code(() => readYearlyReport(s))).toBe('BAD_YEAR')
  })
  it('no year at all', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    metaCell(s, 'Year')[1] = ''
    expect(code(() => readYearlyReport(s))).toBe('BAD_YEAR')
  })
  it('Months that differ from the months of the data', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    metaCell(s, 'Months')[1] = '2025-01,2025-02'
    const e = refusal(() => readYearlyReport(s))
    expect(e.code).toBe('BAD_MONTHS')
  })
  it('a missing data sheet', () => {
    const s = load('A', 'report_2025.xlsx').filter((x) => x.name !== 'Data_Pay')
    expect(code(() => readYearlyReport(s))).toBe('MISSING_SHEET')
  })
  it('a data sheet without a required column', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    const hc = s.find((x) => x.name === 'Data_HC')
    const header = hc?.rows.find((r) => r[0] === 'Key')
    if (!header) throw new Error('no header row')
    header[header.indexOf('Status')] = 'Not status'
    const e = refusal(() => readYearlyReport(s))
    expect(e.code).toBe('BAD_TABLE')
    expect(e.params['column']).toBe('Status')
  })
  it('a data row with a bad period names the sheet and row', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    const hc = s.find((x) => x.name === 'Data_HC')
    const at = hc?.rows.findIndex((r) => r[0] === 'Key')
    if (!hc || at === undefined || at < 0) throw new Error('no header row')
    hc.rows[at + 2] = [...(hc.rows[at + 2] ?? [])]
    ;(hc.rows[at + 2] as unknown[])[1] = '2025-13'
    const e = refusal(() => readYearlyReport(s))
    expect(e.code).toBe('BAD_ROW')
    expect(e.params['sheet']).toBe('Data_HC')
    expect(e.params['row']).toBe(at + 3)
  })
  it('a duplicated Data_HC key', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    const hc = s.find((x) => x.name === 'Data_HC')
    const at = hc?.rows.findIndex((r) => r[0] === 'Key')
    if (!hc || at === undefined || at < 0) throw new Error('no header row')
    hc.rows.splice(at + 2, 0, [...(hc.rows[at + 1] ?? [])])
    expect(code(() => readYearlyReport(s))).toBe('BAD_ROW')
  })
  it('a text amount in Data_Pay', () => {
    const s = clone(load('A', 'report_2025.xlsx'))
    const pay = s.find((x) => x.name === 'Data_Pay')
    const at = pay?.rows.findIndex((r) => r[0] === 'Key')
    if (!pay || at === undefined || at < 0) throw new Error('no header row')
    const row = pay.rows[at + 1]
    if (!row) throw new Error('no data row')
    const col = row.findIndex((v, i) => i >= 4 && typeof v === 'number')
    row[col] = 'abc'
    expect(code(() => readYearlyReport(s))).toBe('BAD_ROW')
  })
})
