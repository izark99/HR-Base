// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { loadLookups, loadSettings, loadTable } from './load'

let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
}, 60_000)

describe('loadTable', () => {
  it('creates a typed table from rows: integers, decimals, booleans, text, nulls', async () => {
    await loadTable(sql, 't1', ['a', 'b', 'c', 'd', 'e'], [
      { a: 1, b: 1.5, c: true, d: 'x', e: null },
      { a: 2, b: 2, c: false, d: "it's", e: null },
    ])
    const desc = await sql.query('DESCRIBE t1')
    expect(desc.map((r) => [r['column_name'], r['column_type']])).toEqual([['a', 'BIGINT'], ['b', 'DOUBLE'], ['c', 'BOOLEAN'], ['d', 'VARCHAR'], ['e', 'VARCHAR']])
    expect(await sql.query('SELECT d FROM t1 ORDER BY a')).toEqual([{ d: 'x' }, { d: "it's" }])
  })
  it('replaces an existing table of the same name and loads more rows than one chunk', async () => {
    await loadTable(sql, 't2', ['n'], [{ n: 1 }])
    await loadTable(sql, 't2', ['n'], Array.from({ length: 1500 }, (_, i) => ({ n: i })))
    expect((await sql.query('SELECT count(*) AS c FROM t2'))[0]).toEqual({ c: 1500n })
  })
  it('an empty table keeps its columns', async () => {
    await loadTable(sql, 't3', ['a', 'b'], [])
    expect((await sql.query('DESCRIBE t3')).map((r) => r['column_name'])).toEqual(['a', 'b'])
  })
  it('refuses table and column names that are not plain identifiers', async () => {
    await expect(loadTable(sql, 'x; DROP', ['a'], [])).rejects.toThrow(/invalid/i)
  })
})

describe('loadLookups and loadSettings', () => {
  it('a lookup becomes a text table with a row-order column; missing keys are empty', async () => {
    await loadLookups(sql, [{ id: 'lk', rows: [{ k: 'a', v: '1' }, { k: 'b' }, { k: 'c', v: '3', w: 'x' }] }])
    expect(await sql.query('SELECT k, v, w, _order FROM lk ORDER BY _order')).toEqual([
      { k: 'a', v: '1', w: null, _order: 1n }, { k: 'b', v: null, w: null, _order: 2n }, { k: 'c', v: '3', w: 'x', _order: 3n },
    ])
  })
  it('settings become a one-row table with the defaults filled in', async () => {
    await loadSettings(sql, { months_guaranteed: 10 })
    expect(await sql.query('SELECT months_guaranteed, min_group_size, turnover_alert FROM settings')).toEqual([{ months_guaranteed: 10n, min_group_size: 1n, turnover_alert: 0.2 }])
    await loadSettings(sql, undefined)
    expect((await sql.query('SELECT months_guaranteed FROM settings'))[0]).toEqual({ months_guaranteed: 12n })
  })
})
