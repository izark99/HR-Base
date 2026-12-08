// Loads rows into DuckDB tables for the semantic layer: clean tables, lookup tables and the settings table.
import { DEFAULT_SEMANTIC } from '../config/presets/semantic'
import type { Scalar, SemanticConfig } from '../config/types'
import type { SqlEngine } from '../pipeline/sql'

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
const ident = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`Invalid name: ${s}`)
  return `"${s}"`
}
const CHUNK = 400

function kindOf(values: Scalar[]): string {
  const v = values.filter((x) => x !== null && x !== undefined)
  if (v.length > 0 && v.every((x) => typeof x === 'boolean')) return 'BOOLEAN'
  if (v.length > 0 && v.every((x) => typeof x === 'number')) return v.every((x) => Number.isInteger(x)) ? 'BIGINT' : 'DOUBLE'
  return 'VARCHAR'
}
function literal(v: Scalar | undefined, kind: string): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return kind === 'VARCHAR' ? `'${v.replaceAll("'", "''")}'` : 'NULL'
}

/** Creates (or replaces) a table. Column types come from the values; text columns stay text (dates are ISO strings). */
export async function loadTable(sql: SqlEngine, name: string, columns: string[], rows: Record<string, Scalar>[]): Promise<void> {
  const table = ident(name)
  const cols = columns.map(ident)
  const kinds = columns.map((c) => kindOf(rows.map((r) => r[c] ?? null)))
  await sql.exec(`CREATE OR REPLACE TABLE ${table} (${cols.map((c, i) => `${c} ${kinds[i]}`).join(', ')})`)
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK).map((r) => `(${columns.map((c, j) => literal(r[c], kinds[j] ?? 'VARCHAR')).join(', ')})`)
    await sql.exec(`INSERT INTO ${table} VALUES ${part.join(', ')}`)
  }
}

/** Lookup tables: every column is text, plus `_order` (1-based row order, for "first row wins" rules). */
export async function loadLookups(sql: SqlEngine, lookups: NonNullable<SemanticConfig['lookups']>): Promise<void> {
  for (const lk of lookups) {
    const columns = [...new Set([...(lk.columns ?? []), ...lk.rows.flatMap((r) => Object.keys(r))])]
    const rows = lk.rows.map((r, i) => ({
      ...Object.fromEntries(columns.map((c) => [c, r[c] === null || r[c] === undefined ? null : String(r[c])])),
      _order: i + 1,
    }))
    await loadTable(sql, lk.id, [...columns, '_order'], rows)
  }
}

/** The one-row `settings` table that views read (months_guaranteed and so on). */
export async function loadSettings(sql: SqlEngine, settings: SemanticConfig['settings']): Promise<void> {
  // Defaults come from the default preset, the one place that names them
  const d = DEFAULT_SEMANTIC.settings ?? {}
  const pick = (k: 'months_guaranteed' | 'min_group_size' | 'turnover_alert'): number => settings?.[k] ?? d[k] ?? 0
  await loadTable(sql, 'settings', ['months_guaranteed', 'min_group_size', 'turnover_alert'], [
    { months_guaranteed: pick('months_guaranteed'), min_group_size: pick('min_group_size'), turnover_alert: pick('turnover_alert') },
  ])
}
