// Minimal D1 stand-in on node:sqlite, used only by tests.
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Param = string | number | null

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
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] }
  }
  async run() {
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
    batch: async (stmts: Stmt[]) => {
      db.exec('BEGIN')
      try {
        for (const s of stmts) await s.run()
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      return []
    },
  } as unknown as D1Database
}
