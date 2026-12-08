import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { DataFileError, readWorkbook } from './data-core'

function xlsxBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name)
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}
const csvBuffer = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

describe('readWorkbook', () => {
  it('reads every sheet of an xlsx with its rows', () => {
    const r = readWorkbook(xlsxBuffer({ One: [['a', 'b'], [1, 2]], Two: [['x'], ['y']] }), 'file.xlsx')
    expect(r.kind).toBe('xlsx')
    expect(r.sheets.map((s) => s.name)).toEqual(['One', 'Two'])
    expect(r.sheets[0]?.rows).toEqual([['a', 'b'], [1, 2]])
    expect(r.sheets[1]?.totalRows).toBe(2)
  })
  it('keeps empty cells as empty strings so row widths stay aligned', () => {
    const r = readWorkbook(xlsxBuffer({ S: [['a', 'b', 'c'], ['1', null, '3']] }), 'f.xlsx')
    expect(r.sheets[0]?.rows[1]).toEqual(['1', '', '3'])
  })
  it('reads csv with a UTF-8 BOM and Vietnamese text', () => {
    const r = readWorkbook(csvBuffer('﻿Mã NV,Họ và tên\nNV1,Nguyễn Văn An\n'), 'a.csv')
    expect(r.kind).toBe('csv')
    expect(r.sheets[0]?.rows).toEqual([['Mã NV', 'Họ và tên'], ['NV1', 'Nguyễn Văn An']])
  })
  it('caps rows for previews but reports the total', () => {
    const rows = Array.from({ length: 100 }, (_, i) => [i])
    const r = readWorkbook(xlsxBuffer({ S: rows }), 'f.xlsx', { maxRows: 10 })
    expect(r.sheets[0]?.rows).toHaveLength(10)
    expect(r.sheets[0]?.totalRows).toBe(100)
  })
  it('can read a single sheet by name', () => {
    const r = readWorkbook(xlsxBuffer({ One: [[1]], Two: [[2]] }), 'f.xlsx', { sheet: 'Two' })
    expect(r.sheets.map((s) => s.name)).toEqual(['Two'])
  })
  it('rejects unsupported and corrupt files with a coded error', () => {
    const code = (fn: () => unknown) => {
      try {
        fn()
      } catch (e) {
        return e instanceof DataFileError ? e.code : 'other'
      }
      return 'none'
    }
    expect(code(() => readWorkbook(csvBuffer('x'), 'a.pdf'))).toBe('UNSUPPORTED_FORMAT')
    expect(code(() => readWorkbook(csvBuffer('not a zip'), 'a.xlsx'))).toBe('CORRUPT_FILE')
  })
})
