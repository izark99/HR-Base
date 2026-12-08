// DuckDB-WASM in Node for tests, gates and scripts. The browser worker provides its own SqlEngine.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { SqlEngine } from './sql'

export async function createNodeSql(): Promise<SqlEngine> {
  const require = createRequire(import.meta.url)
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs')
  const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs'))
  const db = await duckdb.createDuckDB({ eh: { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: null } }, new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), duckdb.NODE_RUNTIME)
  await db.instantiate(() => undefined)
  const conn = db.connect()
  conn.query('LOAD json')
  conn.query('SET enable_external_access=false')
  return {
    exec: (sql) => {
      conn.query(sql)
      return Promise.resolve()
    },
    query: (sql) => Promise.resolve(conn.query(sql).toArray().map((r: { toJSON(): Record<string, unknown> }) => r.toJSON())),
  }
}
