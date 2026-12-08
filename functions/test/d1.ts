// Minimal D1 stand-in on node:sqlite, used only by tests.
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Param = string | number | null

/** D1 is a network call: every statement yields to the event loop, so concurrent requests really interleave. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0))

class Stmt {
  params: Param[] = []
  constructor(
    readonly db: DatabaseSync,
    readonly sql: string,
  ) {}
  bind(...p: Param[]) {
    this.params = p
    return this
  }
  async first<T>(): Promise<T | null> {
    await tick()
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null
  }
  async all<T>() {
    await tick()
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] }
  }
  async run() {
    await tick()
    return this.runNow()
  }
  runNow() {
    const r = this.db.prepare(this.sql).run(...this.params)
    return { success: true, meta: { changes: Number(r.changes) } }
  }
}

export function createTestDb(): D1Database {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = join(import.meta.dirname, '..', '..', 'migrations')
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(dir, f), 'utf8'))
  }
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    // A D1 batch is one atomic unit: nothing else runs between its statements.
    batch: async (stmts: Stmt[]) => {
      await tick()
      db.exec('BEGIN')
      try {
        const out = stmts.map((st) => st.runNow())
        db.exec('COMMIT')
        return out
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  } as unknown as D1Database
}
