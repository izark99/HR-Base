// Datasets and dimensions of the semantic layer (T2.2). A dataset is a base table or a tier-3 SQL view; a view may
// use base tables and other datasets. A dimension is a column or one SQL expression of a dataset, optionally cut
// into bins and sorted by an explicit value list.
import type { Label, SemanticConfig } from '../config/types'
import { checkExpression, type SqlEngine } from '../pipeline/sql'
import { SandboxError, parseSelect, runSelect, checkAst } from './sandbox'

type Dataset = NonNullable<SemanticConfig['datasets']>[number]
type Dimension = NonNullable<SemanticConfig['dimensions']>[number]
export type Lang = 'vi' | 'en'

export interface DatasetError {
  dataset: string
  message: string
}
export interface DatasetsResult {
  /** Every name a query may use now: base tables plus the datasets that were created. */
  tables: string[]
  errors: DatasetError[]
}

const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Creates one temp view per dataset (replacing earlier ones). Views may reference each other in any order. */
export async function createDatasets(sql: SqlEngine, datasets: readonly Dataset[], baseTables: readonly string[]): Promise<DatasetsResult> {
  const base = new Set(baseTables.map((t) => t.toLowerCase()))
  const known = new Set(base)
  const errors: DatasetError[] = []
  let pending: Dataset[] = []
  for (const d of datasets) {
    if (base.has(d.id.toLowerCase())) errors.push({ dataset: d.id, message: `"${d.id}" is already a table name; choose another dataset id` })
    else pending.push(d)
  }
  const create = async (id: string, select: string) => sql.exec(`CREATE OR REPLACE TEMP VIEW ${ident(id)} AS ${select}`)
  while (pending.length > 0) {
    const waiting: Dataset[] = []
    const ids = new Set(pending.map((d) => d.id.toLowerCase()))
    for (const d of pending) {
      try {
        if (d.table !== undefined) {
          if (!base.has(d.table.toLowerCase())) throw new SandboxError(`Table "${d.table}" is not available as a dataset source`, 'table')
          await create(d.id, `SELECT * FROM ${ident(d.table)}`)
        } else {
          const { cleaned, node } = await parseSelect(sql, d.sql ?? '')
          checkAst(node, known)
          await create(d.id, cleaned)
        }
        known.add(d.id.toLowerCase())
      } catch (e) {
        const missing = /^Table "([^"]+)"/.exec(msg(e))?.[1]?.toLowerCase()
        if (e instanceof SandboxError && e.code === 'table' && missing !== undefined && ids.has(missing) && missing !== d.id.toLowerCase()) waiting.push(d)
        else errors.push({ dataset: d.id, message: msg(e) })
      }
    }
    if (waiting.length === pending.length) {
      for (const d of waiting) errors.push({ dataset: d.id, message: 'Dataset cycle: it needs a dataset that depends on it, or one that failed (table not available)' })
      break
    }
    pending = waiting
  }
  return { tables: [...known], errors }
}

export interface DimensionSql {
  /** SQL expression for the value shown (bins give the bin label). */
  select: string
  /** ORDER BY terms for the configured sort order. `ref` is how the query names the value (its select alias). */
  orderBy(ref: string): string[]
}

const label = (l: Label, lang: Lang) => l[lang]

/** SQL for one dimension. Sort order: bin order, else the `sort` list first, then the rest alphabetically, nulls last. */
export function dimensionSql(d: Dimension, lang: Lang): DimensionSql {
  const value = d.column !== undefined ? ident(d.column) : `(${d.expression ?? 'NULL'})`
  let select = value
  let order = d.sort ?? []
  if (d.bins && d.bins.length > 0) {
    const branches = d.bins.map((b) => {
      const cond = [b.min !== undefined ? `${value} >= ${b.min}` : '', b.max !== undefined ? `${value} < ${b.max}` : ''].filter(Boolean).join(' AND ')
      return `WHEN ${cond || 'TRUE'} THEN ${q(label(b.label, lang))}`
    })
    select = `CASE WHEN ${value} IS NULL THEN NULL ${branches.join(' ')} END`
    order = d.bins.map((b) => label(b.label, lang))
  }
  if (order.length === 0) return { select, orderBy: (ref) => [`${ref} NULLS LAST`] }
  const list = order.map(q).join(', ')
  return {
    select,
    orderBy: (ref) => [`CASE WHEN ${ref} IS NULL THEN 1000001 ELSE coalesce(array_position([${list}], CAST(${ref} AS VARCHAR)), 1000000) END`, `CAST(${ref} AS VARCHAR) NULLS LAST`],
  }
}

/** Throws with a readable message when the dimension cannot be used: shape, bins, expression guard, and a dry run. */
export async function checkDimension(sql: SqlEngine, d: Dimension, tables: readonly string[]): Promise<void> {
  if ((d.column === undefined) === (d.expression === undefined)) throw new Error(`Dimension "${d.id}" needs a column or an expression, not both and not neither`)
  if (!tables.some((t) => t.toLowerCase() === d.dataset.toLowerCase())) throw new Error(`Dimension "${d.id}": dataset "${d.dataset}" is not available`)
  for (const b of d.bins ?? []) {
    if (b.min === undefined && b.max === undefined) throw new Error(`Dimension "${d.id}": bin "${b.label.en}" needs a min or a max`)
    if (b.min !== undefined && b.max !== undefined && b.min >= b.max) throw new Error(`Dimension "${d.id}": bin "${b.label.en}" has min not below max`)
  }
  if (d.expression !== undefined) await checkExpression(sql, d.expression)
  const { select } = dimensionSql(d, 'en')
  await runSelect(sql, `SELECT ${select} AS v FROM ${ident(d.dataset)} LIMIT 0`, { tables })
}
