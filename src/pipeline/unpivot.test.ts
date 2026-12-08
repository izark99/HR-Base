// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ColumnsStep, HeaderStep, PiiStep, UnpivotStep } from '../config/types'
import { applyColumns, type PipelineRow } from './columns'
import { readTable } from './header'
import { applyPii } from './pii'
import { applyUnpivot } from './unpivot'
import { readWorkbook } from '../workers/data-core'

const row = (values: PipelineRow['values'], rest: Record<string, unknown>, n = 1, issues: string[] = []): PipelineRow => ({ row: n, values, rest, issues })
const step = (s: Partial<UnpivotStep> = {}): UnpivotStep => ({ type: 'unpivot', name_column: 'raw_item', value_column: 'amount', ...s })

describe('applyUnpivot (R10)', () => {
  it('makes one row per pay column, keeping the declared columns on every row', () => {
    const r = applyUnpivot(step(), [row({ employee_id: 'E1', period: '2025-01' }, { Base: 100, Meal: 5 })])
    expect(r.map((x) => x.values)).toEqual([
      { employee_id: 'E1', period: '2025-01', raw_item: 'Base', amount: 100 },
      { employee_id: 'E1', period: '2025-01', raw_item: 'Meal', amount: 5 },
    ])
    expect(r.every((x) => Object.keys(x.rest).length === 0)).toBe(true)
  })
  it('skips zero and empty amounts by default', () => {
    const r = applyUnpivot(step(), [row({ id: 'E1' }, { A: 0, B: '', C: null, D: '0', E: 7 })])
    expect(r.map((x) => x.values['raw_item'])).toEqual(['E'])
  })
  it('keeps zero and empty when asked', () => {
    const r = applyUnpivot(step({ skip_zero: false, skip_empty: false }), [row({ id: 'E1' }, { A: 0, B: '' })])
    expect(r.map((x) => [x.values['raw_item'], x.values['amount']])).toEqual([['A', 0], ['B', null]])
  })
  it('reads text amounts and negatives (R7)', () => {
    const r = applyUnpivot(step(), [row({ id: 'E1' }, { A: '15.000.000', B: '(500.000)', C: '7,500,000' })])
    expect(r.map((x) => x.values['amount'])).toEqual([15000000, -500000, 7500000])
  })
  it('leaves out excluded columns, matched on normalised names', () => {
    const r = applyUnpivot(step({ exclude: ['  total  income '] }), [row({ id: 'E1' }, { Total_x: 1, 'Total Income': 99, A: 2 })])
    expect(r.map((x) => x.values['raw_item'])).toEqual(['Total_x', 'A'])
  })
  it('a value that is not an amount becomes an issue on that row only', () => {
    const r = applyUnpivot(step(), [row({ id: 'E1' }, { A: 'n/a', B: 3 }, 8)])
    expect(r).toHaveLength(2)
    expect(r[0]?.issues).toEqual(['amount: not an amount: "n/a" (column A)'])
    expect(r[0]?.row).toBe(8)
    expect(r[1]?.issues).toEqual([])
  })
  it('number and text value types', () => {
    expect(applyUnpivot(step({ value_type: 'number' }), [row({ id: 'x' }, { A: '1.5' })])[0]?.values['amount']).toBe(1.5)
    expect(applyUnpivot(step({ value_type: 'text', skip_zero: false }), [row({ id: 'x' }, { A: ' hi ' })])[0]?.values['amount']).toBe('hi')
  })
  it('passes a row that already has issues through unchanged for the runner to reject', () => {
    const bad = row({ id: '' }, { A: 5 }, 3, ['id: required value is empty'])
    const r = applyUnpivot(step(), [bad])
    expect(r).toHaveLength(1)
    expect(r[0]?.issues).toEqual(['id: required value is empty'])
    expect(r[0]?.values).toEqual({ id: '' })
  })
})

describe('applyPii', () => {
  const rows = [row({ id: 'E1', full_name: 'Ann', birth_date: '1990-01-01' }, {})]
  const pii = (s: Partial<PiiStep> = {}): PiiStep => ({ type: 'pii', columns: ['full_name', 'birth_date'], ...s })
  it('does nothing while the switch is off', () => {
    expect(applyPii(pii(), rows)[0]?.values).toEqual({ id: 'E1', full_name: 'Ann', birth_date: '1990-01-01' })
    expect(applyPii(pii({ drop: false }), rows)[0]?.values).toHaveProperty('full_name')
  })
  it('drops the listed columns when the switch is on', () => {
    expect(applyPii(pii({ drop: true }), rows)[0]?.values).toEqual({ id: 'E1' })
  })
  it('a global override beats the step setting in both directions', () => {
    expect(applyPii(pii({ drop: false }), rows, true)[0]?.values).toEqual({ id: 'E1' })
    expect(applyPii(pii({ drop: true }), rows, false)[0]?.values).toHaveProperty('full_name')
  })
})

describe('unpivot on the real wide payroll sheet', () => {
  const header: HeaderStep = { type: 'header', id_aliases: ['Mã NV', 'Mã nhân viên'], rows: 2 }
  const cols: ColumnsStep = {
    type: 'columns',
    columns: [
      { id: 'employee_id', from: ['Mã NV', 'Mã nhân viên'], type: 'text', required: true },
      { id: 'seq', from: ['STT'], type: 'text' },
      { id: 'name', from: ['Họ và tên', 'Họ tên'], type: 'text' },
      { id: 'total', from: ['Tổng thu nhập'], type: 'amount' },
    ],
  }
  it('every column except the declared ones becomes an item (the total row has no pay)', () => {
    const buf = readFileSync(join(import.meta.dirname, '../../testcase/data/B/raw/LUONG_VP_202407.xlsx'))
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    const t = readTable(header, readWorkbook(ab, 'x.xlsx').sheets[0]?.rows ?? [])
    if (!t.ok) throw new Error(t.reason)
    const c = applyColumns(cols, t)
    const first = c.rows.find((r) => r.values['employee_id'] === 'NV0001')
    if (!first) throw new Error('no NV0001')
    const out = applyUnpivot(step(), [first])
    const names = out.map((x) => x.values['raw_item'])
    expect(names).not.toContain('Tổng thu nhập')
    expect(names).not.toContain('Mã NV')
    expect(names).toContain('Lương chức danh')
    expect(out.find((x) => x.values['raw_item'] === 'Lương chức danh')?.values['amount']).toBe(15000000)
    expect(out.every((x) => x.values['amount'] !== 0 && x.values['amount'] !== null)).toBe(true)
  })
})
