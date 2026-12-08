// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { checkDimension, createDatasets, dimensionSql } from './datasets'
import { runSelect } from './sandbox'

type Dataset = NonNullable<SemanticConfig['datasets']>[number]
type Dimension = NonNullable<SemanticConfig['dimensions']>[number]
const L = (s: string) => ({ vi: `${s} vi`, en: s })

let sql: SqlEngine
const base = ['hc', 'pay_items']
beforeAll(async () => {
  sql = await createNodeSql()
  await sql.exec(`CREATE TABLE hc AS SELECT * FROM (VALUES
    ('P1', 'Active', 'Sales', 25, 0.5), ('P1', 'Active', 'IT', 35, 2), ('P1', 'Inactive', 'IT', 45, 5),
    ('P1', 'Active', 'Ops', 55, 12), ('P1', 'Active', NULL, NULL, 3), ('P1', 'Active', 'Other', 30, 1)) t(period, status, dept, age, service)`)
  await sql.exec("CREATE TABLE pay_items AS SELECT 'P1' AS period, 'E1' AS employee_id, 100 AS amount")
}, 60_000)

describe('createDatasets', () => {
  it('a table dataset is a view over its table under the dataset id', async () => {
    const ds: Dataset[] = [{ id: 'people', label: L('People'), table: 'hc' }]
    const out = await createDatasets(sql, ds, base)
    expect(out.errors).toEqual([])
    expect((await runSelect(sql, 'SELECT count(*) AS n FROM people', { tables: out.tables })).rows).toEqual([{ n: 6 }])
  })
  it('a SQL view dataset is validated and created; views may use other datasets in any order', async () => {
    const ds: Dataset[] = [
      { id: 'active_it', label: L('Active IT'), sql: "SELECT * FROM active_people WHERE dept = 'IT'" },
      { id: 'active_people', label: L('Active'), sql: "SELECT * FROM hc WHERE status = 'Active';" },
    ]
    const out = await createDatasets(sql, ds, base)
    expect(out.errors).toEqual([])
    expect(out.tables).toEqual(expect.arrayContaining(['hc', 'pay_items', 'active_it', 'active_people']))
    expect((await runSelect(sql, 'SELECT count(*) AS n FROM active_it', { tables: out.tables })).rows).toEqual([{ n: 1 }])
  })
  it('reports an unknown table, a cycle, a blocked statement and a clash with a base table, each against its dataset id', async () => {
    const ds: Dataset[] = [
      { id: 'a', label: L('A'), table: 'nope' },
      { id: 'b', label: L('B'), sql: 'SELECT * FROM c' },
      { id: 'c', label: L('C'), sql: 'SELECT * FROM b' },
      { id: 'd', label: L('D'), sql: "SELECT * FROM read_csv('x.csv')" },
      { id: 'hc', label: L('HC'), sql: 'SELECT 1 AS x' },
      { id: 'ok', label: L('OK'), sql: 'SELECT 1 AS x' },
    ]
    const out = await createDatasets(sql, ds, base)
    const byId = Object.fromEntries(out.errors.map((e) => [e.dataset, e.message]))
    expect(byId['a']).toMatch(/table "nope"/i)
    expect(byId['b']).toMatch(/cycle|not available/i)
    expect(byId['c']).toMatch(/cycle|not available/i)
    expect(byId['d']).toMatch(/not allowed/i)
    expect(byId['hc']).toMatch(/already a table/i)
    expect(byId['ok']).toBeUndefined()
    expect(out.tables).toContain('ok')
  })
  it('re-creating replaces the previous views (config change)', async () => {
    await createDatasets(sql, [{ id: 'v', label: L('V'), sql: 'SELECT 1 AS x' }], base)
    const out = await createDatasets(sql, [{ id: 'v', label: L('V'), sql: 'SELECT 2 AS x' }], base)
    expect((await runSelect(sql, 'SELECT x FROM v', { tables: out.tables })).rows).toEqual([{ x: 2 }])
  })
})

const dim = (extra: Partial<Dimension>): Dimension => ({ id: 'd', label: L('D'), dataset: 'people', ...extra })
const group = async (d: Dimension, lang: 'vi' | 'en' = 'en') => {
  const s = dimensionSql(d, lang)
  const q = `SELECT ${s.select} AS k, count(*) AS n FROM people GROUP BY k ORDER BY ${s.orderBy('k').join(', ')}`
  return (await runSelect(sql, q, { tables: ['people'] })).rows.map((r) => [r['k'], r['n']])
}
describe('dimensionSql', () => {
  beforeAll(async () => {
    await createDatasets(sql, [{ id: 'people', label: L('People'), table: 'hc' }], base)
  })
  it('a column dimension groups by the column', async () => {
    expect(await group(dim({ column: 'status' }))).toEqual([['Active', 5], ['Inactive', 1]])
  })
  it('an expression dimension groups by the expression', async () => {
    expect(await group(dim({ expression: "upper(substr(dept, 1, 1))" }))).toEqual([['I', 2], ['O', 2], ['S', 1], [null, 1]])
  })
  it('sort order lists values first in that order; others follow alphabetically; null last', async () => {
    expect(await group(dim({ column: 'dept', sort: ['Ops', 'IT'] }))).toEqual([['Ops', 1], ['IT', 2], ['Other', 1], ['Sales', 1], [null, 1]])
  })
  it('bins: min is inclusive, max exclusive, open ends allowed, order is the bin order, labels follow the language', async () => {
    const bins = [
      { label: L('<30'), max: 30 },
      { label: L('30-39'), min: 30, max: 40 },
      { label: L('40-49'), min: 40, max: 50 },
      { label: L('50+'), min: 50 },
    ]
    expect(await group(dim({ column: 'age', bins }))).toEqual([['<30', 1], ['30-39', 2], ['40-49', 1], ['50+', 1], [null, 1]])
    expect((await group(dim({ column: 'age', bins }), 'vi'))[0]).toEqual(['<30 vi', 1])
  })
  it('bins over an expression', async () => {
    const bins = [{ label: L('<1'), max: 1 }, { label: L('1-<3'), min: 1, max: 3 }, { label: L('3+'), min: 3 }]
    expect(await group(dim({ expression: 'service', bins }))).toEqual([['<1', 1], ['1-<3', 2], ['3+', 3]])
  })
  it('quotes column names and escapes label text', () => {
    const s = dimensionSql(dim({ column: 'we"ird', bins: [{ label: { vi: "it's", en: "it's" }, max: 1 }] }), 'en')
    expect(s.select).toContain('"we""ird"')
    expect(s.select).toContain("'it''s'")
  })
})

describe('checkDimension', () => {
  const tables = ['people']
  it('accepts a good dimension', async () => {
    await expect(checkDimension(sql, dim({ column: 'dept' }), tables)).resolves.toBeUndefined()
    await expect(checkDimension(sql, dim({ expression: 'age / 10' }), tables)).resolves.toBeUndefined()
  })
  it.each([
    [dim({ column: 'missing' }), /missing/i],
    [dim({}), /column or an expression/i],
    [dim({ column: 'dept', expression: 'dept' }), /column or an expression/i],
    [dim({ expression: "read_text('x')" }), /not allowed/i],
    [dim({ expression: '(SELECT 1)' }), /subquer/i],
    [dim({ dataset: 'ghost', column: 'dept' }), /ghost/i],
    [dim({ column: 'age', bins: [{ label: L('x'), min: 5, max: 5 }] }), /bin/i],
    [dim({ column: 'age', bins: [{ label: L('x') }] }), /bin/i],
  ])('rejects %#', async (d, msg) => {
    await expect(checkDimension(sql, d, tables)).rejects.toThrow(msg)
  })
})
