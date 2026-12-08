import { describe, expect, it } from 'vitest'
import { compareTables } from './oracle-tables'

const expected = { headers: ['K', 'V', 'W'], rows: [['a', 1000, 0.5], ['b', 10, null], ['c', '', 'x']] }
const built = (rows: (string | number | null)[][]) => ({ headers: ['K', 'V', 'W'], rows })

describe('compareTables (oracle tolerance and matching)', () => {
  it('equal tables, any row order, empty equals null', () => {
    expect(compareTables('t', built([['c', null, 'x'], ['a', 1000, 0.5], ['b', 10, null]]), expected)).toEqual([])
  })
  it('tolerance is 0.5 from 1000 up and 0.0001 below', () => {
    expect(compareTables('t', built([['a', 1000.4, 0.5], ['b', 10.00009, null], ['c', null, 'x']]), expected)).toEqual([])
    expect(compareTables('t', built([['a', 1000.6, 0.5], ['b', 10, null], ['c', null, 'x']]), expected)).toHaveLength(1)
    expect(compareTables('t', built([['a', 1000, 0.5], ['b', 10.0002, null], ['c', null, 'x']]), expected)).toHaveLength(1)
  })
  it('reports missing, extra and duplicate rows, null mismatches and text differences', () => {
    const msgs = (rows: (string | number | null)[][]) => compareTables('t', built(rows), expected).map((d) => d.message).join(' | ')
    expect(msgs([['a', 1000, 0.5], ['b', 10, null]])).toMatch(/row count 2 vs expected 3.*missing row "c"/)
    expect(msgs([['a', 1000, 0.5], ['b', 10, null], ['c', null, 'x'], ['d', 1, 1]])).toMatch(/row count 4 vs expected 3/)
    expect(msgs([['a', 1000, 0.5], ['a', 1000, 0.5], ['b', 10, null], ['c', null, 'x']])).toMatch(/duplicate/)
    expect(msgs([['a', null, 0.5], ['b', 10, 3], ['c', null, 'y']])).toMatch(/row "a", V: null vs expected 1000.*row "b", W: 3 vs expected null.*row "c", W: y vs expected x/)
  })
  it('a table that was not built, or has the wrong column count, fails', () => {
    expect(compareTables('t', undefined, expected)[0]?.message).toMatch(/not built/)
    expect(compareTables('t', { headers: ['K'], rows: expected.rows.map((r) => [r[0] ?? null]) }, expected)[0]?.message).toMatch(/column count/)
  })
})
