import type { Scalar, UnpivotStep } from '../config/types'
import type { PipelineRow } from './columns'
import { normText } from './text'
import { parseAmount, parseNumber, parseText, type Parsed } from './values'

const PARSE: Record<NonNullable<UnpivotStep['value_type']>, (v: unknown) => Parsed<Scalar>> = {
  amount: parseAmount,
  number: parseNumber,
  text: (v) => {
    const r = parseText(v)
    return r.ok && r.value === '' ? { ok: true, value: null } : r
  },
}

/**
 * R10: every raw column that the columns step did not declare (and that is not excluded) becomes one row per input
 * row, with the column header in `name_column` and its value in `value_column`. Zero and empty values are skipped
 * unless `skip_zero` / `skip_empty` are set to false.
 */
export function applyUnpivot(step: UnpivotStep, rows: PipelineRow[]): PipelineRow[] {
  const skipZero = step.skip_zero ?? true
  const skipEmpty = step.skip_empty ?? true
  const parse = PARSE[step.value_type ?? 'amount']
  const excluded = new Set((step.exclude ?? []).map(normText))
  const out: PipelineRow[] = []
  for (const r of rows) {
    if (r.issues.length > 0) {
      out.push({ ...r, rest: {} })
      continue
    }
    for (const [name, raw] of Object.entries(r.rest)) {
      if (excluded.has(normText(name))) continue
      const parsed = parse(raw)
      const value = parsed.ok ? parsed.value : null
      if (parsed.ok && (value === null || value === '') && skipEmpty) continue
      if (parsed.ok && value === 0 && skipZero) continue
      out.push({
        row: r.row,
        values: { ...r.values, [step.name_column]: name, [step.value_column]: value },
        rest: {},
        issues: parsed.ok ? [] : [`${step.value_column}: ${parsed.reason} (column ${name})`],
      })
    }
  }
  return out
}
