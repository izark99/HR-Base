// One monthly update from the screen's point of view: the YTD merge (data worker), then for every resulting year the
// summary sheets (data worker) and the workbook (report worker). Workers are injected so the same code runs in tests.
import type { PipelineConfig, ReportConfig, SemanticConfig } from '../config/types'
import type { Lang } from '../i18n/i18n'
import type { MonthlyRequest, MonthlyResult, RawBlob } from './monthly-core'
import type { FileProgress } from './ytd'
import { monthsOf } from './year-data'
import type { YearData } from './contract'
import type { ReportModel } from './write'

export interface MonthlyDeps {
  monthlyRun: (req: MonthlyRequest, onFile?: (e: FileProgress) => void) => Promise<MonthlyResult>
  reportModel: (req: { semantic: SemanticConfig; report: ReportConfig; year: YearData; lang: Lang; configVersion: number | null; generatedAt: string; notes?: string[] }) => Promise<ReportModel>
  write: (model: ReportModel) => Promise<Uint8Array>
}
export interface MonthlyContext {
  pipeline: PipelineConfig
  /** Every lookup table by id (the pipeline's and the semantic layer's). */
  lookups: Record<string, Record<string, unknown>[]>
  semantic: SemanticConfig
  report: ReportConfig
  lang: Lang
  configVersion: number | null
  now?: () => Date
}
export interface BuiltReport {
  year: number
  fileName: string
  bytes: Uint8Array
  months: string[]
}
export type Stage = 'reading' | 'building' | 'writing'
export interface MonthlyOutcome extends MonthlyResult {
  /** Empty when a file failed, the run was refused or the previous report was not valid: nothing half-built is offered. */
  reports: BuiltReport[]
}

/** The semantic config with its lookup tables filled from the imported lookups (the same table is one import). */
export function withLookups(semantic: SemanticConfig, lookups: MonthlyContext['lookups']): SemanticConfig {
  return { ...semantic, lookups: (semantic.lookups ?? []).map((l) => ({ ...l, rows: lookups[l.id] ?? l.rows })) }
}

export const reportFileName = (year: number): string => `report_${year}.xlsx`

export async function runMonthlyUpdate(
  deps: MonthlyDeps,
  ctx: MonthlyContext,
  input: { previous: RawBlob | null; files: RawBlob[] },
  progress: { onFile?: (e: FileProgress) => void; onStage?: (s: Stage) => void } = {},
): Promise<MonthlyOutcome> {
  progress.onStage?.('reading')
  const result = await deps.monthlyRun({ previous: input.previous, files: input.files, pipeline: ctx.pipeline, lookups: ctx.lookups }, progress.onFile)
  const blocked = result.previousProblem !== undefined || result.refused !== undefined || result.fileErrors.length > 0
  if (blocked) return { ...result, reports: [] }
  const semantic = withLookups(ctx.semantic, ctx.lookups)
  const reports: BuiltReport[] = []
  for (const year of result.years) {
    progress.onStage?.('building')
    const model = await deps.reportModel({ semantic, report: ctx.report, year, lang: ctx.lang, configVersion: ctx.configVersion, generatedAt: (ctx.now?.() ?? new Date()).toISOString() })
    progress.onStage?.('writing')
    reports.push({ year: year.year, fileName: reportFileName(year.year), bytes: await deps.write(model), months: monthsOf(year) })
  }
  return { ...result, reports }
}
