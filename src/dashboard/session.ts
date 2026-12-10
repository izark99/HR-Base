// The dashboard's query session (T4.2): one engine that holds every loaded year, rebuilt only when the library or the
// config changes, never per filter or time-control change (SPEC: refresh under 1 s). Runs in the data worker with a
// locked in-memory DuckDB; tests give it a Node engine.
import type { SemanticConfig } from '../config/types'
import type { Lang } from '../i18n/i18n'
import type { LibraryStore } from '../library/core'
import { listLibrary, loadYears as loadLibraryYears } from '../library/core'
import type { SqlEngine } from '../pipeline/sql'
import { loadYears } from '../report/build'
import { dimensionValues, runMonthly } from '../semantic/metrics'
import { stoppable } from '../semantic/dryrun'

export interface SessionEngine extends SqlEngine {
  interrupt: () => Promise<void> | void
  close: () => Promise<void>
}
export interface Query {
  metrics: string[]
  dims: string[]
}
export interface FilterValue {
  dim: string
  values: string[]
}
export interface SessionResult {
  /** Values each requested dimension offers a filter, in the dimension's order (empty without data). */
  values: Record<string, string[]>
  /** Months with headcount or pay rows, sorted. Empty when no report is loaded. */
  months: string[]
  /** One row set per query, in order (period, `d_<dim>` and `m_<metric>` columns). */
  results: Record<string, unknown>[][]
}

export class DashboardSession {
  private key = ''
  private engine: SessionEngine | null = null
  private guard: ReturnType<typeof stoppable> | null = null
  private months: string[] = []
  private valueCache = new Map<string, string[]>()
  /** How many times the engine was built (tests check that a filter or a time change does not rebuild). */
  builds = 0

  constructor(
    private readonly open: () => Promise<SessionEngine>,
    private readonly store: LibraryStore,
  ) {}

  private async ensure(semantic: SemanticConfig): Promise<SqlEngine> {
    const entries = await listLibrary(this.store)
    const key = `${entries.map((e) => `${e.year}:${e.hash}`).join(',')}#${JSON.stringify(semantic)}`
    if (this.engine && this.guard && !this.guard.stopped() && key === this.key) return this.guard.engine
    await this.close()
    const years = await loadLibraryYears(this.store)
    const engine = await this.open()
    const guard = stoppable(engine)
    try {
      await loadYears(guard.engine, semantic, years)
      const rows = await guard.engine.query(`SELECT DISTINCT period FROM (SELECT period FROM hc UNION SELECT period FROM pay_items) ORDER BY period`)
      this.months = rows.map((r) => String(r['period']))
    } catch (e) {
      await engine.close().catch(() => undefined)
      throw e
    }
    this.builds++
    this.engine = engine
    this.guard = guard
    this.key = key
    return guard.engine
  }

  async run(semantic: SemanticConfig, queries: Query[], lang: Lang, filters: FilterValue[] = [], valueDims: string[] = []): Promise<SessionResult> {
    // Nothing loaded: there are no tables to build views on, and the answer to every query is no rows
    if ((await listLibrary(this.store)).length === 0) {
      await this.close()
      return { months: [], results: queries.map(() => []), values: Object.fromEntries(valueDims.map((d) => [d, []])) }
    }
    const sql = await this.ensure(semantic)
    const results: Record<string, unknown>[][] = []
    try {
      for (const q of queries) results.push((await runMonthly(sql, semantic, { metrics: q.metrics, dims: q.dims, lang, ...(filters.length > 0 ? { filters } : {}) })).rows)
    } catch (e) {
      // A query that timed out ended the engine: the next call builds a fresh one
      if (this.guard?.stopped()) await this.close()
      throw e
    }
    const values: Record<string, string[]> = {}
    for (const d of valueDims) {
      const k = `${this.key}|${lang}|${d}`
      values[d] = this.valueCache.get(k) ?? (await dimensionValues(sql, semantic, d, lang))
      this.valueCache.set(k, values[d])
    }
    return { months: this.months, results, values }
  }

  async close(): Promise<void> {
    const e = this.engine
    this.engine = null
    this.guard = null
    this.key = ''
    this.valueCache.clear()
    if (e) await e.close().catch(() => undefined)
  }
}

export { loadLibraryYears }
