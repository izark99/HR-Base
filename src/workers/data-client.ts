import * as Comlink from 'comlink'
import type { DashboardConfig, PipelineConfig, PipelineSource, ReportConfig, SemanticConfig } from '../config/types'
import type { Compare, View } from '../semantic/windows'
import type { Lang } from '../i18n/i18n'
import type { YearData } from '../report/contract'
import type { ReportModel } from '../report/write'
import type { Inspected, MonthlyRequest, MonthlyResult, RawBlob } from '../report/monthly-core'
import type { FileProgress } from '../report/ytd'
import type { DryRunError } from '../semantic/dryrun'
import type { TestResult, TestTable } from '../semantic/test-run'
import type { PreviewResult } from '../pipeline/preview'
import type { ReadOptions, ReadResult } from './data-core'
import type { FilterValue, Query, SessionResult } from '../dashboard/session'
import type { AddFileResult, AddOptions, LibraryEntry } from '../library/core'
import type { DataWorkerApi } from './data.worker'

export interface DataClient {
  readFile: (file: File, opts?: ReadOptions) => Promise<ReadResult>
  previewFile: (file: File, sources: PipelineSource[], lookups: Record<string, Record<string, unknown>[]>, sourceId?: string) => Promise<PreviewResult>
  metricTest: (semantic: SemanticConfig, metric: string, tables: Record<string, TestTable>, dims?: string[]) => Promise<TestResult>
  dryRun: (pipeline: PipelineConfig, semantic: SemanticConfig) => Promise<DryRunError[]>
  reportModel: (req: { semantic: SemanticConfig; report: ReportConfig; year: YearData; lang: Lang; configVersion: number | null; generatedAt: string; notes?: string[] }) => Promise<ReportModel>
  inspectReport: (blob: RawBlob) => Promise<Inspected>
  monthlyRun: (req: MonthlyRequest, onFile?: (e: FileProgress) => void) => Promise<MonthlyResult>
  libraryList: () => Promise<LibraryEntry[]>
  libraryAdd: (file: File, opts: AddOptions) => Promise<AddFileResult>
  libraryRemove: (year: number) => Promise<boolean>
  libraryClear: () => Promise<void>
  libraryYears: () => Promise<YearData[]>
  dashboardExport: (req: { semantic: SemanticConfig; dashboard: DashboardConfig; lang: Lang; time: { asOf: string; view: View; compare: Compare }; format: 'xlsx' | 'csv'; generatedAt: string; configVersion: number | null }) => Promise<Uint8Array>
  dashboardRun: (semantic: SemanticConfig, queries: Query[], lang: Lang, filters?: FilterValue[], valueDims?: string[]) => Promise<SessionResult>
  /** Direct access to the worker API (engine open/exec/query/checkpoint/close). */
  api: Comlink.Remote<DataWorkerApi>
  terminate: () => void
}

/** Starts the data worker. All parsing and queries go through it, never the UI thread. */
export function createDataClient(): DataClient {
  const worker = new Worker(new URL('./data.worker.ts', import.meta.url), { type: 'module' })
  const api = Comlink.wrap<DataWorkerApi>(worker)
  return {
    api,
    async readFile(file, opts) {
      const buf = await file.arrayBuffer()
      return api.readFile(Comlink.transfer(buf, [buf]), file.name, opts)
    },
    async previewFile(file, sources, lookups, sourceId) {
      const data = await file.arrayBuffer()
      return api.pipelinePreview(Comlink.transfer({ data, fileName: file.name, sources, lookups, ...(sourceId === undefined ? {} : { sourceId }) }, [data]))
    },
    metricTest: (semantic, metric, tables, dims) => api.metricTest({ semantic, metric, tables, ...(dims === undefined ? {} : { dims }) }),
    dryRun: (pipeline, semantic) => api.dryRun({ pipeline, semantic }),
    reportModel: (req) => api.reportModel(req),
    inspectReport: (blob) => api.inspectReport(blob),
    monthlyRun: (req, onFile) => api.monthlyRun(req, onFile ? Comlink.proxy(onFile) : undefined),
    libraryList: () => api.libraryList(),
    async libraryAdd(file, opts) {
      const data = await file.arrayBuffer()
      return api.libraryAdd(Comlink.transfer({ name: file.name, data }, [data]), opts)
    },
    libraryRemove: (year) => api.libraryRemove(year),
    libraryClear: () => api.libraryClear(),
    libraryYears: () => api.libraryYears(),
    dashboardExport: (req) => api.dashboardExport(req),
    dashboardRun: (semantic, queries, lang, filters, valueDims) => api.dashboardRun(semantic, queries, lang, filters, valueDims),
    terminate: () => worker.terminate(),
  }
}
