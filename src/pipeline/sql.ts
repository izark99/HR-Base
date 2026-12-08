// SQL tier 2 inside the pipeline (derive and filter). This is the minimal guard of T1.5; the full SQL sandbox
// (single statement for views, blocked statements, timeout, row cap) is built in T2.1.
import type { ColumnType, DeriveStep, FilterStep, Scalar } from '../config/types'
import { toPlainValue } from '../workers/engine-core'
import type { PipelineRow } from './columns'

/** The part of a DuckDB connection the pipeline needs. Node tests and the browser worker each provide one. */
export interface SqlEngine {
  exec(sql: string): Promise<void>
  query(sql: string): Promise<Record<string, unknown>[]>
}

export class SqlStepError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SqlStepError'
  }
}

const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`
const BLOCKED = /^(read_|write_|glob$|getenv$|copy|pragma|duckdb_|sniff_|parquet_|json_serialize|query$|query_table|load_|install_|current_setting|which_secret|enable_|setenv|getvariable)/i

interface AstNode {
  [k: string]: unknown
}
function walk(node: unknown, visit: (n: AstNode) => void) {
  if (Array.isArray(node)) node.forEach((x) => walk(x, visit))
  else if (node && typeof node === 'object') {
    visit(node as AstNode)
    Object.values(node).forEach((x) => walk(x, visit))
  }
}

/** Throws when the text is not one plain SQL expression: no statement list, no subquery, no file or system function. */
export async function checkExpression(sql: SqlEngine, expr: string): Promise<void> {
  if (expr.trim() === '') throw new SqlStepError('SQL expression is empty')
  const rows = await sql.query(`SELECT json_serialize_sql(${q(`SELECT (${expr}) AS x`)}) AS j`)
  const ast = JSON.parse(String(rows[0]?.['j'])) as { error: boolean; error_message?: string; statements?: { node: AstNode }[] }
  if (ast.error) throw new SqlStepError(`SQL expression does not parse: ${ast.error_message ?? 'syntax error'}`)
  const node = ast.statements?.[0]?.node
  const select = Array.isArray(node?.['select_list']) ? (node['select_list'] as unknown[]) : []
  const from = node?.['from_table'] as AstNode | undefined
  const plain =
    ast.statements?.length === 1 && node?.['type'] === 'SELECT_NODE' && select.length === 1 && from?.['type'] === 'EMPTY' &&
    node['where_clause'] === null && node['having'] === null && (node['modifiers'] as unknown[]).length === 0
  if (!plain) throw new SqlStepError('SQL must be a single expression, not a statement')
  walk(node, (n) => {
    if (n['class'] === 'SUBQUERY') throw new SqlStepError('Subqueries are not allowed in an expression')
    const fn = n['function_name']
    if (typeof fn === 'string' && BLOCKED.test(fn)) throw new SqlStepError(`Function "${fn}" is not allowed`)
  })
}

const DUCK: Record<ColumnType, string> = { text: 'VARCHAR', number: 'DOUBLE', integer: 'BIGINT', amount: 'BIGINT', date: 'DATE', boolean: 'BOOLEAN' }

function inferType(values: Scalar[]): string {
  const v = values.filter((x) => x !== null)
  if (v.length > 0 && v.every((x) => typeof x === 'boolean')) return 'BOOLEAN'
  if (v.length > 0 && v.every((x) => typeof x === 'number')) return v.every((x) => Number.isInteger(x)) ? 'BIGINT' : 'DOUBLE'
  return 'VARCHAR'
}
function literal(v: Scalar, duck: string): string {
  if (v === null || v === undefined) return 'NULL'
  if (duck === 'DATE') return `DATE ${q(String(v))}`
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return q(v)
}

const CHUNK = 400

/** Loads the rows into a temporary table, evaluates the expressions per row, returns one value per expression and row. */
async function evaluate(
  sql: SqlEngine,
  rows: PipelineRow[],
  types: Partial<Record<string, ColumnType>>,
  exprs: string[],
  wantBoolean: boolean,
): Promise<Scalar[][]> {
  if (rows.length === 0) return []
  for (const e of exprs) await checkExpression(sql, e)
  const names = [...new Set(rows.flatMap((r) => Object.keys(r.values)))]
  const duck = names.map((n) => {
    const t = types[n]
    return t ? DUCK[t] : inferType(rows.map((r) => r.values[n] ?? null))
  })
  await sql.exec(`CREATE OR REPLACE TEMP TABLE pl_in (_rn BIGINT, ${names.map((n, i) => `${ident(n)} ${duck[i]}`).join(', ')})`)
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK).map((r, j) => `(${[i + j, ...names.map((n, c) => literal(r.values[n] ?? null, duck[c] ?? 'VARCHAR'))].join(', ')})`)
    await sql.exec(`INSERT INTO pl_in VALUES ${part.join(', ')}`)
  }
  try {
    await sql.exec(`CREATE OR REPLACE TEMP TABLE pl_out AS SELECT _rn, ${exprs.map((e, i) => `(${e}) AS ${ident(`c${i}`)}`).join(', ')} FROM pl_in`)
  } catch (e) {
    throw new SqlStepError(`SQL expression failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  const described = await sql.query('DESCRIBE pl_out')
  const kinds = new Map(described.map((d) => [String(d['column_name']), String(d['column_type'])]))
  const pick = exprs.map((_, i) => {
    const kind = kinds.get(`c${i}`) ?? ''
    if (wantBoolean && kind !== 'BOOLEAN' && kind !== 'NULL') throw new SqlStepError(`A filter expression must give true or false, not ${kind}`)
    const c = ident(`c${i}`)
    return /^(DATE|TIMESTAMP)/.test(kind) ? `CAST(${c} AS VARCHAR) AS ${c}` : /^(DECIMAL|HUGEINT|UHUGEINT)/.test(kind) ? `CAST(${c} AS DOUBLE) AS ${c}` : c
  })
  const out = await sql.query(`SELECT _rn, ${pick.join(', ')} FROM pl_out ORDER BY _rn`)
  return out.map((o) => exprs.map((_, i) => toPlainValue(o[`c${i}`])))
}

/** Adds (or replaces) one column computed by a SQL expression over the row's columns. */
export async function applyDerive(sql: SqlEngine, step: DeriveStep, rows: PipelineRow[], types: Partial<Record<string, ColumnType>>): Promise<PipelineRow[]> {
  const out = await evaluate(sql, rows, types, [step.sql], false)
  return rows.map((r, i) => ({ ...r, values: { ...r.values, [step.column]: out[i]?.[0] ?? null } }))
}

/** Marks rows for which the expression is not true. The runner rejects marked rows and lists them with the reason. */
export async function applyFilter(sql: SqlEngine, step: FilterStep, rows: PipelineRow[], types: Partial<Record<string, ColumnType>>): Promise<PipelineRow[]> {
  const out = await evaluate(sql, rows, types, [step.sql], true)
  const reason = step.reason ? `filtered out: ${step.reason.en}` : `filtered out by rule: ${step.sql}`
  return rows.map((r, i) => (out[i]?.[0] === true ? r : { ...r, issues: [...r.issues, reason] }))
}
