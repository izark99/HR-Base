// SQL sandbox (T2.1). Every SQL text an admin can write (views, metrics, data-quality rules, pipeline expressions) is
// validated here before it reaches DuckDB: one SELECT/WITH statement (checked with json_serialize_sql), tables only
// from an allowlist, no file or system functions, a row cap and a timeout. DuckDB itself is also locked down
// (external access off, configuration locked) as a second layer.
import type { SqlEngine } from '../pipeline/sql'
import { toPlainValue, type PlainValue } from '../workers/engine-core'

export const DEFAULT_LIMITS = { rowCap: 100_000, timeoutMs: 10_000 } as const

export type SandboxErrorCode = 'empty' | 'syntax' | 'statement' | 'table' | 'function' | 'timeout' | 'runtime'

export class SandboxError extends Error {
  constructor(
    message: string,
    readonly code: SandboxErrorCode,
  ) {
    super(message)
    this.name = 'SandboxError'
  }
}

/** Scalar and table functions that read files, change settings or run text as SQL. */
export const BLOCKED_FUNCTION =
  /^(read_|write_|glob$|getenv$|copy|pragma|duckdb_|sniff_|parquet_|json_serialize|query$|query_table|load_|install_|current_setting|which_secret|enable_|setenv|getvariable)/i
/** Table functions a query may use in FROM (month spines and list expansion). */
const TABLE_FUNCTIONS = new Set(['range', 'generate_series', 'unnest'])
/** FROM-clause node types that are refused outright. BASE_TABLE and TABLE_FUNCTION are checked by name. */
const REFUSED_FROM = new Set(['SHOW_REF', 'PIVOT', 'COLUMN_DATA', 'CTE'])

export interface AstNode {
  [k: string]: unknown
}
export function walkAst(node: unknown, visit: (n: AstNode) => void): void {
  if (Array.isArray(node)) node.forEach((x) => walkAst(x, visit))
  else if (node && typeof node === 'object') {
    visit(node as AstNode)
    Object.values(node).forEach((x) => walkAst(x, visit))
  }
}

const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const ident = (s: string) => `"${s.replaceAll('"', '""')}"`

interface CteEntry {
  key?: unknown
  value?: { query?: { node?: AstNode } }
}

/**
 * Checks a parsed statement against the table allowlist and the function blocklist. Throws SandboxError.
 * CTE names follow SQL scoping: a name is visible in the SELECT that defines it, and inside later CTE bodies of the
 * same WITH; a plain CTE cannot see itself (only a recursive one can), and nothing leaks out of a subquery. A CTE named
 * like a real table therefore never lets that table through.
 */
export function checkAst(node: unknown, tables: ReadonlySet<string>): void {
  const visit = (x: unknown, scope: ReadonlySet<string>): void => {
    if (Array.isArray(x)) {
      for (const item of x) visit(item, scope)
      return
    }
    if (!x || typeof x !== 'object') return
    const n = x as AstNode
    let here = scope
    const cte = n['cte_map'] as { map?: CteEntry[] } | undefined
    if (cte?.map && cte.map.length > 0) {
      const grown = new Set(scope)
      for (const e of cte.map) {
        const key = typeof e.key === 'string' ? e.key.toLowerCase() : ''
        const body = e.value?.query?.node
        const recursive = body?.['type'] === 'RECURSIVE_CTE_NODE'
        visit(e.value, recursive && key !== '' ? new Set([...grown, key]) : grown)
        if (key !== '') grown.add(key)
      }
      here = grown
    }
    checkNode(n, here)
    for (const [k, v] of Object.entries(n)) if (k !== 'cte_map') visit(v, here)
  }
  const checkNode = (n: AstNode, known: ReadonlySet<string>): void => {
    const type = n['type']
    if (type === 'BASE_TABLE') {
      const schema = String(n['schema_name'] ?? '')
      const catalog = String(n['catalog_name'] ?? '')
      const name = String(n['table_name'] ?? '')
      const full = [catalog, schema, name].filter((s) => s !== '').join('.')
      if (schema !== '' || catalog !== '' || !known.has(name.toLowerCase())) throw new SandboxError(`Table "${full}" is not available here`, 'table')
    } else if (type === 'TABLE_FUNCTION') {
      const fn = String((n['function'] as AstNode | undefined)?.['function_name'] ?? '')
      if (!TABLE_FUNCTIONS.has(fn.toLowerCase())) throw new SandboxError(`Function "${fn}" is not allowed`, 'function')
    } else if (typeof type === 'string' && REFUSED_FROM.has(type)) {
      throw new SandboxError(`${type} is not allowed in a query`, 'statement')
    }
    const fn = n['function_name']
    if (typeof fn === 'string' && BLOCKED_FUNCTION.test(fn)) throw new SandboxError(`Function "${fn}" is not allowed`, 'function')
  }
  visit(node, new Set([...tables].map((t) => t.toLowerCase())))
}

interface Serialized {
  error: boolean
  error_message?: string
  statements?: { node: AstNode }[]
}

/** Parses the text with DuckDB and returns the AST of its single SELECT. Throws SandboxError for anything else. */
export async function parseSelect(sql: SqlEngine, text: string): Promise<{ cleaned: string; node: AstNode }> {
  let cleaned = text.trim()
  if (cleaned.endsWith(';')) cleaned = cleaned.slice(0, -1).trimEnd()
  if (cleaned === '') throw new SandboxError('SQL is empty', 'empty')
  if (cleaned.endsWith(';')) throw new SandboxError('Only one SELECT or WITH statement is allowed', 'statement')
  const rows = await sql.query(`SELECT json_serialize_sql(${q(cleaned)}) AS j`)
  const ast = JSON.parse(String(rows[0]?.['j'])) as Serialized
  if (ast.error) {
    const msg = ast.error_message ?? 'syntax error'
    if (/only select statements/i.test(msg)) throw new SandboxError('Only one SELECT or WITH statement is allowed', 'statement')
    throw new SandboxError(`SQL does not parse: ${msg.split('\n')[0]?.slice(0, 200) ?? msg}`, 'syntax')
  }
  const statements = ast.statements ?? []
  const node = statements[0]?.node
  if (statements.length !== 1 || !node) throw new SandboxError('Only one SELECT or WITH statement is allowed', 'statement')
  return { cleaned, node }
}

/** Validates a SELECT/WITH text against the allowed tables. Returns the text without its trailing semicolon. */
export async function validateSelect(sql: SqlEngine, text: string, tables: Iterable<string>): Promise<string> {
  const { cleaned, node } = await parseSelect(sql, text)
  checkAst(node, new Set([...tables].map((t) => t.toLowerCase())))
  return cleaned
}

export interface SandboxOptions {
  tables: Iterable<string>
  rowCap?: number
  timeoutMs?: number
}
export interface SandboxResult {
  columns: string[]
  rows: Record<string, PlainValue>[]
  /** True when the query had more rows than the cap; the extra rows are dropped. */
  truncated: boolean
}

async function withTimeout<T>(engine: SqlEngine, ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void Promise.resolve(engine.interrupt?.()).catch(() => undefined)
      reject(new SandboxError(`The query ran longer than ${ms / 1000} s and was stopped`, 'timeout'))
    }, ms)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
    work.catch(() => undefined)
  }
}

async function execute(sql: SqlEngine, text: string, opts: SandboxOptions): Promise<SandboxResult> {
  const cap = opts.rowCap ?? DEFAULT_LIMITS.rowCap
  const cleaned = await validateSelect(sql, text, opts.tables)
  // The validated text is wrapped on its own lines so a trailing `-- comment` cannot swallow the closing parenthesis.
  const inner = `(\n${cleaned}\n) AS sandbox_q`
  try {
    const described = await sql.query(`DESCRIBE SELECT * FROM ${inner}`)
    const columns = described.map((d) => String(d['column_name']))
    const projection = described.map((d) => {
      const c = ident(String(d['column_name']))
      const kind = String(d['column_type'])
      return /^(DATE|TIMESTAMP|TIME|INTERVAL)/.test(kind) ? `CAST(${c} AS VARCHAR) AS ${c}` : /^(DECIMAL|HUGEINT|UHUGEINT)/.test(kind) ? `CAST(${c} AS DOUBLE) AS ${c}` : c
    })
    const raw = await sql.query(`SELECT ${projection.join(', ')} FROM ${inner} LIMIT ${cap + 1}`)
    const rows = raw.slice(0, cap).map((r) => Object.fromEntries(columns.map((c) => [c, toPlainValue(r[c])])))
    return { columns, rows, truncated: raw.length > cap }
  } catch (e) {
    if (e instanceof SandboxError) throw e
    throw new SandboxError(e instanceof Error ? e.message : String(e), 'runtime')
  }
}

/** Validates and runs one SELECT/WITH with the row cap and timeout. Never runs text that failed validation. */
export function runSelect(sql: SqlEngine, text: string, opts: SandboxOptions): Promise<SandboxResult> {
  return withTimeout(sql, opts.timeoutMs ?? DEFAULT_LIMITS.timeoutMs, execute(sql, text, opts))
}
