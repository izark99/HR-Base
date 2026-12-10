// @vitest-environment node
// T3.3: the ExcelJS writer. Every oracle yearly report is rebuilt from its own data sheets, written by the app and
// compared with testcase/compare_report.py (the oracle's comparer, run as a separate process).
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_REPORT } from '../config/presets/report'
import { createNodeSql } from '../pipeline/duckdb-node'
import { TESTCASE_ROOT } from '../pipeline/testkit'
import { readWorkbook } from '../workers/data-core'
import { buildReportModel } from './build'
import { REPORT_FORMAT, type YearData } from './contract'
import { readYearlyReport } from './read'
import { datasetSemantic, expectedFile, readSheets } from './testkit'
import { writeReport, type ReportModel } from './write'

const OUT = join(import.meta.dirname, '../../.cache/written')
const YEARS: Record<string, string[]> = { A: ['2025'], B: ['2024', '2025'], C: ['2023', '2024', '2025'] }
const GENERATED = '2026-12-09T08:00:00.000Z'

async function build(ds: string, year: YearData, lang: 'en' | 'vi' = 'en'): Promise<ReportModel> {
  return buildReportModel(await createNodeSql(), datasetSemantic(ds), DEFAULT_REPORT, year, { lang, configVersion: 7, generatedAt: GENERATED, notes: ['note one'] })
}
const bytesToBuffer = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
const compare = (actual: string, expected: string) => spawnSync('python3', [join(TESTCASE_ROOT, 'compare_report.py'), actual, expected], { encoding: 'utf8' })

beforeAll(() => mkdirSync(OUT, { recursive: true }))

describe.each(Object.entries(YEARS))('dataset %s', (ds, years) => {
  describe.each(years)('report_%s written by the app', (year) => {
    let bytes: Uint8Array
    let data: YearData
    const file = join(OUT, `${ds}_report_${year}.xlsx`)
    beforeAll(async () => {
      data = readYearlyReport(readSheets(expectedFile(ds, `report_${year}.xlsx`)))
      bytes = await writeReport(await build(ds, data))
      writeFileSync(file, bytes)
    }, 300_000)
    it('compare_report.py says REPORT OK against the oracle file', () => {
      const r = compare(file, expectedFile(ds, `report_${year}.xlsx`))
      expect(r.stdout + r.stderr).toMatch(/REPORT OK/)
      expect(r.status).toBe(0)
    })
    it('reads back into the same year data (nothing is lost in the sheets)', () => {
      expect(readYearlyReport(readWorkbook(bytesToBuffer(bytes), 'r.xlsx').sheets)).toEqual(data)
    })
  })
})

describe('the workbook', () => {
  let wb: ExcelJS.Workbook
  let data: YearData
  beforeAll(async () => {
    data = readYearlyReport(readSheets(expectedFile('A', 'report_2025.xlsx')))
    wb = new ExcelJS.Workbook()
    await wb.xlsx.load(bytesToBuffer(await writeReport(await build('A', data))))
  }, 120_000)
  it('has the sheets of the report comparison in order', () => {
    expect(wb.worksheets.map((s) => s.name)).toEqual(['README', 'Overview', 'Headcount', 'Movement', 'Compensation', 'Benchmark', 'Data quality', 'Data_HC', 'Data_Pay', 'Meta'])
  })
  it('README names the report, the Confidential label, the time, the config version and the notes', () => {
    const lines = [1, 2, 3, 4, 5, 6, 7].map((r) => String(wb.getWorksheet('README')?.getCell(r, 1).value ?? ''))
    expect(lines[0]).toContain('2025')
    expect(lines[1]).toBe('Confidential')
    expect(lines[2]).toContain(GENERATED)
    expect(lines[3]).toContain('7')
    expect(lines[5]).toContain('R26')
    expect(lines[6]).toBe('note one')
  })
  it('every sheet prints the Confidential header', () => {
    for (const ws of wb.worksheets) expect(ws.headerFooter.oddHeader, ws.name).toContain('Confidential')
  })
  it('Meta holds exactly the four fields of R27 and nothing else', () => {
    const meta = wb.getWorksheet('Meta')
    const rows = [4, 5, 6, 7, 8].map((r) => [meta?.getCell(r, 1).value, meta?.getCell(r, 2).value])
    expect(rows.slice(0, 4)).toEqual([['Format', REPORT_FORMAT], ['Schema version', 1], ['Year', 2025], ['Months', data.hc.length > 0 ? '2025-01,2025-02,2025-03,2025-04,2025-05,2025-06,2025-07,2025-08,2025-09,2025-10,2025-11,2025-12' : '']])
    expect(rows[4]).toEqual([null, null])
  })
  it('percent columns are percent formatted, money columns are #,##0, data sheets are frozen under the header', () => {
    const mv = wb.getWorksheet('Movement')
    expect(String(mv?.getCell(4, 12).numFmt)).toContain('%')
    expect(String(wb.getWorksheet('Compensation')?.getCell(4, 3).numFmt)).toBe('#,##0')
    expect(wb.getWorksheet('Data_HC')?.views[0]).toMatchObject({ state: 'frozen', ySplit: 3 })
    expect(String(wb.getWorksheet('Data_Pay')?.getCell(4, 5).numFmt)).toBe('#,##0')
  })
  it('Data_Pay item columns are in code-point order, as the oracle has them', () => {
    const header = (wb.getWorksheet('Data_Pay')?.getRow(3).values as unknown[]).slice(5).map(String)
    expect(header).toEqual([...header].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
    expect(header.indexOf('KPCĐ (DN)')).toBeLessThan(header.indexOf('Khoản chưa phân loại'))
  })
})

describe('Vietnamese report', () => {
  it('writes the sheet names and headers in Vietnamese, with the fixed data sheets unchanged', async () => {
    const data = readYearlyReport(readSheets(expectedFile('A', 'report_2025.xlsx')))
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(bytesToBuffer(await writeReport(await build('A', data, 'vi'))))
    expect(wb.worksheets.map((s) => s.name)).toEqual(['README', 'Tổng quan', 'Nhân sự', 'Biến động', 'Thu nhập', 'Đối chuẩn', 'Chất lượng dữ liệu', 'Data_HC', 'Data_Pay', 'Meta'])
    expect(String(wb.getWorksheet('README')?.getCell(2, 1).value)).toBe('Bảo mật')
  }, 120_000)
})

describe('negative control', () => {
  it('compare_report.py rejects an app-written report whose data differ from the oracle', async () => {
    const data = readYearlyReport(readSheets(expectedFile('A', 'report_2025.xlsx')))
    const wrong: YearData = { ...data, pay: data.pay.map((p, i) => (i === 0 ? { ...p, items: Object.fromEntries(Object.entries(p.items).map(([k, v]) => [k, v + 1000])) } : p)) }
    const file = join(OUT, 'A_wrong.xlsx')
    writeFileSync(file, await writeReport(await build('A', wrong)))
    const r = compare(file, expectedFile('A', 'report_2025.xlsx'))
    expect(r.status).not.toBe(0)
    expect(r.stdout).toMatch(/MISMATCH/)
  }, 120_000)
})
