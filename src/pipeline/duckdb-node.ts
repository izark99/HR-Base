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
  // Lock-down: no file or network access, no extension install or load, and the configuration cannot be changed back.
  conn.query('SET enable_external_access=false')
  conn.query('SET autoinstall_known_extensions=false')
  conn.query('SET autoload_known_extensions=false')
  conn.query('SET lock_configuration=true')
  return {
    // Errors must come back as rejected promises, like the browser engine, never as synchronous throws.
    exec: (sql) => {
      try {
        conn.query(sql)
        return Promise.resolve()
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)))
      }
    },
    query: (sql) => {
      try {
        return Promise.resolve(conn.query(sql).toArray().map((r: { toJSON(): Record<string, unknown> }) => r.toJSON()))
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)))
      }
    },
  }
}
