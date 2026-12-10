// Metric compiler (T2.3). Turns the metrics a caller asks for into ONE SELECT that returns the monthly series:
// one row per period (and per value of the requested dimensions), one column `m_<id>` per metric.
//
// Meaning of values: a month the metric's dataset has gives a number (count and sum are 0 when nothing matches, avg,
// min, max, median are NULL); a month the dataset does not have gives no row, so NULL means "not loaded". Windows,
// rates over a window and comparisons are built on this series by the time module (T2.4).
import type { Metric, MetricFilter, SemanticConfig } from '../config/types'
type Dimension = NonNullable<SemanticConfig['dimensions']>[number]
import { checkExpression, SqlStepError, type SqlEngine } from '../pipeline/sql'
import { dimensionSql, type Lang } from './datasets'
import { expressionRefs, metricRefs, metricRuleErrors } from './rules'
import { SandboxError, runSelect, type SandboxResult } from './sandbox'

export class MetricError extends Error {
  constructor(
    message: string,
    readonly metric?: string,
  ) {
    super(message)
    this.name = 'MetricError'
  }
}

/** What a dimension shows for rows with no value (the dashboard's filters offer it as a value). */
export const UNKNOWN_LABEL = '—'

export interface MetricRequest {
  metrics: string[]
  dims?: string[]
  /** Keep only rows whose dimension value (as shown, in `lang`) is one of `values`. Applies to metrics that read the dimension's dataset. */
  filters?: { dim: string; values: string[] }[]
  lang?: Lang
}
export interface CompiledMetrics {
  sql: string
  /** Metrics in the result: the requested ones and everything they depend on, dependencies first. */
  metrics: string[]
  /** Datasets the query reads (the table allowlist for the sandbox). */
  datasets: string[]
  columns: string[]
}

export const metricColumn = (id: string) => `m_${id}`
export const dimColumn = (id: string) => `d_${id}`

const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`

function literal(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new MetricError('A filter value must be a finite number')
    return String(v)
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'string') return q(v)
  throw new MetricError('A filter value must be text, a number or true/false')
}

function filterSql(f: MetricFilter): string {
  const c = ident(f.column)
  switch (f.op) {
    case 'is_null':
      return `${c} IS NULL`
    case 'not_null':
      return `${c} IS NOT NULL`
    case 'in':
    case 'not_in': {
      const list = Array.isArray(f.value) ? f.value : []
      if (list.length === 0) return f.op === 'in' ? 'FALSE' : 'TRUE'
      return `${c} ${f.op === 'in' ? 'IN' : 'NOT IN'} (${list.map(literal).join(', ')})`
    }
    default:
      return `${c} ${f.op} ${literal(f.value)}`
  }
}

function aggregateSql(m: Metric): string {
  const f = m.form
  if (!f) throw new MetricError('A tier 1 metric needs a form', m.id)
  const col = f.column === undefined ? undefined : ident(f.column)
  const where = (f.filters ?? []).map(filterSql).join(' AND ')
  const filter = where === '' ? '' : ` FILTER (WHERE ${where})`
  switch (f.aggregation) {
    case 'count':
      return `count(${col ?? '*'})${filter}`
    case 'count_distinct':
      return `count(DISTINCT ${col})${filter}`
    case 'sum':
      return `coalesce(sum(${col})${filter}, 0)`
    case 'median':
      return `quantile_cont(${col}, 0.5)${filter}`
    case 'ratio':
      throw new MetricError('A ratio is not an aggregation over a dataset', m.id)
    default:
      return `${f.aggregation}(${col})${filter}`
  }
}

const isLeaf = (m: Metric) => m.tier === 1 && m.form !== undefined && m.form.aggregation !== 'ratio'

/** The requested metrics and what they need, dependencies first. Throws on unknown metrics and cycles. */
function closure(metrics: Map<string, Metric>, requested: string[]): Metric[] {
  const order: Metric[] = []
  const done = new Set<string>()
  const visit = (id: string, path: string[], from?: string) => {
    const m = metrics.get(id)
    if (!m) throw new MetricError(from ? `Metric "${from}" uses unknown metric "${id}"` : `Unknown metric "${id}"`, from ?? id)
    const at = path.indexOf(id)
    if (at >= 0) throw new MetricError(`Metric "${id}": cycle: ${[...path.slice(at), id].join(' -> ')}`, id)
    if (done.has(id)) return
    for (const r of metricRefs(m)) visit(r.metric, [...path, id], id)
    done.add(id)
    order.push(m)
  }
  for (const id of requested) visit(id, [])
  return order
}

/** Builds the monthly query. Validates every expression with the SQL guard; throws MetricError with the metric id. */
export async function compileMetrics(sql: SqlEngine, semantic: SemanticConfig, req: MetricRequest): Promise<CompiledMetrics> {
  const metrics = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
  const ordered = closure(metrics, req.metrics)
  const shape = metricRuleErrors(ordered)
  if (shape.length > 0) throw new MetricError(shape.join('; '), ordered.find((m) => shape[0]?.includes(`.${m.id}:`))?.id)

  const lang = req.lang ?? 'en'
  const dimIds = [...new Set(req.dims ?? [])]
  const dims = dimIds.map((id) => {
    const d = (semantic.dimensions ?? []).find((x) => x.id === id)
    if (!d) throw new MetricError(`Unknown dimension "${id}"`)
    return d
  })
  const filterDims = new Map<string, Dimension>()
  for (const f of req.filters ?? []) {
    const d = (semantic.dimensions ?? []).find((x) => x.id === f.dim)
    if (!d) throw new MetricError(`Unknown dimension "${f.dim}" in a filter`)
    filterDims.set(f.dim, d)
  }
  const datasets = new Map((semantic.datasets ?? []).map((d) => [d.id, d]))
  const keyCols = ['period', ...dims.map((d) => dimColumn(d.id))]
  const same = (a: string, b: string) => keyCols.map((k) => `${a}.${ident(k)} IS NOT DISTINCT FROM ${b}.${ident(k)}`).join(' AND ')

  // Stage 1: one CTE per leaf, grouped by period and the requested dimensions
  const leaves = ordered.filter(isLeaf)
  const used = new Set<string>()
  const ctes: string[] = []
  for (const m of leaves) {
    const dsId = m.form?.dataset ?? ''
    const ds = datasets.get(dsId)
    if (!ds) throw new MetricError(`Metric "${m.id}" uses dataset "${dsId}", which is not defined`, m.id)
    used.add(dsId)
    for (const d of dims) {
      if (d.dataset !== dsId) throw new MetricError(`Dimension "${d.id}" belongs to dataset "${d.dataset}", but metric "${m.id}" uses dataset "${dsId}"`, m.id)
    }
    const period = ds.period_column === null ? 'CAST(NULL AS VARCHAR)' : `CAST(${ident(ds.period_column ?? 'period')} AS VARCHAR)`
    const where = (req.filters ?? [])
      .filter((f) => f.values.length > 0 && filterDims.get(f.dim)?.dataset === dsId)
      .map((f) => {
        const expr = dimensionSql(filterDims.get(f.dim) as Dimension, lang).select
        const list = f.values.filter((v) => v !== UNKNOWN_LABEL).map(q).join(', ')
        const parts = [...(list ? [`CAST(${expr} AS VARCHAR) IN (${list})`] : []), ...(f.values.includes(UNKNOWN_LABEL) ? [`${expr} IS NULL`] : [])]
        return `(${parts.join(' OR ')})`
      })
    const select = [`${period} AS "period"`, ...dims.map((d) => `${dimensionSql(d, lang).select} AS ${ident(dimColumn(d.id))}`), `${aggregateSql(m)} AS "v"`]
    ctes.push(`${ident(`l_${m.id}`)} AS (SELECT ${select.join(', ')} FROM ${ident(dsId)}${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} GROUP BY ALL)`)
  }
  const keyList = keyCols.map(ident).join(', ')
  if (leaves.length === 0) throw new MetricError('The request has no metric that reads a dataset')
  ctes.push(`keys AS (${leaves.map((m) => `SELECT ${keyList} FROM ${ident(`l_${m.id}`)}`).join(' UNION ')})`)
  const joins = leaves.map((m) => `LEFT JOIN ${ident(`l_${m.id}`)} ON ${same(ident(`l_${m.id}`), 'k')}`)
  ctes.push(`s0 AS (SELECT ${keyCols.map((k) => `k.${ident(k)}`).join(', ')}, ${leaves.map((m) => `${ident(`l_${m.id}`)}."v" AS ${ident(metricColumn(m.id))}`).join(', ')} FROM keys k ${joins.join(' ')})`)

  // Stage 2: ratios and expressions in dependency order, one CTE each
  let stage = 0
  for (const m of ordered.filter((x) => !isLeaf(x))) {
    const prevAlias = new Map<string, string>()
    const ref = (id: string, prev: boolean, plain = false) => {
      if (!prev) return `c.${ident(metricColumn(id))}`
      if (!prevAlias.has(id)) prevAlias.set(id, `p${prevAlias.size}`)
      const col = `${prevAlias.get(id)}.${ident(metricColumn(id))}`
      // A group with no row in a month that IS loaded counts 0 for counts and sums (NULL stays "month not loaded")
      const dep = metrics.get(id)
      const zero = dep !== undefined && isLeaf(dep) && ['count', 'count_distinct', 'sum'].includes(dep.form?.aggregation ?? '')
      if (plain || !zero || dims.length === 0) return col
      const prevPeriod = `strftime(CAST(c."period" || '-01' AS DATE) - INTERVAL 1 MONTH, '%Y-%m')`
      return `coalesce(${col}, CASE WHEN EXISTS (SELECT 1 FROM s${stage} AS x WHERE x."period" = ${prevPeriod} AND x.${ident(metricColumn(id))} IS NOT NULL) THEN 0 END)`
    }
    let value: string
    if (m.form?.aggregation === 'ratio') {
      const n = ref(m.form.numerator ?? '', false)
      const d = ref(m.form.denominator ?? '', false)
      value = `CASE WHEN ${n} IS NULL OR ${d} IS NULL THEN NULL WHEN ${d} = 0 THEN 0 ELSE CAST(${n} AS DOUBLE) / ${d} END`
    } else {
      const text = m.expression ?? ''
      const found = expressionRefs(text)
      for (const id of found.dims) {
        if (!dimIds.includes(id)) throw new MetricError(`Metric "${m.id}" uses dimension "${id}", which is not in the query`, m.id)
      }
      const subst = (plain: boolean) =>
        text
          .replace(/\{\{\s*([a-z0-9_-]+)\s*(:prev)?\s*\}\}/g, (_, id: string, p: string | undefined) => ref(id, p !== undefined, plain))
          .replace(/\[\[\s*([a-z0-9_-]+)\s*\]\]/g, (_, id: string) => `c.${ident(dimColumn(id))}`)
      value = subst(false)
      try {
        // The guard sees the admin's expression with plain column references; the generated lookups are added after it
        await checkExpression(sql, subst(true))
      } catch (e) {
        if (e instanceof SqlStepError || e instanceof SandboxError) throw new MetricError(`Metric "${m.id}": ${e.message}`, m.id)
        throw e
      }
    }
    const prevJoins = [...prevAlias.values()].map(
      (a) => `LEFT JOIN s${stage} AS ${a} ON ${a}."period" = strftime(CAST(c."period" || '-01' AS DATE) - INTERVAL 1 MONTH, '%Y-%m') AND ${dims.map((d) => `${a}.${ident(dimColumn(d.id))} IS NOT DISTINCT FROM c.${ident(dimColumn(d.id))}`).concat('TRUE').join(' AND ')}`,
    )
    ctes.push(`s${stage + 1} AS (SELECT c.*, ${value} AS ${ident(metricColumn(m.id))} FROM s${stage} AS c ${prevJoins.join(' ')})`)
    stage += 1
  }

  const columns = [...keyCols, ...ordered.map((m) => metricColumn(m.id))]
  const text = `WITH ${ctes.join(',\n')}\nSELECT ${columns.map(ident).join(', ')} FROM s${stage} ORDER BY "period" NULLS LAST${dims.map((d) => `, ${ident(dimColumn(d.id))} NULLS LAST`).join('')}`
  return { sql: text, metrics: ordered.map((m) => m.id), datasets: [...used], columns }
}

/** Compiles and runs the monthly query through the SQL sandbox (row cap and timeout apply). */
export async function runMonthly(sql: SqlEngine, semantic: SemanticConfig, req: MetricRequest): Promise<SandboxResult> {
  const compiled = await compileMetrics(sql, semantic, req)
  return runSelect(sql, compiled.sql, { tables: compiled.datasets })
}

/** The values a filter on this dimension offers: every value in its dataset, in the dimension's order; no value is the unknown label. */
export async function dimensionValues(sql: SqlEngine, semantic: SemanticConfig, dimId: string, lang: Lang): Promise<string[]> {
  const d = (semantic.dimensions ?? []).find((x) => x.id === dimId)
  if (!d) throw new MetricError(`Unknown dimension "${dimId}"`)
  const { select, orderBy } = dimensionSql(d, lang)
  const query = `SELECT DISTINCT CAST(${select} AS VARCHAR) AS "v" FROM ${ident(d.dataset)} ORDER BY ${orderBy('"v"').join(', ')}`
  const out = await runSelect(sql, query, { tables: [d.dataset] })
  return out.rows.map((r) => (r['v'] === null || r['v'] === undefined ? UNKNOWN_LABEL : String(r['v'])))
}
