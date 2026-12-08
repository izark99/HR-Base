import * as duckdb from '@duckdb/duckdb-wasm'
import { engineBundle } from '../engine/engine-urls'
import { toPlainValue, validateDbPath, validateIdent, type PlainValue } from './engine-core'

export type Row = Record<string, PlainValue>

export interface EngineOptions {
  /** Lock the configuration for good (external access off, no extension load). Use for sessions that only run queries; loadCsv then throws. */
  lock?: boolean
}

/** One DuckDB-WASM database, persisted in OPFS when the path is opfs://<name>. Lives in the data worker. */
export class Engine {
  private constructor(
    private readonly db: duckdb.AsyncDuckDB,
    private readonly conn: duckdb.AsyncDuckDBConnection,
    private readonly worker: Worker,
    private readonly locked: boolean,
  ) {}

  static async open(path: string, options: EngineOptions = {}): Promise<Engine> {
    const safe = validateDbPath(path)
    const bundle = engineBundle()
    const worker = new Worker(bundle.mainWorker)
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
    try {
      await db.instantiate(bundle.mainModule)
      await db.open({ path: safe, accessMode: duckdb.DuckDBAccessMode.READ_WRITE })
      const conn = await db.connect()
      // DuckDB cannot turn external access back on while running, and read_csv of a registered file needs it. So a
      // load session opens unlocked, and every session that only runs queries opens locked.
      if (options.lock) {
        await conn.query('LOAD json') // built in; json_serialize_sql needs it and autoload is about to be switched off
        await conn.query('SET enable_external_access = false')
        await conn.query('SET autoinstall_known_extensions = false')
        await conn.query('SET autoload_known_extensions = false')
        await conn.query('SET lock_configuration = true')
      }
      return new Engine(db, conn, worker, options.lock === true)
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

  /** Append CSV text (with a header row) to a table, creating it from the CSV on first use. Columns match by name. */
  async loadCsv(table: string, csv: string): Promise<void> {
    if (this.locked) throw new Error('This engine is locked and cannot load files')
    const t = validateIdent(table)
    const file = `load_${t}_${Date.now()}.csv`
    await this.db.registerFileText(file, csv)
    try {
      const src = `read_csv('${file}', header = true, sample_size = -1)`
      const exists = (await this.query(`SELECT count(*) AS n FROM information_schema.tables WHERE table_name = '${t}'`))[0]?.['n'] === 1
      await this.exec(exists ? `INSERT INTO ${t} BY NAME SELECT * FROM ${src}` : `CREATE TABLE ${t} AS SELECT * FROM ${src}`)
    } finally {
      await this.db.dropFile(file)
    }
  }

  /** Ends the running query by ending the DuckDB worker (the only hard stop WASM offers). The engine cannot be used afterwards. */
  interrupt(): Promise<void> {
    this.worker.terminate()
    return Promise.resolve()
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
