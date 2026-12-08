import { describe, expect, it } from 'vitest'
import type { FileRunOk } from './run'
import { CleanStore } from './store'

const run = (o: Partial<FileRunOk> & { rows?: FileRunOk['rows'] } = {}): FileRunOk => ({
  ok: true,
  sourceId: 'office',
  period: '2025-03',
  table: 'pay',
  columns: ['period', 'employee_id', 'amount'],
  dedupeKey: ['period', 'employee_id'],
  rows: [{ period: '2025-03', employee_id: 'E1', amount: 10 }],
  rejected: [],
  skipped: 0,
  fileName: 'a.xlsx',
  hash: 'h-a',
  ...o,
})

describe('CleanStore', () => {
  it('adds the rows of a new source and period', () => {
    const s = new CleanStore()
    const n = s.apply(run())
    expect(n).toMatchObject({ kind: 'added', sourceId: 'office', period: '2025-03', fileName: 'a.xlsx', rowsAfter: 1 })
    expect(s.rows('pay')).toHaveLength(1)
  })
  it('R12: a different file for the same source and period replaces the rows and says so', () => {
    const s = new CleanStore()
    s.apply(run())
    const n = s.apply(run({ fileName: 'a_v2.xlsx', hash: 'h-b', rows: [{ period: '2025-03', employee_id: 'E1', amount: 11 }, { period: '2025-03', employee_id: 'E2', amount: 5 }] }))
    expect(n).toMatchObject({ kind: 'replaced', replacedFile: 'a.xlsx', fileName: 'a_v2.xlsx', rowsBefore: 1, rowsAfter: 2 })
    expect(s.rows('pay').map((r) => r['amount'])).toEqual([11, 5])
  })
  it('replacing one source leaves other sources of the same table and period alone', () => {
    const s = new CleanStore()
    s.apply(run({ sourceId: 'sales', fileName: 's.xlsx', hash: 'h-s', rows: [{ period: '2025-03', employee_id: 'E9', amount: 99 }] }))
    s.apply(run())
    s.apply(run({ fileName: 'a_v2.xlsx', hash: 'h-b', rows: [{ period: '2025-03', employee_id: 'E1', amount: 12 }] }))
    expect(s.rows('pay').map((r) => r['employee_id']).sort()).toEqual(['E1', 'E9'])
  })
  it('R13: the same bytes again change nothing and say so', () => {
    const s = new CleanStore()
    s.apply(run())
    const n = s.apply(run())
    expect(n).toMatchObject({ kind: 'unchanged', fileName: 'a.xlsx' })
    expect(s.rows('pay')).toHaveLength(1)
  })
  it('an older file loaded again after a newer one replaces it (hash is compared with the current load only)', () => {
    const s = new CleanStore()
    s.apply(run())
    s.apply(run({ fileName: 'a_v2.xlsx', hash: 'h-b', rows: [{ period: '2025-03', employee_id: 'E1', amount: 11 }] }))
    expect(s.apply(run()).kind).toBe('replaced')
    expect(s.rows('pay')[0]?.['amount']).toBe(10)
  })
  it('different periods of one source accumulate', () => {
    const s = new CleanStore()
    s.apply(run())
    s.apply(run({ period: '2025-04', hash: 'h-c', fileName: 'b.xlsx', rows: [{ period: '2025-04', employee_id: 'E1', amount: 1 }] }))
    expect(s.rows('pay')).toHaveLength(2)
    expect(s.loads().map((l) => l.period)).toEqual(['2025-03', '2025-04'])
  })
  it('an empty file for a period still clears the old rows of that period', () => {
    const s = new CleanStore()
    s.apply(run())
    const n = s.apply(run({ fileName: 'empty.xlsx', hash: 'h-e', rows: [] }))
    expect(n).toMatchObject({ kind: 'replaced', rowsAfter: 0 })
    expect(s.rows('pay')).toHaveLength(0)
  })
  it('exports CSV in the target column order sorted by the dedupe key, without lineage, CRLF-free', () => {
    const s = new CleanStore()
    s.apply(run({ rows: [{ period: '2025-03', employee_id: 'E2', amount: 2 }, { period: '2025-03', employee_id: 'E1', amount: null }] }))
    expect(s.exportCsv('pay')).toBe('period,employee_id,amount\n2025-03,E1,\n2025-03,E2,2\n')
  })
  it('quotes values that need it and refuses an unknown table', () => {
    const s = new CleanStore()
    s.apply(run({ rows: [{ period: '2025-03', employee_id: 'a,"b"', amount: 1 }] }))
    expect(s.exportCsv('pay')).toContain('"a,""b"""')
    expect(() => s.exportCsv('nope')).toThrow(/unknown table/i)
  })
  it('clear forgets everything', () => {
    const s = new CleanStore()
    s.apply(run())
    s.clear()
    expect(s.rows('pay')).toEqual([])
    expect(s.loads()).toEqual([])
  })
})
