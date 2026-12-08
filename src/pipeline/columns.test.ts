import { describe, expect, it } from 'vitest'
import type { CleanStep, ColumnsStep, HeaderStep } from '../config/types'
import { applyClean } from './clean'
import { applyColumns } from './columns'
import { readTable } from './header'

const header: HeaderStep = { type: 'header', id_aliases: ['Employee ID'] }
const cols: ColumnsStep = {
  type: 'columns',
  columns: [
    { id: 'employee_id', from: ['Emp No', 'Employee ID'], type: 'text', required: true },
    { id: 'joined', from: ['Joined'], type: 'date' },
    { id: 'salary', from: ['Salary'], type: 'amount' },
    { id: 'level', from: ['Level'], type: 'integer', default: 1 },
  ],
}
const table = (rows: unknown[][]) => {
  const t = readTable(header, rows)
  if (!t.ok) throw new Error(t.reason)
  return t
}

describe('applyColumns', () => {
  const t = table([
    ['Employee ID', 'Joined', 'Salary', 'Bonus', 'Level'],
    ['E1', '02/03/2015', '15.000.000', 7, ''],
    ['E2', 42065, '(500.000)', 0, 3],
    ['', '', '', '', ''],
    ['E4', 'soon', 'many', 1, 2],
  ])
  const r = applyColumns(cols, t)
  it('types the declared columns and takes the first alias that exists', () => {
    expect(r.missing).toEqual([])
    expect(r.rows[0]).toMatchObject({ row: 2, values: { employee_id: 'E1', joined: '2015-03-02', salary: 15000000, level: 1 }, issues: [] })
    expect(r.rows[1]?.values).toMatchObject({ joined: '2015-03-02', salary: -500000, level: 3 })
  })
  it('keeps undeclared columns raw for the unpivot step', () => {
    expect(r.rows[0]?.rest).toEqual({ Bonus: 7 })
    expect(r.rows[1]?.rest).toEqual({ Bonus: 0 })
  })
  it('records issues per row instead of dropping the row', () => {
    expect(r.rows[2]?.issues).toEqual(['employee_id: required value is empty'])
    expect(r.rows[3]?.issues).toEqual(['joined: not a date: "soon"', 'salary: not an amount: "many"'])
  })
  it('names required columns that the file does not have', () => {
    const none = applyColumns(cols, table([['Employee ID', 'Salary'], ['E1', 1]]))
    expect(none.missing).toEqual([])
    const noid = applyColumns({ type: 'columns', columns: [{ id: 'x', from: ['Missing', 'Other'], type: 'text', required: true }] }, t)
    expect(noid.missing).toEqual(['x (Missing, Other)'])
  })
  it('a missing optional column gives its default or null', () => {
    const r2 = applyColumns(cols, table([['Employee ID'], ['E1']]))
    expect(r2.rows[0]?.values).toMatchObject({ joined: null, salary: null, level: 1 })
  })
})

describe('applyClean', () => {
  const t = table([
    ['Employee ID', 'Name', 'Note'],
    ['E1', '  Ann  ', ''],
    ['', 'Total', ''],
    ['  ', 'Blank', ''],
    ['E2', '', 'x'],
  ])
  const base = applyColumns({ type: 'columns', columns: [{ id: 'employee_id', from: ['Employee ID'], type: 'text', required: true }, { id: 'name', from: ['Name'], type: 'text' }, { id: 'note', from: ['Note'], type: 'text' }] }, t)
  it('skips rows without an ID, silently counted (R8)', () => {
    const c: CleanStep = { type: 'clean', skip_rows_without: 'employee_id' }
    const r = applyClean(c, base.rows)
    expect(r.rows.map((x) => x.values['employee_id'])).toEqual(['E1', 'E2'])
    expect(r.skipped).toBe(2)
    expect(r.rows.every((x) => x.issues.length === 0)).toBe(true)
  })
  it('turns empty text into null when asked', () => {
    const r = applyClean({ type: 'clean', skip_rows_without: 'employee_id', empty_as_null: true }, base.rows)
    expect(r.rows[0]?.values['note']).toBeNull()
    expect(r.rows[1]?.values['name']).toBeNull()
    expect(r.rows[1]?.values['note']).toBe('x')
  })
  it('does not change anything with no options', () => {
    const r = applyClean({ type: 'clean' }, base.rows)
    expect(r.rows).toHaveLength(4)
    expect(r.skipped).toBe(0)
  })
})
