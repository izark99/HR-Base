import type { Scalar } from '../config/types'
import type { FileRunFailed, FileRunResult, RejectedRow } from './run'

export interface PreviewOk {
  ok: true
  fileName: string
  sourceId: string
  period: string
  table: string
  columns: string[]
  /** Rows that passed all steps. */
  rowCount: number
  /** First rows of the target table. */
  rows: Record<string, Scalar>[]
  rejectedCount: number
  /** First rejected rows with their reasons. */
  rejected: RejectedRow[]
  skipped: number
}
export type PreviewResult = PreviewOk | FileRunFailed

/** Shrinks a run result to what the pipeline screen shows: 50 rows and the first rejected rows. */
export function toPreview(r: FileRunResult, rowLimit = 50, rejectedLimit = 100): PreviewResult {
  if (!r.ok) return r
  return {
    ok: true,
    fileName: r.fileName,
    sourceId: r.sourceId,
    period: r.period,
    table: r.table,
    columns: r.columns,
    rowCount: r.rows.length,
    rows: r.rows.slice(0, rowLimit),
    rejectedCount: r.rejected.length,
    rejected: r.rejected.slice(0, rejectedLimit),
    skipped: r.skipped,
  }
}
