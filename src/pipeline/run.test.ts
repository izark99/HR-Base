// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { PipelineSource, PipelineStep } from '../config/types'
import { createNodeSql } from './duckdb-node'
import { runFile, type RunContext } from './run'
import type { SqlEngine } from './sql'

let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
}, 60_000)

const L = (s: string) => ({ vi: s, en: s })
const people = (extra: PipelineStep[] = [], target: Partial<Extract<PipelineStep, { type: 'target' }>> = {}): PipelineSource => ({
  id: 'people',
  label: L('People'),
  steps: [
    { type: 'detect', headers_all: ['Employee ID', 'Joined'] },
    { type: 'header', id_aliases: ['Employee ID'] },
    { type: 'period', try: [{ from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' }, { from: 'title_cell', pattern: 'MONTH (?<month>\\d{1,2})/(?<year>\\d{4})' }] },
    {
      type: 'columns',
      columns: [
        { id: 'employee_id', from: ['Employee ID'], type: 'text', required: true },
        { id: 'joined', from: ['Joined'], type: 'date' },
        { id: 'sex_raw', from: ['Sex'], type: 'text' },
      ],
    },
    { type: 'clean', trim: true, skip_rows_without: 'employee_id' },
    ...extra,
    { type: 'target', table: 'people', columns: ['period', 'employee_id', 'joined'], dedupe_key: ['period', 'employee_id'], replace_by: ['period'], ...target },
  ],
})
const ctx = (sources: PipelineSource[], lookups: RunContext['lookups'] = {}): RunContext => ({ sources, lookups, sql })
const file = (rows: unknown[][], fileName = 'people_202503.xlsx') => ({ fileName, rows, hash: 'h1' })
const HEAD = ['No', 'Employee ID', 'Joined', 'Sex']

describe('runFile', () => {
  it('runs detect, header, period, columns, clean and target and returns the target columns only', async () => {
    const r = await runFile(ctx([people()]), file([['Title'], HEAD, [1, 'E1', '02/03/2015', 'M'], [2, 'E2', 42065, 'F'], ['Total', '', '', '']]))
    if (!r.ok) throw new Error(r.errors.join('; '))
    expect(r).toMatchObject({ sourceId: 'people', period: '2025-03', table: 'people', skipped: 1, rejected: [], fileName: 'people_202503.xlsx', hash: 'h1' })
    expect(r.columns).toEqual(['period', 'employee_id', 'joined'])
    expect(r.rows).toEqual([
      { period: '2025-03', employee_id: 'E1', joined: '2015-03-02' },
      { period: '2025-03', employee_id: 'E2', joined: '2015-03-02' },
    ])
  })
  it('takes the period from the title when the file name has none', async () => {
    const r = await runFile(ctx([people()]), file([['MONTH 7/2024'], HEAD, [1, 'E1', '', '']], 'people_may.xlsx'))
    expect(r.ok && r.period).toBe('2024-07')
  })
  it('lists rows with problems as rejected, with the sheet row and reasons, and keeps the rest', async () => {
    const r = await runFile(ctx([people()]), file([HEAD, [1, 'E1', 'soon', ''], [2, 'E2', '01/01/2020', '']]))
    if (!r.ok) throw new Error('failed')
    expect(r.rows.map((x) => x['employee_id'])).toEqual(['E2'])
    expect(r.rejected).toEqual([{ row: 2, issues: ['joined: not a date: "soon"'] }])
  })
  it('rejects the later row of a repeated dedupe key', async () => {
    const r = await runFile(ctx([people()]), file([HEAD, [1, 'E1', '01/01/2020', ''], [2, 'E1', '02/01/2020', '']]))
    if (!r.ok) throw new Error('failed')
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]?.['joined']).toBe('2020-01-01')
    expect(r.rejected).toEqual([{ row: 3, issues: ['duplicate key (period, employee_id) = (2025-03, E1)'] }])
  })
  it('fails the whole file when nothing matches, the period is missing or a required column is absent', async () => {
    expect(await runFile(ctx([people()]), file([['x'], [1]]))).toEqual({ ok: false, fileName: 'people_202503.xlsx', errors: ['No source matches this file'] })
    const noPeriod = await runFile(ctx([people()]), file([HEAD, [1, 'E1', '', '']], 'people.xlsx'))
    expect(noPeriod).toMatchObject({ ok: false, errors: ['Could not find the period (source "people")'] })
    const s = people()
    s.steps = s.steps.map((x) => (x.type === 'columns' ? { ...x, columns: [...x.columns, { id: 'must', from: ['Must'], type: 'text' as const, required: true }] } : x))
    expect(await runFile(ctx([s]), file([HEAD, [1, 'E1', '', '']]))).toMatchObject({ ok: false, errors: ['Missing required column: must (Must)'] })
  })
  it('fails the file when two columns share a name, instead of dropping the second one', async () => {
    const dup = ['No', 'Employee ID', 'Joined', 'Sex', 'Sex']
    const r = await runFile(ctx([people()]), file([dup, [1, 'E1', '', 'M', 'F']]))
    expect(r).toMatchObject({ ok: false })
    expect(JSON.stringify(r)).toContain('Duplicate column names')
  })
  it('names two sources that both match', async () => {
    const a = people()
    const b = { ...people(), id: 'people_b' }
    expect(await runFile(ctx([a, b]), file([HEAD]))).toMatchObject({ ok: false, errors: ['More than one source matches this file: people, people_b'] })
  })
  it('can be told which source to use', async () => {
    const r = await runFile(ctx([people()]), { ...file([['x'], HEAD, [1, 'E1', '', '']]), sourceId: 'people' })
    expect(r.ok).toBe(true)
    expect(await runFile(ctx([people()]), { ...file([HEAD]), sourceId: 'ghost' })).toMatchObject({ ok: false, errors: ['Unknown source "ghost"'] })
  })
  it('applies lookup, derive and filter in the configured order', async () => {
    const steps: PipelineStep[] = [
      { type: 'lookup', table: 'sex', key: 'sex_raw', outputs: [{ column: 'sex', from: 'value', default: 'Unknown' }], on_missing: 'default' },
      { type: 'derive', column: 'tag', sql: "employee_id || '-' || sex" },
      { type: 'filter', sql: "sex <> 'Unknown'", reason: L('sex not mapped') },
    ]
    const r = await runFile(
      ctx([people(steps, { columns: ['employee_id', 'sex', 'tag'] })], { sex: [{ raw: 'M', value: 'Male' }] }),
      file([HEAD, [1, 'E1', '', 'M'], [2, 'E2', '', 'Q']]),
    )
    if (!r.ok) throw new Error(r.errors.join('; '))
    expect(r.rows).toEqual([{ employee_id: 'E1', sex: 'Male', tag: 'E1-Male' }])
    expect(r.rejected).toEqual([{ row: 3, issues: ['filtered out: sex not mapped'] }])
  })
  it('reports a lookup table that does not exist', async () => {
    const steps: PipelineStep[] = [{ type: 'lookup', table: 'ghost', key: 'sex_raw', outputs: [{ column: 'sex', from: 'value' }], on_missing: 'default' }]
    expect(await runFile(ctx([people(steps)]), file([HEAD, [1, 'E1', '', '']]))).toMatchObject({ ok: false, errors: ['Lookup table "ghost" is not defined'] })
  })
  it('unpivots wide columns and applies the pii switch', async () => {
    const src: PipelineSource = {
      id: 'pay',
      label: L('Pay'),
      steps: [
        { type: 'detect', headers_all: ['Employee ID', 'Name'] },
        { type: 'header', id_aliases: ['Employee ID'] },
        { type: 'period', try: [{ from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' }] },
        { type: 'columns', columns: [{ id: 'employee_id', from: ['Employee ID'], type: 'text', required: true }, { id: 'full_name', from: ['Name'], type: 'text' }, { id: 'total', from: ['Total'], type: 'amount' }] },
        { type: 'clean', skip_rows_without: 'employee_id' },
        { type: 'unpivot', name_column: 'raw_item', value_column: 'amount' },
        { type: 'derive', column: 'source', sql: "'PAY'" },
        { type: 'pii', columns: ['full_name'], drop: true },
        { type: 'target', table: 'pay_items', columns: ['period', 'employee_id', 'source', 'raw_item', 'amount'], dedupe_key: ['period', 'employee_id', 'source', 'raw_item'], replace_by: ['period'] },
      ],
    }
    const r = await runFile(ctx([src]), file([['Employee ID', 'Name', 'Base', 'Meal', 'Total'], ['E1', 'Ann', '1.000', 0, 1000]], 'pay_202501.xlsx'))
    if (!r.ok) throw new Error(r.errors.join('; '))
    expect(r.rows).toEqual([{ period: '2025-01', employee_id: 'E1', source: 'PAY', raw_item: 'Base', amount: 1000 }])
  })
})
