import type { ColumnSpec, ColumnsStep, Scalar } from '../config/types'
import type { TableResult } from './header'
import { normText } from './text'
import { parseAmount, parseBoolean, parseDate, parseInteger, parseNumber, parseText, type Parsed } from './values'

/** One row on its way through the pipeline. */
export interface PipelineRow {
  /** 1-based sheet row. */
  row: number
  values: Record<string, Scalar>
  /** Raw cells of columns the columns step did not declare, by header name (input of the unpivot step). */
  rest: Record<string, unknown>
  /** Problems found so far. The runner rejects rows that still have issues after the clean step has skipped empty rows. */
  issues: string[]
}

const PARSERS: Record<ColumnSpec['type'], (v: unknown) => Parsed<Scalar>> = {
  text: parseText,
  integer: parseInteger,
  number: parseNumber,
  amount: parseAmount,
  date: parseDate,
  boolean: parseBoolean,
}

export interface ColumnsResult {
  rows: PipelineRow[]
  /** Required columns whose aliases are not in the file, as "id (alias, alias)". */
  missing: string[]
}

/** Maps raw header names to column ids and types every value. Problems become row issues, not exceptions. */
export function applyColumns(step: ColumnsStep, table: Extract<TableResult, { ok: true }>): ColumnsResult {
  const byNorm = new Map<string, string>()
  for (const n of table.names) if (n !== '' && !byNorm.has(normText(n))) byNorm.set(normText(n), n)
  const source = new Map<string, string | undefined>()
  const claimed = new Set<string>()
  const missing: string[] = []
  for (const c of step.columns) {
    const raw = c.from.map((a) => byNorm.get(normText(a))).find((x) => x !== undefined)
    source.set(c.id, raw)
    if (raw !== undefined) claimed.add(raw)
    else if (c.required) missing.push(`${c.id} (${c.from.join(', ')})`)
  }

  const rows = table.records.map((rec): PipelineRow => {
    const values: Record<string, Scalar> = {}
    const issues: string[] = []
    for (const c of step.columns) {
      const raw = source.get(c.id)
      const cell = raw === undefined ? '' : rec.values[raw]
      const parsed = PARSERS[c.type](cell)
      let value: Scalar = null
      if (!parsed.ok) issues.push(`${c.id}: ${parsed.reason}`)
      else value = parsed.value
      if ((value === null || value === '') && c.default !== undefined) value = c.default
      if (c.required && (value === null || value === '') && parsed.ok) issues.push(`${c.id}: required value is empty`)
      values[c.id] = value
    }
    const rest: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rec.values)) if (!claimed.has(k)) rest[k] = v
    return { row: rec.row, values, rest, issues }
  })
  return { rows, missing }
}
