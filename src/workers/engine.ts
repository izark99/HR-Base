import * as duckdb from '@duckdb/duckdb-wasm'
import { engineBundle } from '../engine/engine-urls'
import { toPlainValue, validateDbPath, type PlainValue } from './engine-core'

export type Row = Record<string, PlainValue>

/** One DuckDB-WASM database, persisted in OPFS when the path is opfs://<name>. Lives in the data worker. */
export class Engine {
  private constructor(
    private readonly db: duckdb.AsyncDuckDB,
    private readonly conn: duckdb.AsyncDuckDBConnection,
    private readonly worker: Worker,
  ) {}

  static async open(path: string): Promise<Engine> {
    const safe = validateDbPath(path)
    const bundle = engineBundle()
    const worker = new Worker(bundle.mainWorker)
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
    try {
      await db.instantiate(bundle.mainModule)
      await db.open({ path: safe, accessMode: duckdb.DuckDBAccessMode.READ_WRITE })
      const conn = await db.connect()
      return new Engine(db, conn, worker)
    } catch (e) {
      worker.terminate()
      throw e
    }
  }

  async exec(sql: string): Promise<void> {
    await this.conn.query(sql)
  }

  async query(sql: string): Promise<Row[]> {
    const table = await this.conn.query(sql)
    const names = table.schema.fields.map((f) => f.name)
    return table.toArray().map((r) => {
      const json = (r as { toJSON(): Record<string, unknown> }).toJSON()
      return Object.fromEntries(names.map((n) => [n, toPlainValue(json[n])]))
    })
  }

  /** Flush the write-ahead log into the database file. Call after writes you must not lose. */
  checkpoint(): Promise<void> {
    return this.exec('CHECKPOINT')
  }

  async version(): Promise<string> {
    const rows = await this.query('SELECT version() AS v')
    return String(rows[0]?.['v'] ?? '')
  }

  async close(): Promise<void> {
    await this.conn.close()
    await this.db.terminate()
    this.worker.terminate()
  }
}
