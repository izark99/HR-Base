// "Run test" of the metric editor: loads the given tables into a scratch engine and runs one metric through the same
// compiler and sandbox as the reports. Runs in the data worker; the screen only shows the result.
import type { Scalar, SemanticConfig } from '../config/types'
import type { SqlEngine } from '../pipeline/sql'
import { createDatasets } from './datasets'
import { loadLookups, loadSettings, loadTable } from './load'
import { runMonthly } from './metrics'

export interface TestTable {
  columns: string[]
  rows: Record<string, Scalar>[]
}
export type TestResult =
  | { ok: true; columns: string[]; rows: Record<string, string | number | null>[]; truncated: boolean; ms: number }
  | { ok: false; error: string }

export async function runMetricTest(
  sql: SqlEngine,
  semantic: SemanticConfig,
  req: { metric: string; dims?: string[]; tables: Record<string, TestTable> },
): Promise<TestResult> {
  const t0 = Date.now()
  try {
    const names = Object.keys(req.tables)
    for (const n of names) await loadTable(sql, n, req.tables[n]?.columns ?? [], req.tables[n]?.rows ?? [])
    await loadLookups(sql, semantic.lookups ?? [])
    await loadSettings(sql, semantic.settings)
    const made = await createDatasets(sql, semantic.datasets ?? [], [...names, ...(semantic.lookups ?? []).map((l) => l.id), 'settings'])
    if (made.errors.length > 0) return { ok: false, error: made.errors.map((e) => `${e.dataset}: ${e.message}`).join('; ') }
    const out = await runMonthly(sql, semantic, { metrics: [req.metric], dims: req.dims ?? [] })
    return { ok: true, columns: out.columns, rows: out.rows as Record<string, string | number | null>[], truncated: out.truncated, ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
