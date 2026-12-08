// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { runDataQuality } from './quality'

const L = (s: string) => ({ vi: s, en: s })
let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
  await sql.exec("CREATE TABLE t AS SELECT * FROM (VALUES (1, 'a'), (2, NULL), (3, NULL), (4, 'd')) x(id, v)")
}, 60_000)

const rule = (id: string, query: string, severity: 'fail' | 'warn' | 'info' = 'warn', message?: boolean) => ({
  id, label: L(id), sql: query, severity, ...(message ? { message: { vi: `vi ${id}`, en: `en ${id}` } } : {}),
})
const sem = (...rules: ReturnType<typeof rule>[]): SemanticConfig => ({ data_quality: rules })

describe('runDataQuality', () => {
  it('count = number of offending rows; status is the severity, or pass when the count is 0; config order is kept', async () => {
    const out = await runDataQuality(sql, sem(rule('nulls', 'SELECT id FROM t WHERE v IS NULL', 'fail'), rule('none', 'SELECT id FROM t WHERE id > 100'), rule('info', 'SELECT id FROM t', 'info')), ['t'])
    expect(out.map((r) => [r.id, r.status, r.count])).toEqual([['nulls', 'fail', 2], ['none', 'pass', 0], ['info', 'info', 4]])
  })
  it('returns a sample of the offending rows and the bilingual message', async () => {
    const out = await runDataQuality(sql, sem(rule('nulls', 'SELECT id, v FROM t WHERE v IS NULL ORDER BY id', 'warn', true)), ['t'], { sampleRows: 1 })
    expect(out[0]?.sample).toEqual([{ id: 2, v: null }])
    expect(out[0]?.message).toEqual({ vi: 'vi nulls', en: 'en nulls' })
    expect(out[0]?.label).toEqual(L('nulls'))
  })
  it('counts beyond the sample and beyond the row cap', async () => {
    const out = await runDataQuality(sql, sem(rule('big', 'SELECT * FROM range(250000)')), [], { sampleRows: 5 })
    expect(out[0]?.count).toBe(250000)
    expect(out[0]?.sample).toHaveLength(5)
  })
  it('a rule that does not run reports an error with the reason and does not stop the others', async () => {
    const out = await runDataQuality(sql, sem(
      rule('bad_syntax', 'SELEC 1'),
      rule('bad_table', 'SELECT * FROM secret'),
      rule('bad_file', "SELECT * FROM read_csv('x.csv')"),
      rule('two', 'SELECT 1; SELECT 2'),
      rule('fine', 'SELECT id FROM t'),
    ), ['t'])
    expect(out.map((r) => [r.id, r.status])).toEqual([['bad_syntax', 'error'], ['bad_table', 'error'], ['bad_file', 'error'], ['two', 'error'], ['fine', 'warn']])
    expect(out[0]?.error).toMatch(/does not parse/i)
    expect(out[1]?.error).toMatch(/not available/i)
    expect(out[2]?.error).toMatch(/not allowed/i)
    expect(out[3]?.error).toMatch(/only one select/i)
    expect(out[0]?.count).toBeNull()
  })
  it('a runtime error (bad cast) is reported, not thrown', async () => {
    const out = await runDataQuality(sql, sem(rule('cast', "SELECT CAST('x' AS INTEGER)")), [])
    expect(out[0]).toMatchObject({ status: 'error', count: null })
    expect(out[0]?.error).toMatch(/conver/i)
  })
  it('no rules gives an empty list', async () => {
    expect(await runDataQuality(sql, {}, [])).toEqual([])
  })
})
