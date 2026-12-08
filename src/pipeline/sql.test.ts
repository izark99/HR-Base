// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { DeriveStep, FilterStep } from '../config/types'
import type { PipelineRow } from './columns'
import { createNodeSql } from './duckdb-node'
import { applyDerive, applyFilter, checkExpression, type SqlEngine } from './sql'

let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
}, 60_000)

const row = (values: PipelineRow['values'], n = 1): PipelineRow => ({ row: n, values, rest: {}, issues: [] })
const types = { birth_date: 'date', n: 'integer', name: 'text', ok: 'boolean', x: 'number' } as const
const derive = (column: string, expr: string): DeriveStep => ({ type: 'derive', column, sql: expr })

describe('checkExpression (guard)', () => {
  it.each(['1 + 1', "upper(name)", "CASE WHEN n > 1 THEN 'a' ELSE 'b' END", "date_sub('year', birth_date, DATE '2025-01-31')", 'coalesce(n, 0) * 2'])('accepts %s', async (e) => {
    await expect(checkExpression(sql, e)).resolves.toBeUndefined()
  })
  it.each([
    ['', /empty/i],
    ['1; DROP TABLE x', /./],
    ["1), (SELECT 2", /single|expression|parse/i],
    ['1) FROM pl_in WHERE (1', /single|expression|parse/i],
    ["(SELECT count(*) FROM pl_in)", /subquer/i],
    ["read_csv('/etc/passwd')", /not allowed/i],
    ["length(read_text('/etc/hostname'))", /not allowed/i],
    ["glob('*')", /not allowed/i],
    ['getenv(\'HOME\')', /not allowed/i],
    ['nonsense((', /./],
  ])('rejects %s', async (e, msg) => {
    await expect(checkExpression(sql, e)).rejects.toThrow(msg)
  })
})

describe('applyDerive', () => {
  it('adds a column computed in SQL, typed from the result', async () => {
    const rows = [row({ n: 2, name: 'ann' }), row({ n: null, name: 'bo' })]
    const out = await applyDerive(sql, derive('n2', 'coalesce(n, 0) * 2'), rows, types)
    expect(out.map((r) => r.values['n2'])).toEqual([4, 0])
    const up = await applyDerive(sql, derive('u', 'upper(name)'), rows, types)
    expect(up.map((r) => r.values['u'])).toEqual(['ANN', 'BO'])
  })
  it('counts completed years exactly on the birthday (R22)', async () => {
    // date_sub('year') clamps 29 Feb to 28 Feb and counts a year early, so the rule is written out (same as the oracle).
    const e = "year(last_day(CAST(period || '-01' AS DATE))) - year(birth_date) - CASE WHEN (month(last_day(CAST(period || '-01' AS DATE))), day(last_day(CAST(period || '-01' AS DATE)))) < (month(birth_date), day(birth_date)) THEN 1 ELSE 0 END"
    const rows = [
      row({ period: '2025-01', birth_date: '1993-01-31' }),
      row({ period: '2025-01', birth_date: '1993-02-01' }),
      row({ period: '2025-02', birth_date: '1996-02-29' }),
      row({ period: '2025-02', birth_date: null }),
    ]
    const out = await applyDerive(sql, derive('age', e), rows, { birth_date: 'date' })
    expect(out.map((r) => r.values['age'])).toEqual([32, 31, 28, null])
  })
  it('returns dates as ISO text and booleans as booleans', async () => {
    const rows = [row({ birth_date: '2000-02-28' })]
    expect((await applyDerive(sql, derive('d', 'birth_date + 2'), rows, types))[0]?.values['d']).toBe('2000-03-01')
    expect((await applyDerive(sql, derive('b', 'birth_date > DATE \'2000-01-01\''), rows, types))[0]?.values['b']).toBe(true)
  })
  it('can replace an existing column and keeps other columns and the row number', async () => {
    const out = await applyDerive(sql, derive('name', "name || '!'"), [row({ name: 'a', n: 1 }, 9)], types)
    expect(out[0]).toMatchObject({ row: 9, values: { name: 'a!', n: 1 } })
  })
  it('handles an empty row list and many rows', async () => {
    expect(await applyDerive(sql, derive('z', '1'), [], types)).toEqual([])
    const many = Array.from({ length: 1500 }, (_, i) => row({ n: i }, i + 1))
    const out = await applyDerive(sql, derive('z', 'n + 1'), many, types)
    expect(out).toHaveLength(1500)
    expect(out[1499]?.values['z']).toBe(1500)
  })
  it('quotes awkward text values', async () => {
    const out = await applyDerive(sql, derive('l', 'length(name)'), [row({ name: "o'neil \"x\"" })], types)
    expect(out[0]?.values['l']).toBe(10)
  })
  it('turns a failing expression into a readable error', async () => {
    await expect(applyDerive(sql, derive('z', 'no_such_column + 1'), [row({ n: 1 })], types)).rejects.toThrow(/no_such_column/)
  })
})

describe('applyFilter', () => {
  const f = (expr: string, reason?: FilterStep['reason']): FilterStep => ({ type: 'filter', sql: expr, ...(reason ? { reason } : {}) })
  it('keeps rows where the expression is true and rejects the others with the reason', async () => {
    const rows = [row({ n: 1 }, 1), row({ n: 5 }, 2), row({ n: null }, 3)]
    const r = await applyFilter(sql, f('n > 2', { vi: 'n nhỏ', en: 'n too small' }), rows, types)
    expect(r.map((x) => x.row)).toEqual([1, 2, 3])
    expect(r.map((x) => x.issues)).toEqual([['filtered out: n too small'], [], ['filtered out: n too small']])
  })
  it('uses a generic reason without a label', async () => {
    const r = await applyFilter(sql, f('n > 2'), [row({ n: 1 })], types)
    expect(r[0]?.issues).toEqual(['filtered out by rule: n > 2'])
  })
  it('refuses an expression that is not boolean', async () => {
    await expect(applyFilter(sql, f("'abc'"), [row({ n: 1 })], types)).rejects.toThrow(/true or false/)
  })
})
