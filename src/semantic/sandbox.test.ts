// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { DEFAULT_LIMITS, SandboxError, runSelect, validateSelect } from './sandbox'

let sql: SqlEngine
const tables = ['hc', 'pay_items']
beforeAll(async () => {
  sql = await createNodeSql()
  await sql.exec('CREATE TABLE hc AS SELECT i AS n, \'Active\' AS status FROM range(20) t(i)')
  await sql.exec("CREATE TABLE pay_items AS SELECT i AS n, 100 AS amount FROM range(5) t(i)")
  await sql.exec("CREATE TABLE secret_table AS SELECT 1 AS x")
}, 60_000)

const refused = (text: string, msg: RegExp) => expect(validateSelect(sql, text, tables)).rejects.toThrow(msg)

describe('SQL sandbox: statements', () => {
  it('limits are the spec values', () => {
    expect(DEFAULT_LIMITS).toEqual({ rowCap: 100_000, timeoutMs: 10_000 })
  })
  it.each([
    'SELECT 1',
    'SELECT 1;',
    'SELECT n, status FROM hc WHERE status = \'Active\'',
    'WITH a AS (SELECT n FROM hc), b AS (SELECT n FROM a) SELECT count(*) FROM b',
    'SELECT h.n, p.amount FROM hc h JOIN pay_items p ON p.n = h.n',
    'SELECT * FROM range(3)',
    'SELECT * FROM generate_series(1, 3)',
    'SELECT * FROM (VALUES (1), (2)) v(x)',
    'SELECT count(*) FROM hc WHERE n IN (SELECT n FROM pay_items)',
    'SELECT 1 -- trailing comment',
  ])('accepts %s', async (text) => {
    await expect(validateSelect(sql, text, tables)).resolves.toBeTypeOf('string')
  })

  it('refuses COPY', () => refused("COPY (SELECT 1) TO 'out.csv'", /only one select/i))
  it('refuses ATTACH', () => refused("ATTACH 'other.db'", /only one select/i))
  it('refuses read_csv', () => refused("SELECT * FROM read_csv('data.csv')", /not allowed/i))
  it('refuses INSTALL', () => refused('INSTALL httpfs', /only one select/i))
  it('refuses a second statement', () => refused('SELECT 1; SELECT 2', /only one select/i))

  it.each([
    ['LOAD httpfs'],
    ['PRAGMA version'],
    ['SET enable_external_access = true'],
    ['DESCRIBE SELECT 1'],
    ['SUMMARIZE hc'],
    ['EXPLAIN SELECT 1'],
    ['CREATE TABLE t AS SELECT 1'],
    ['DROP TABLE hc'],
    ['INSERT INTO hc VALUES (1, \'x\')'],
    ['SELECT 1; DROP TABLE hc'],
    ['SELECT 1;;'],
  ])('refuses %s', async (text) => {
    await expect(validateSelect(sql, text, tables)).rejects.toThrow(SandboxError)
  })

  it('refuses empty text and syntax errors with a readable message', async () => {
    await refused('', /empty/i)
    await refused('   ;  ', /empty/i)
    await refused('SELEC 1', /does not parse/i)
  })
})

describe('SQL sandbox: tables and functions', () => {
  it('refuses a table outside the dataset list', () => refused('SELECT * FROM secret_table', /table "secret_table" is not available/i))
  it('refuses schema-qualified tables', async () => {
    await refused('SELECT * FROM main.hc', /not available/i)
    await refused('SELECT * FROM information_schema.tables', /not available/i)
  })
  it('refuses file replacement scans', () => refused("SELECT * FROM 'data.csv'", /not available/i))
  it('refuses table functions outside the allowlist', async () => {
    await refused('SELECT * FROM duckdb_settings()', /not allowed/i)
    await refused("SELECT * FROM glob('*')", /not allowed/i)
    await refused("SELECT * FROM read_parquet('x.parquet')", /not allowed/i)
  })
  it('refuses PIVOT and other table forms it does not know', () => refused('SELECT * FROM hc PIVOT (count(*) FOR status IN (\'Active\'))', /not allowed/i))
  it('refuses file and system scalar functions anywhere in the query', async () => {
    await refused("SELECT read_text('/etc/hostname')", /not allowed/i)
    await refused("SELECT getenv('HOME')", /not allowed/i)
    await refused("SELECT current_setting('enable_external_access')", /not allowed/i)
    await refused("SELECT n FROM hc WHERE n IN (SELECT length(read_text('x')) FROM pay_items)", /not allowed/i)
  })
  it('a CTE name is a known table inside its own query only by being defined there', async () => {
    await expect(validateSelect(sql, 'WITH x AS (SELECT 1 AS a) SELECT * FROM x', tables)).resolves.toBeTypeOf('string')
    await refused('SELECT * FROM x', /not available/i)
  })
  it('refuses a CTE that shadows a table it is not allowed to read (scoping, not a global name set)', async () => {
    const only = ['hc']
    for (const text of [
      'WITH pay_items AS (SELECT * FROM pay_items) SELECT * FROM pay_items',
      'SELECT * FROM (WITH pay_items AS (SELECT 1 AS a) SELECT a FROM pay_items) x, pay_items',
      'SELECT (WITH pay_items AS (SELECT 1) SELECT 1) AS v, (SELECT count(*) FROM pay_items) AS c',
      'WITH a AS (SELECT * FROM b), b AS (SELECT 1 AS x) SELECT * FROM a',
    ])
      await expect(validateSelect(sql, text, only), text).rejects.toThrow(/not available/i)
  })
  it('keeps what scoping allows: later CTEs see earlier ones, the body sees all, a recursive CTE sees itself', async () => {
    await expect(validateSelect(sql, 'WITH a AS (SELECT 1 AS x), b AS (SELECT x FROM a) SELECT * FROM b, a', ['hc'])).resolves.toBeTypeOf('string')
    await expect(validateSelect(sql, 'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 3) SELECT * FROM r', ['hc'])).resolves.toBeTypeOf('string')
    await expect(validateSelect(sql, 'SELECT * FROM (WITH a AS (SELECT 1 AS x) SELECT x FROM a) q', ['hc'])).resolves.toBeTypeOf('string')
  })
  it('table names compare without case', async () => {
    await expect(validateSelect(sql, 'SELECT count(*) FROM HC', tables)).resolves.toBeTypeOf('string')
  })
})

describe('SQL sandbox: running', () => {
  it('returns rows and column names', async () => {
    const out = await runSelect(sql, "SELECT status, count(*) AS n FROM hc GROUP BY status", { tables })
    expect(out.rows).toEqual([{ status: 'Active', n: 20 }])
    expect(out.columns).toEqual(['status', 'n'])
    expect(out.truncated).toBe(false)
  })
  it('caps rows and says so', async () => {
    const out = await runSelect(sql, 'SELECT n FROM hc ORDER BY n', { tables, rowCap: 5 })
    expect(out.rows.map((r) => r['n'])).toEqual([0, 1, 2, 3, 4])
    expect(out.truncated).toBe(true)
  })
  it('exactly rowCap rows is not truncated', async () => {
    const out = await runSelect(sql, 'SELECT n FROM hc', { tables, rowCap: 20 })
    expect(out.rows).toHaveLength(20)
    expect(out.truncated).toBe(false)
  })
  it('a trailing line comment cannot swallow the row-cap wrapper', async () => {
    const out = await runSelect(sql, 'SELECT n FROM hc ORDER BY n -- keep going', { tables, rowCap: 3 })
    expect(out.rows).toHaveLength(3)
  })
  it('a trailing semicolon is accepted and run', async () => {
    const out = await runSelect(sql, 'SELECT 1 AS one;', { tables })
    expect(out.rows).toEqual([{ one: 1 }])
  })
  it('a runtime error becomes a SandboxError with the engine message', async () => {
    await expect(runSelect(sql, "SELECT CAST('abc' AS INTEGER)", { tables })).rejects.toThrow(/could not convert|conversion/i)
    await expect(runSelect(sql, "SELECT CAST('abc' AS INTEGER)", { tables })).rejects.toBeInstanceOf(SandboxError)
  })
  it('refused text never reaches the engine', async () => {
    const seen: string[] = []
    const spy: SqlEngine = { exec: (s) => (seen.push(s), sql.exec(s)), query: (s) => (seen.push(s), sql.query(s)) }
    await expect(runSelect(spy, "SELECT * FROM read_csv('x')", { tables })).rejects.toThrow(SandboxError)
    expect(seen.some((s) => /read_csv\('x'\)/.test(s) && !/json_serialize_sql/.test(s))).toBe(false)
  })
})

describe('SQL sandbox: timeout', () => {
  const slow = (interrupted: { n: number }): SqlEngine => ({
    exec: () => new Promise(() => undefined),
    query: (s) => (/json_serialize_sql/.test(s) ? sql.query(s) : new Promise(() => undefined)),
    interrupt: () => void (interrupted.n += 1),
  })
  it('stops waiting after timeoutMs, interrupts the engine and reports a timeout (fake engine, not a real 10 s wait)', async () => {
    const interrupted = { n: 0 }
    const started = Date.now()
    await expect(runSelect(slow(interrupted), 'SELECT 1', { tables, timeoutMs: 50 })).rejects.toMatchObject({ code: 'timeout' })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(interrupted.n).toBe(1)
  })
  it('a fast query does not leave a timer behind or interrupt anything', async () => {
    const interrupted = { n: 0 }
    const engine: SqlEngine = { ...sql, interrupt: () => void (interrupted.n += 1) }
    await runSelect(engine, 'SELECT 1', { tables, timeoutMs: 50 })
    await new Promise((r) => setTimeout(r, 120))
    expect(interrupted.n).toBe(0)
  })
})

const runSelectText = (text: string) => runSelect(sql, text, { tables })

describe('engine lock-down (defence in depth, real DuckDB)', () => {
  it('external access stays off and cannot be switched on', async () => {
    await expect(sql.exec('SET enable_external_access = true')).rejects.toThrow(/cannot change configuration|locked/i)
  })
  it('the engine itself refuses file reads even when the validator is bypassed', async () => {
    await expect(sql.query("SELECT * FROM read_csv('/etc/hostname')")).rejects.toThrow(/permission|disabled|not allowed|external access/i)
  })
  it('LOAD, ATTACH and COPY fail at the engine too', async () => {
    await expect(sql.exec('LOAD httpfs')).rejects.toThrow(/disabled|permission/i)
    await expect(sql.exec("ATTACH '/tmp/x.db'")).rejects.toThrow(/disabled|permission/i)
    await expect(sql.exec("COPY (SELECT 1) TO '/tmp/x.csv'")).rejects.toThrow(/disabled|permission/i)
  })
  it('INSTALL is NOT refused by this DuckDB-WASM build (only LOAD is), so the validator is its only barrier', async () => {
    await expect(sql.exec('INSTALL httpfs')).resolves.toBeUndefined()
    await expect(runSelectText('INSTALL httpfs')).rejects.toThrow(/only one select/i)
  })
})
