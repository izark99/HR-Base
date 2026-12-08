// Runs one raw file through the steps of its source and returns the clean rows for the target table.
import type { ColumnType, PipelineSource, Scalar } from '../config/types'
import { applyClean } from './clean'
import { applyColumns, type PipelineRow } from './columns'
import { detectSource } from './detect'
import { readTable, type TableResult } from './header'
import { applyLookup } from './lookup'
import { applyPii } from './pii'
import { resolvePeriod } from './period'
import { applyDerive, applyFilter, SqlStepError, type SqlEngine } from './sql'
import { applyUnpivot } from './unpivot'

export interface RunContext {
  sources: PipelineSource[]
  /** Lookup tables by id (semantic.lookups). */
  lookups: Record<string, Record<string, unknown>[]>
  sql: SqlEngine
  /** Global PII switch; beats the pii step's own setting. */
  pii?: boolean
}
export interface RunFileInput {
  fileName: string
  /** Rows of the first sheet (see readWorkbook). */
  rows: unknown[][]
  /** hashBytes() of the file. */
  hash: string
  /** Skip detection and use this source. */
  sourceId?: string
}
export interface RejectedRow {
  /** 1-based row of the sheet. */
  row: number
  issues: string[]
}
export interface FileRunOk {
  ok: true
  sourceId: string
  period: string
  table: string
  columns: string[]
  dedupeKey: string[]
  replaceBy?: string[]
  rows: Record<string, Scalar>[]
  rejected: RejectedRow[]
  /** Rows without an ID (title, total, footer): dropped silently, counted here. */
  skipped: number
  fileName: string
  hash: string
}
export interface FileRunFailed {
  ok: false
  fileName: string
  errors: string[]
}
export type FileRunResult = FileRunOk | FileRunFailed

class FileError extends Error {}

const groupIssues = (items: { row: number; issues: string[] }[]): RejectedRow[] => {
  const byRow = new Map<number, string[]>()
  for (const i of items) byRow.set(i.row, [...(byRow.get(i.row) ?? []), ...i.issues])
  return [...byRow].map(([row, issues]) => ({ row, issues }))
}

export async function runFile(ctx: RunContext, input: RunFileInput): Promise<FileRunResult> {
  try {
    return await run(ctx, input)
  } catch (e) {
    if (e instanceof FileError || e instanceof SqlStepError) return { ok: false, fileName: input.fileName, errors: [e.message] }
    throw e
  }
}

async function run(ctx: RunContext, input: RunFileInput): Promise<FileRunOk> {
  let source: PipelineSource | undefined
  if (input.sourceId !== undefined) {
    source = ctx.sources.find((s) => s.id === input.sourceId)
    if (!source) throw new FileError(`Unknown source "${input.sourceId}"`)
  } else {
    const d = detectSource(ctx.sources, input.fileName, input.rows)
    if (d.kind === 'none') throw new FileError('No source matches this file')
    if (d.kind === 'ambiguous') throw new FileError(`More than one source matches this file: ${d.sourceIds.join(', ')}`)
    source = ctx.sources.find((s) => s.id === d.sourceId)
  }
  if (!source) throw new FileError('No source matches this file')

  let table: Extract<TableResult, { ok: true }> | undefined
  let period: string | undefined
  let rows: PipelineRow[] = []
  let skipped = 0
  const types: Partial<Record<string, ColumnType>> = { period: 'text', source: 'text' }

  for (const step of source.steps) {
    switch (step.type) {
      case 'detect':
        break
      case 'header': {
        const t = readTable(step, input.rows)
        if (!t.ok) throw new FileError(t.reason)
        if (t.duplicates.length) {
          throw new FileError(`Duplicate column names would drop data: ${t.duplicates.join(', ')}. Rename them or use a merge rule in the header step`)
        }
        table = t
        break
      }
      case 'period': {
        const first = table?.records[0]
        const found = resolvePeriod(step, input.fileName, input.rows, (c) => first?.values[c])
        if (!found) throw new FileError(`Could not find the period (source "${source.id}")`)
        period = found.period
        break
      }
      case 'columns': {
        if (!table || !period) throw new FileError('The header and period steps must come before columns')
        const c = applyColumns(step, table)
        if (c.missing.length > 0) throw new FileError(`Missing required column: ${c.missing.join('; ')}`)
        for (const col of step.columns) types[col.id] = col.type
        rows = c.rows.map((r) => ({ ...r, values: { ...r.values, period: period ?? null, source: source.id } }))
        break
      }
      case 'clean': {
        const c = applyClean(step, rows)
        rows = c.rows
        skipped += c.skipped
        break
      }
      case 'lookup': {
        const t = ctx.lookups[step.table]
        if (!t) throw new FileError(`Lookup table "${step.table}" is not defined`)
        rows = applyLookup(step, rows, t)
        for (const o of step.outputs) types[o.column] = undefined
        break
      }
      case 'derive':
        rows = await applyDerive(ctx.sql, step, rows, types)
        types[step.column] = undefined
        break
      case 'filter':
        rows = await applyFilter(ctx.sql, step, rows, types)
        break
      case 'unpivot':
        rows = applyUnpivot(step, rows)
        types[step.name_column] = 'text'
        types[step.value_column] = step.value_type === 'text' ? 'text' : step.value_type === 'number' ? 'number' : 'amount'
        break
      case 'pii':
        rows = applyPii(step, rows, ctx.pii)
        break
      case 'target': {
        if (!period) throw new FileError('The period step must come before target')
        const bad = rows.filter((r) => r.issues.length > 0).map((r) => ({ row: r.row, issues: r.issues }))
        const good = rows.filter((r) => r.issues.length === 0)
        const key = step.dedupe_key ?? []
        const seen = new Set<string>()
        const kept: PipelineRow[] = []
        for (const r of good) {
          const k = JSON.stringify(key.map((c) => r.values[c] ?? null))
          if (key.length > 0 && seen.has(k)) {
            bad.push({ row: r.row, issues: [`duplicate key (${key.join(', ')}) = (${key.map((c) => String(r.values[c] ?? '')).join(', ')})`] })
            continue
          }
          seen.add(k)
          kept.push(r)
        }
        const columns = step.columns ?? Object.keys(kept[0]?.values ?? {})
        return {
          ok: true,
          sourceId: source.id,
          period,
          table: step.table,
          columns,
          dedupeKey: key,
          ...(step.replace_by ? { replaceBy: step.replace_by } : {}),
          rows: kept.map((r) => Object.fromEntries(columns.map((c) => [c, r.values[c] ?? null]))),
          rejected: groupIssues(bad.sort((a, b) => a.row - b.row)),
          skipped,
          fileName: input.fileName,
          hash: input.hash,
        }
      }
    }
  }
  throw new FileError(`Source "${source.id}" has no target step`)
}
