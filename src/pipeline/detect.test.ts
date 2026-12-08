// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DetectStep, PeriodStep } from '../config/types'
import { readWorkbook } from '../workers/data-core'
import { detectSource, matchesDetect } from './detect'
import { resolvePeriod } from './period'
import { normText } from './text'

const d = (s: Omit<DetectStep, 'type'>): DetectStep => ({ type: 'detect', ...s })

describe('normText', () => {
  it('trims, collapses spaces, ignores case and Unicode form', () => {
    expect(normText('  Mã   NV ')).toBe('mã nv')
    expect(normText('Mã NV'.normalize('NFD'))).toBe(normText('Mã NV'))
    expect(normText(null)).toBe('')
    expect(normText(12)).toBe('12')
  })
})

describe('matchesDetect', () => {
  const rows = [['Title row'], [], ['No', 'Employee ID', 'Joined'], ['1', 'E1', '2020']]
  it('headers_all needs every header somewhere in the scanned rows', () => {
    expect(matchesDetect(d({ headers_all: ['employee id', 'JOINED'] }), 'x.xlsx', rows)).toBe(true)
    expect(matchesDetect(d({ headers_all: ['employee id', 'missing'] }), 'x.xlsx', rows)).toBe(false)
  })
  it('headers_any, headers_none and the file name regex all have to hold together', () => {
    expect(matchesDetect(d({ headers_any: ['nope', 'joined'] }), 'x.xlsx', rows)).toBe(true)
    expect(matchesDetect(d({ headers_all: ['joined'], headers_none: ['no'] }), 'x.xlsx', rows)).toBe(false)
    expect(matchesDetect(d({ headers_all: ['joined'], file_name_regex: '^hc' }), 'HC_1.xlsx', rows)).toBe(true)
    expect(matchesDetect(d({ headers_all: ['joined'], file_name_regex: '^hc' }), 'pay.xlsx', rows)).toBe(false)
  })
  it('only scans max_scan_rows rows', () => {
    expect(matchesDetect(d({ headers_all: ['joined'], max_scan_rows: 2 }), 'x', rows)).toBe(false)
  })
  it('a detect step with no rule matches nothing', () => {
    expect(matchesDetect(d({}), 'x', rows)).toBe(false)
  })
})

describe('detectSource', () => {
  const src = (id: string, step: DetectStep) => ({ id, label: { vi: id, en: id }, steps: [step] }) as never
  const rows = [['A', 'B']]
  it('returns the single matching source', () => {
    const r = detectSource([src('one', d({ headers_all: ['a'] })), src('two', d({ headers_all: ['zzz'] }))], 'f.xlsx', rows)
    expect(r).toEqual({ kind: 'found', sourceId: 'one' })
  })
  it('reports no match and ambiguous matches', () => {
    expect(detectSource([src('one', d({ headers_all: ['zzz'] }))], 'f.xlsx', rows)).toEqual({ kind: 'none' })
    expect(detectSource([src('one', d({ headers_all: ['a'] })), src('two', d({ headers_all: ['b'] }))], 'f.xlsx', rows)).toEqual({
      kind: 'ambiguous',
      sourceIds: ['one', 'two'],
    })
  })
})

describe('resolvePeriod', () => {
  const step: PeriodStep = {
    type: 'period',
    try: [
      { from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' },
      { from: 'title_cell', pattern: 'THÁNG\\s+(?<month>\\d{1,2})/(?<year>\\d{4})', max_rows: 5 },
    ],
  }
  it('takes the period from the file name', () => {
    expect(resolvePeriod(step, 'report_202503_v2.xlsx', [])).toEqual({ period: '2025-03', from: 'file_name' })
  })
  it('skips a number in the name that is not a month and falls back to the title cell', () => {
    expect(resolvePeriod(step, 'report_201300.xlsx', [['x'], ['BẢNG LƯƠNG THÁNG 7/2024']])).toEqual({ period: '2024-07', from: 'title_cell' })
    expect(resolvePeriod(step, 'month1.xlsx', [['Bảng lương tháng 07/2024']])).toEqual({ period: '2024-07', from: 'title_cell' })
  })
  it('does not look past max_rows', () => {
    const rows = [[''], [''], [''], [''], [''], ['THÁNG 07/2024']]
    expect(resolvePeriod(step, 'month1.xlsx', rows)).toBeNull()
  })
  it('reads a column when asked to', () => {
    const s: PeriodStep = { type: 'period', try: [{ from: 'column', column: 'Month', pattern: '(?<year>\\d{4})-(?<month>\\d{2})' }] }
    expect(resolvePeriod(s, 'f.csv', [], () => '2024-11')).toEqual({ period: '2024-11', from: 'column' })
    expect(resolvePeriod(s, 'f.csv', [], () => undefined)).toBeNull()
  })
  it('ignores directories in the file name', () => {
    expect(resolvePeriod(step, 'C:\\2019 data\\x_202401.xlsx', [])?.period).toBe('2024-01')
  })
})

// Header signatures must tell the six sample source types apart. These are the signatures the default preset (T1.8) will use.
const SIGNATURES: Record<string, DetectStep> = {
  hc: d({ headers_all: ['Mã NV', 'Ngày vào làm', 'Trạng thái'] }),
  pay_office: d({ headers_all: ['Mã NV', 'THU NHẬP CỐ ĐỊNH'] }),
  pay_sales: d({ headers_all: ['Mã nhân viên', 'Thực lĩnh'] }),
  insurance: d({ headers_all: ['Mã NV', 'Lương đóng BH'] }),
  grade: d({ headers_all: ['Mã NV', 'Bậc mới'] }),
  other_income: d({ headers_all: ['Ma NV', 'Khoan muc'] }),
}
const EXPECT: [RegExp, string][] = [
  [/^NHANSU_/, 'hc'],
  [/^LUONG_VP_/, 'pay_office'],
  [/^LUONG_KD_/, 'pay_sales'],
  [/^BAOHIEM_/, 'insurance'],
  [/^BACLUONG_/, 'grade'],
  [/^THUNHAPKHAC_/, 'other_income'],
]
describe('header signatures on the sample files', () => {
  const sources = Object.entries(SIGNATURES).map(([id, step]) => ({ id, label: { vi: id, en: id }, steps: [step] }) as never)
  for (const ds of ['A', 'B', 'C']) {
    it(`every raw file of dataset ${ds} matches exactly one source`, () => {
      const dir = join(import.meta.dirname, '../../testcase/data', ds, 'raw')
      const files = readdirSync(dir)
      expect(files.length).toBeGreaterThan(20)
      for (const f of files) {
        const buf = readFileSync(join(dir, f))
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
        const sheet = readWorkbook(ab, f, { maxRows: 10 }).sheets[0]
        const want = EXPECT.find(([re]) => re.test(f))?.[1]
        expect(detectSource(sources, f, sheet?.rows ?? []), f).toEqual({ kind: 'found', sourceId: want })
      }
    })
  }
})
