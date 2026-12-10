// The data-worker side of a monthly update, as pure functions: inspect the previous report, read the raw files, run
// the YTD merge. Building the summary sheets and writing the workbook come after, per year (monthly-run.ts).
import type { PipelineConfig } from '../config/types'
import { hashBytes } from '../pipeline/hash'
import type { RejectedRow } from '../pipeline/run'
import type { RunContext } from '../pipeline/run'
import type { LoadNotice } from '../pipeline/store'
import type { SqlEngine } from '../pipeline/sql'
import { DataFileError, readWorkbook } from '../workers/data-core'
import { ReportFormatError, type ReportErrorCode, type YearData } from './contract'
import { readYearlyReport } from './read'
import { monthsOf } from './year-data'
import { runYtd, type FileProgress, type RawInput, type YtdNotice, type YtdResult } from './ytd'

export interface RawBlob {
  name: string
  data: ArrayBuffer
}
export interface ReportProblem {
  code: ReportErrorCode | 'UNREADABLE'
  message: string
  params: Record<string, string | number>
}
export type Inspected = { ok: true; year: number; months: string[] } | ({ ok: false } & ReportProblem)

export interface MonthlyRequest {
  /** Last month's yearly report; none in January. */
  previous: RawBlob | null
  files: RawBlob[]
  pipeline: PipelineConfig
  lookups: Record<string, Record<string, unknown>[]>
}
export interface RejectedSummary {
  fileName: string
  count: number
  /** The first rows with their reasons. */
  first: RejectedRow[]
}
export interface MonthlyResult {
  ok: boolean
  years: YearData[]
  notices: YtdNotice[]
  loads: LoadNotice[]
  fileErrors: YtdResult['fileErrors']
  rejected: RejectedSummary[]
  refused?: NonNullable<YtdResult['refused']>
  /** The previous report was refused (not a valid yearly report). */
  previousProblem?: ReportProblem
}

const REJECTED_SAMPLE = 20

function parseReport(blob: RawBlob): YearData {
  return readYearlyReport(readWorkbook(blob.data, blob.name).sheets)
}

const problemOf = (e: unknown): ReportProblem => {
  if (e instanceof ReportFormatError) return { code: e.code, message: e.message, params: e.params }
  if (e instanceof DataFileError) return { code: 'UNREADABLE', message: e.message, params: {} }
  throw e
}

/** Checks a file chosen as last month's report: its year and months, or why it is refused. */
export function inspectReport(blob: RawBlob): Inspected {
  try {
    const y = parseReport(blob)
    return { ok: true, year: y.year, months: monthsOf(y) }
  } catch (e) {
    return { ok: false, ...problemOf(e) }
  }
}

export async function monthlyRun(sql: SqlEngine, req: MonthlyRequest, onFile?: (e: FileProgress) => void): Promise<MonthlyResult> {
  const none = { years: [], notices: [], loads: [], fileErrors: [], rejected: [] }
  let previous: YearData | null = null
  if (req.previous) {
    try {
      previous = parseReport(req.previous)
    } catch (e) {
      return { ok: false, ...none, previousProblem: problemOf(e) }
    }
  }
  const raws: RawInput[] = []
  const unreadable: YtdResult['fileErrors'] = []
  for (const f of req.files) {
    try {
      raws.push({ fileName: f.name, rows: readWorkbook(f.data, f.name).sheets[0]?.rows ?? [], hash: await hashBytes(f.data) })
    } catch (e) {
      if (!(e instanceof DataFileError)) throw e
      unreadable.push({ fileName: f.name, errors: [e.message] })
    }
  }
  const ctx: RunContext = { sources: req.pipeline.sources ?? [], lookups: req.lookups, sql }
  const r = await runYtd(ctx, previous, raws, onFile)
  return {
    ok: r.ok && unreadable.length === 0,
    years: r.years,
    notices: r.notices,
    loads: r.loads,
    fileErrors: [...unreadable, ...r.fileErrors],
    rejected: r.rejected.map((x) => ({ fileName: x.fileName, count: x.rows.length, first: x.rows.slice(0, REJECTED_SAMPLE) })),
    ...(r.refused ? { refused: r.refused } : {}),
  }
}
