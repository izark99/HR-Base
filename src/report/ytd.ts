// The monthly YTD run (TEST_RULES R26, R28): the previous yearly report's data plus the raw files of a new month give
// the updated year. With no previous report it is the one-run build of whatever the files hold (one report per year).
import { byCodePoint, SOURCE_SEPARATOR, type HcRow, type PayRow, type YearData } from './contract'
import type { RejectedRow, RunContext } from '../pipeline/run'
import { runFile } from '../pipeline/run'
import { CleanStore, type LoadNotice } from '../pipeline/store'
import { buildYearData, hcKey } from './year-data'

export interface RawInput {
  fileName: string
  /** Rows of the first sheet (readWorkbook). */
  rows: unknown[][]
  /** hashBytes() of the file. */
  hash: string
}

export type YtdNotice =
  | { kind: 'month_added'; sheet: 'hc' | 'pay'; period: string; rows: number }
  | { kind: 'month_unchanged'; sheet: 'hc' | 'pay'; period: string; rows: number }
  | {
      kind: 'month_replaced'
      sheet: 'hc' | 'pay'
      period: string
      rowsBefore: number
      rowsAfter: number
      /** Pay only: the source ids the old month had and the new month has (a partial re-upload shows as fewer). */
      sourcesBefore: string[]
      sourcesAfter: string[]
    }

export interface YtdResult {
  /** False when a file failed or the run was refused. The years that could be built are still returned. */
  ok: boolean
  years: YearData[]
  notices: YtdNotice[]
  /** Per file, as the pipeline reports them (added, replaced a file of the same source and period, unchanged). */
  loads: LoadNotice[]
  fileErrors: { fileName: string; errors: string[] }[]
  rejected: { fileName: string; rows: RejectedRow[] }[]
  /** Raw files of another year than the previous report (R26): nothing was merged. */
  refused?: { code: 'YEAR_MISMATCH'; year: number; periods: string[] }
}

const sourcesOf = (rows: readonly PayRow[]): string[] => [...new Set(rows.flatMap((r) => r.sources.split(SOURCE_SEPARATOR).filter((s) => s !== '')))].sort(byCodePoint)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Replaces, per data sheet, every month the new rows cover (R28); returns the merged rows and a notice per month. */
function mergeSheet<T extends { period: string }>(sheet: 'hc' | 'pay', before: readonly T[], fresh: readonly T[], notices: YtdNotice[], sources: (rows: readonly T[]) => string[]): T[] {
  const periods = [...new Set(fresh.map((r) => r.period))].sort(byCodePoint)
  for (const period of periods) {
    const old = before.filter((r) => r.period === period)
    const now = fresh.filter((r) => r.period === period)
    if (old.length === 0) notices.push({ kind: 'month_added', sheet, period, rows: now.length })
    else if (same(old, now)) notices.push({ kind: 'month_unchanged', sheet, period, rows: now.length })
    else notices.push({ kind: 'month_replaced', sheet, period, rowsBefore: old.length, rowsAfter: now.length, sourcesBefore: sources(old), sourcesAfter: sources(now) })
  }
  const replaced = new Set(periods)
  return [...before.filter((r) => !replaced.has(r.period)), ...fresh]
}

/**
 * Runs the raw files through the pipeline (in file-name order, so a `_v2` file follows the file it revises) and merges
 * the result into the previous report's data. Files of another year than the previous report are refused (R26).
 */
export interface FileProgress {
  fileName: string
  index: number
  total: number
  state: 'reading' | 'done' | 'failed'
  /** Clean rows the file gave (done). */
  rows?: number
}

export async function runYtd(ctx: RunContext, previous: YearData | null, files: readonly RawInput[], onFile?: (e: FileProgress) => void): Promise<YtdResult> {
  const store = new CleanStore()
  const loads: LoadNotice[] = []
  const fileErrors: YtdResult['fileErrors'] = []
  const rejected: YtdResult['rejected'] = []
  const ordered = [...files].sort((a, b) => byCodePoint(a.fileName, b.fileName))
  for (const [index, f] of ordered.entries()) {
    const at = { fileName: f.fileName, index, total: ordered.length }
    onFile?.({ ...at, state: 'reading' })
    const r = await runFile(ctx, f)
    if (!r.ok) {
      fileErrors.push({ fileName: r.fileName, errors: r.errors })
      onFile?.({ ...at, state: 'failed' })
      continue
    }
    onFile?.({ ...at, state: 'done', rows: r.rows.length })
    loads.push(store.apply(r))
    if (r.rejected.length > 0) rejected.push({ fileName: r.fileName, rows: r.rejected })
  }
  const fresh = buildYearData({ hc: store.rows('hc'), pay_items: store.rows('pay_items'), grade: store.rows('grade') })
  const notices: YtdNotice[] = []
  const base = { loads, fileErrors, rejected }
  const failed = fileErrors.length > 0

  if (!previous) {
    for (const y of fresh) {
      mergeSheet('hc', [], y.hc, notices, () => [])
      mergeSheet('pay', [], y.pay, notices, sourcesOf)
    }
    return { ok: !failed, years: fresh, notices, ...base }
  }
  const foreign = fresh.filter((y) => y.year !== previous.year)
  if (foreign.length > 0) {
    const periods = foreign.flatMap((y) => [...new Set([...y.hc.map((r) => r.period), ...y.pay.map((r) => r.period)])]).sort(byCodePoint)
    return { ok: false, years: [previous], notices, ...base, refused: { code: 'YEAR_MISMATCH', year: previous.year, periods } }
  }
  const add = fresh[0]
  if (!add) return { ok: !failed, years: [previous], notices, ...base }
  const hc: HcRow[] = mergeSheet('hc', previous.hc, add.hc, notices, () => [])
  const pay: PayRow[] = mergeSheet('pay', previous.pay, add.pay, notices, sourcesOf)
  hc.sort((a, b) => byCodePoint(hcKey(a), hcKey(b)))
  pay.sort((a, b) => byCodePoint(`${a.period}|${a.employee_id}`, `${b.period}|${b.employee_id}`))
  return { ok: !failed, years: [{ year: previous.year, hc, pay }], notices, ...base }
}
