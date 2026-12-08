// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { HeaderStep } from '../config/types'
import { readWorkbook } from '../workers/data-core'
import { readTable } from './header'

const step = (s: Partial<HeaderStep> = {}): HeaderStep => ({ type: 'header', id_aliases: ['Employee ID', 'Emp No'], ...s })

describe('readTable: one header row', () => {
  const rows = [['Title'], [], ['No', 'employee id ', 'Name'], [1, 'E1', 'Ann'], [2, 'E2', 'Bo'], ['Total', '', '']]
  it('finds the header by an ID alias (case and spaces ignored) and returns the rows below it', () => {
    const r = readTable(step(), rows)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.names).toEqual(['No', 'employee id', 'Name'])
    expect(r.idColumn).toBe('employee id')
    expect(r.headerRow).toBe(3)
    expect(r.records.map((x) => x.values['Name'])).toEqual(['Ann', 'Bo', ''])
    expect(r.records.map((x) => x.row)).toEqual([4, 5, 6])
  })
  it('accepts any alias', () => {
    const r = readTable(step(), [['Emp No', 'X'], ['E1', 1]])
    expect(r.ok && r.idColumn).toBe('Emp No')
  })
  it('only scans max_scan_rows rows for the header', () => {
    const late = [...Array.from({ length: 11 }, () => ['x']), ['Employee ID'], ['E1']]
    expect(readTable(step(), late).ok).toBe(false)
    expect(readTable(step({ max_scan_rows: 12 }), late).ok).toBe(true)
  })
  it('explains when no header is found', () => {
    const r = readTable(step(), [['a', 'b'], [1, 2]])
    expect(r).toEqual({ ok: false, reason: 'No header row with an ID column (Employee ID, Emp No) in the first 10 rows' })
  })
  it('ignores columns without a header name and keeps short rows aligned', () => {
    const r = readTable(step(), [['Employee ID', '', 'Name'], ['E1'], ['E2', 'x', 'Bo']])
    if (!r.ok) throw new Error(r.reason)
    expect(r.names).toEqual(['Employee ID', '', 'Name'])
    expect(r.records[0]?.values).toEqual({ 'Employee ID': 'E1', Name: '' })
    expect(r.records[1]?.values).toEqual({ 'Employee ID': 'E2', Name: 'Bo' })
  })
  it('reports repeated header names', () => {
    const r = readTable(step(), [['Employee ID', 'Amt', 'Amt'], ['E1', 1, 2]])
    if (!r.ok) throw new Error(r.reason)
    expect(r.duplicates).toEqual(['Amt'])
    expect(r.records[0]?.values['Amt']).toBe(1)
  })
})

describe('readTable: several header rows (R6)', () => {
  // Group names sit in the top-left cell of a merged range, the cells below and to the right are empty.
  const rows = [
    ['Title'],
    ['No', 'Employee ID', 'Name', 'FIXED', '', '', 'VARIABLE', ''],
    ['', '', '', 'Base', 'Meal', 'Phone', 'Bonus', 'Overtime'],
    [1, 'E1', 'Ann', 100, 5, 6, 7, 8],
  ]
  it('takes for every column the last non-empty value from top to bottom', () => {
    const r = readTable(step({ rows: 2 }), rows)
    if (!r.ok) throw new Error(r.reason)
    expect(r.names).toEqual(['No', 'Employee ID', 'Name', 'Base', 'Meal', 'Phone', 'Bonus', 'Overtime'])
    expect(r.records).toHaveLength(1)
    expect(r.records[0]?.values['Overtime']).toBe(8)
  })
  it('a group name stays when nothing is below it', () => {
    const r = readTable(step({ rows: 2 }), [['Employee ID', 'GROUP'], ['', ''], ['E1', 5]])
    if (!r.ok) throw new Error(r.reason)
    expect(r.names).toEqual(['Employee ID', 'GROUP'])
  })
})

describe('readTable on the sample files', () => {
  const read = (ds: string, f: string) => {
    const buf = readFileSync(join(import.meta.dirname, '../../testcase/data', ds, 'raw', f))
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    return readWorkbook(ab, f).sheets[0]?.rows ?? []
  }
  const aliases = { id_aliases: ['Mã NV', 'Mã nhân viên', 'Ma NV'] }
  it('merged two-row payroll header', () => {
    const r = readTable({ type: 'header', ...aliases, rows: 2 }, read('B', 'LUONG_VP_202407.xlsx'))
    if (!r.ok) throw new Error(r.reason)
    expect(r.names).toEqual(['STT', 'Mã NV', 'Họ và tên', 'Lương chức danh', 'Phụ cấp trách nhiệm', 'Phụ cấp ăn trưa', 'Phụ cấp điện thoại', 'Phụ cấp nhà ở', 'Thưởng KPI', 'Lương làm thêm giờ', 'Truy lĩnh', 'Tổng thu nhập'])
    expect(r.headerRow).toBe(4)
    expect(r.records[0]?.row).toBe(6)
    // the total row has no ID but is still returned; skipping it is the job of the clean step (R8)
    expect(r.records.at(-1)?.values['Mã NV']).toBe('')
  })
  it('title rows and a header on row 5', () => {
    const r = readTable({ type: 'header', ...aliases }, read('A', 'LUONG_KD_202501.xlsx'))
    if (!r.ok) throw new Error(r.reason)
    expect(r.idColumn).toBe('Mã nhân viên')
    expect(r.headerRow).toBe(5)
  })
  it('header on row 1 of a csv with a byte order mark', () => {
    const r = readTable({ type: 'header', ...aliases }, read('A', 'THUNHAPKHAC_202501.csv'))
    if (!r.ok) throw new Error(r.reason)
    expect(r.names).toEqual(['Ma NV', 'Khoan muc', 'So tien', 'Ghi chu'])
  })
})
