// Publish dry run (T2.8). Runs every piece of SQL in a bundle against EMPTY tables with the columns the pipeline would
// produce, so a typo, a missing column or a wrong type is caught before users see the version. No HR data is needed
// and nothing leaves the browser. The result is a flat error list the screen can show.
import type { ColumnType, ConfigBundle, PipelineConfig, SemanticConfig } from '../config/types'
import { checkExpression, type SqlEngine } from '../pipeline/sql'
import { checkDimension, createDatasets } from './datasets'
import { loadLookups, loadSettings } from './load'
import { expressionRefs, metricRefs } from './rules'
import { runMonthly } from './metrics'
import { runDataQuality } from './quality'

export interface DryRunError {
  /** Which object: `semantic.metrics.<id>`, `semantic.datasets.<id>` and so on. */
  where: string
  /** The object id, for jumping to its editor. */
  id: string
  kind: 'pipeline' | 'dataset' | 'dimension' | 'metric' | 'data_quality'
  message: string
}

// The pipeline evaluates derive SQL on these types (see sql.ts); stored tables then hold dates as text
const SQL_TYPE: Record<ColumnType, string> = { text: 'VARCHAR', integer: 'BIGINT', number: 'DOUBLE', amount: 'BIGINT', date: 'DATE', boolean: 'BOOLEAN' }
export const STOPPED = 'The check stopped: a query ran too long'

/** Wraps an engine so that after interrupt() every call fails at once (the browser engine's worker is gone then). */
export function stoppable(e: SqlEngine & { interrupt: () => Promise<void> | void }): { engine: SqlEngine; stopped: () => boolean } {
  let stopped = false
  const dead = () => Promise.reject(new Error(STOPPED))
  return {
    stopped: () => stopped,
    engine: {
      exec: (sql) => (stopped ? dead() : e.exec(sql)),
      query: (sql) => (stopped ? dead() : e.query(sql)),
      interrupt: () => {
        stopped = true
        return e.interrupt()
      },
    },
  }
}

const ident = (s: string) => `"${s.replaceAll('"', '""')}"`
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Creates one empty table per pipeline target, with the columns and types the steps produce. Returns table names and errors. */
export async function createEmptyTables(sql: SqlEngine, pipeline: PipelineConfig | undefined): Promise<{ tables: string[]; errors: DryRunError[] }> {
  const errors: DryRunError[] = []
  const made = new Set<string>()
  for (const source of pipeline?.sources ?? []) {
    const target = source.steps.find((s) => s.type === 'target')
    if (target?.type !== 'target') continue
    const cols = new Map<string, string>([['period', 'VARCHAR'], ['source', 'VARCHAR']])
    for (const s of source.steps) {
      if (s.type === 'columns') for (const c of s.columns) cols.set(c.id, SQL_TYPE[c.type])
      if (s.type === 'lookup') for (const o of s.outputs) cols.set(o.column, 'VARCHAR')
      if (s.type === 'unpivot') {
        cols.set(s.name_column, 'VARCHAR')
        cols.set(s.value_column, s.value_type === 'text' ? 'VARCHAR' : 'DOUBLE')
      }
    }
    const name = ident(target.table)
    try {
      // First source for a table creates it; further sources add the columns it lacks
      if (!made.has(target.table)) {
        await sql.exec(`CREATE OR REPLACE TABLE ${name} (${[...cols].map(([c, t]) => `${ident(c)} ${t}`).join(', ')})`)
        made.add(target.table)
      }
      // Derived columns take the type DuckDB infers from their SQL
      for (const s of source.steps) {
        if (s.type !== 'derive') continue
        await checkExpression(sql, s.sql)
        await sql.exec(`CREATE OR REPLACE TABLE ${name} AS SELECT *, (${s.sql}) AS ${ident(s.column)} FROM ${name} LIMIT 0`)
      }
      // Stored tables hold dates and timestamps as text and decimals as doubles
      const types = await sql.query(`SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_name = '${target.table.replaceAll("'", "''")}' AND table_schema = 'main'`)
      const fix = types.map((r) => {
        const c = ident(String(r['c']))
        const t = String(r['t'])
        return /^(DATE|TIMESTAMP)/.test(t) ? `CAST(${c} AS VARCHAR) AS ${c}` : /^(DECIMAL|HUGEINT|UHUGEINT)/.test(t) ? `CAST(${c} AS DOUBLE) AS ${c}` : c
      })
      await sql.exec(`CREATE OR REPLACE TABLE ${name} AS SELECT ${fix.join(', ')} FROM ${name} LIMIT 0`)
    } catch (e) {
      errors.push({ where: `pipeline.sources.${source.id}`, id: source.id, kind: 'pipeline', message: `Table "${target.table}": ${msg(e)}` })
    }
  }
  return { tables: [...made], errors }
}

/** Dimensions a metric needs, found through the metrics it uses. */
function neededDims(semantic: SemanticConfig, id: string): string[] {
  const all = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
  const seen = new Set<string>()
  const dims = new Set<string>()
  const visit = (mid: string) => {
    const m = all.get(mid)
    if (!m || seen.has(mid)) return
    seen.add(mid)
    for (const d of expressionRefs(m.expression ?? '').dims) dims.add(d)
    for (const r of metricRefs(m)) visit(r.metric)
  }
  visit(id)
  return [...dims]
}

/** Runs every dataset, dimension, metric and data-quality SQL of the bundle on empty tables. Empty list = ready to publish. */
export async function dryRunBundle(sql: SqlEngine, bundle: Pick<ConfigBundle, 'pipeline' | 'semantic'>): Promise<DryRunError[]> {
  const semantic: SemanticConfig = bundle.semantic ?? {}
  const empty = await createEmptyTables(sql, bundle.pipeline)
  const errors = [...empty.errors]
  const lookups = semantic.lookups ?? []
  await loadLookups(sql, lookups)
  await loadSettings(sql, semantic.settings)
  const base = [...empty.tables, ...lookups.map((l) => l.id), 'settings']

  const made = await createDatasets(sql, semantic.datasets ?? [], base)
  for (const e of made.errors) errors.push({ where: `semantic.datasets.${e.dataset}`, id: e.dataset, kind: 'dataset', message: e.message })
  const failed = new Set(made.errors.map((e) => e.dataset))

  for (const d of semantic.dimensions ?? []) {
    if (failed.has(d.dataset)) continue
    try {
      await checkDimension(sql, d, made.tables)
    } catch (e) {
      errors.push({ where: `semantic.dimensions.${d.id}`, id: d.id, kind: 'dimension', message: msg(e) })
    }
  }
  // A timeout ends the engine: report it once instead of blaming every later metric
  let halted = false
  for (const m of semantic.metrics ?? []) {
    try {
      await runMonthly(sql, semantic, { metrics: [m.id], dims: neededDims(semantic, m.id) })
    } catch (e) {
      if (msg(e).includes(STOPPED)) {
        halted = true
        errors.push({ where: `semantic.metrics.${m.id}`, id: m.id, kind: 'metric', message: `${m.id}: ${STOPPED}` })
        break
      }
      errors.push({ where: `semantic.metrics.${m.id}`, id: m.id, kind: 'metric', message: msg(e) })
    }
  }
  for (const r of halted ? [] : await runDataQuality(sql, semantic, made.tables, { sampleRows: 0 })) {
    if (r.status === 'error') errors.push({ where: `semantic.data_quality.${r.id}`, id: r.id, kind: 'data_quality', message: r.error ?? 'The rule cannot run' })
  }
  return errors
}
