// Data-quality rules as config (T2.6). A rule is one SQL query that returns the offending rows; its count is the number
// of rows, its status is the rule's severity (fail, warn, info) or "pass" when there are none (R25). A rule that cannot
// run is reported as status "error" with the reason, so one broken rule never hides the others.
import type { Label, SemanticConfig } from '../config/types'
import type { SqlEngine } from '../pipeline/sql'
import type { PlainValue } from '../workers/engine-core'
import { DEFAULT_LIMITS, SandboxError, parseSelect, checkAst, runSelect } from './sandbox'

export type DataQualityStatus = 'pass' | 'fail' | 'warn' | 'info' | 'error'
export interface DataQualityResult {
  id: string
  label: Label
  status: DataQualityStatus
  count: number | null
  message?: Label
  /** The first offending rows (for the error list). */
  sample: Record<string, PlainValue>[]
  error?: string
}

export async function runDataQuality(
  sql: SqlEngine,
  semantic: SemanticConfig,
  tables: readonly string[],
  opts: { sampleRows?: number; timeoutMs?: number } = {},
): Promise<DataQualityResult[]> {
  const sampleRows = opts.sampleRows ?? 20
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS.timeoutMs
  const allowed = new Set(tables.map((t) => t.toLowerCase()))
  const out: DataQualityResult[] = []
  for (const rule of semantic.data_quality ?? []) {
    const base = { id: rule.id, label: rule.label, ...(rule.message ? { message: rule.message } : {}) }
    try {
      // Validate once; the count and the sample run the validated text
      const { cleaned, node } = await parseSelect(sql, rule.sql)
      checkAst(node, allowed)
      const counted = await runSelect(sql, `SELECT count(*) AS n FROM (\n${cleaned}\n) AS dq_rows`, { tables, timeoutMs })
      const count = Number(counted.rows[0]?.['n'] ?? 0)
      const sample = count > 0 && sampleRows > 0 ? (await runSelect(sql, cleaned, { tables, rowCap: sampleRows, timeoutMs })).rows : []
      out.push({ ...base, status: count > 0 ? rule.severity : 'pass', count, sample })
    } catch (e) {
      const reason = e instanceof SandboxError || e instanceof Error ? e.message : String(e)
      out.push({ ...base, status: 'error', count: null, sample: [], error: reason })
    }
  }
  return out
}
