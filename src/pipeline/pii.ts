import type { PiiStep } from '../config/types'
import type { PipelineRow } from './columns'

/** Removes the listed columns when the PII switch is on. `override` is the global switch and beats the step setting. */
export function applyPii(step: PiiStep, rows: PipelineRow[], override?: boolean): PipelineRow[] {
  const drop = override ?? step.drop === true
  if (!drop) return rows
  return rows.map((r) => {
    const values = { ...r.values }
    for (const c of step.columns) delete values[c]
    return { ...r, values }
  })
}
