import type { CleanStep } from '../config/types'
import type { PipelineRow } from './columns'

export interface CleanResult {
  rows: PipelineRow[]
  /** Rows dropped because the key column was empty: title, total, footer and blank rows (R8). */
  skipped: number
}

/** Row skipping first (so a total row never counts as a problem), then value tidying. */
export function applyClean(step: CleanStep, input: PipelineRow[]): CleanResult {
  const key = step.skip_rows_without
  const kept = key === undefined ? input : input.filter((r) => {
    const v = r.values[key]
    return v !== null && v !== undefined && String(v).trim() !== ''
  })
  const rows = kept.map((r) => {
    if (!step.trim && !step.empty_as_null) return r
    const values = { ...r.values }
    for (const [k, v] of Object.entries(values)) {
      if (typeof v !== 'string') continue
      const t = step.trim ? v.trim() : v
      values[k] = step.empty_as_null && t.trim() === '' ? null : t
    }
    return { ...r, values }
  })
  return { rows, skipped: input.length - kept.length }
}
