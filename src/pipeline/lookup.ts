import type { LookupStep, Scalar } from '../config/types'
import type { PipelineRow } from './columns'

const keyOf = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())

/**
 * Adds the output columns from a lookup table. The key is compared as trimmed text, exactly (case matters); an empty
 * key matches a table row whose key is empty. The first table row wins when a key is listed twice.
 */
export function applyLookup(step: LookupStep, rows: PipelineRow[], table: Record<string, unknown>[]): PipelineRow[] {
  const matchColumn = step.match ?? 'raw'
  const index = new Map<string, Record<string, unknown>>()
  for (const t of table) {
    const k = keyOf(t[matchColumn])
    if (!index.has(k)) index.set(k, t)
  }
  return rows.map((r) => {
    const key = keyOf(r.values[step.key])
    const hit = index.get(key)
    const values = { ...r.values }
    const issues = [...r.issues]
    if (!hit && step.on_missing === 'reject') issues.push(`lookup "${step.table}": no row for ${step.key} = "${key}"`)
    for (const o of step.outputs) {
      const found = hit ? hit[o.from] : undefined
      values[o.column] = found !== undefined ? (found as Scalar) : (o.default ?? null)
    }
    return { ...r, values, issues }
  })
}
