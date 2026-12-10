import * as Comlink from 'comlink'
import { readWorkbook, type ReadOptions, type ReadResult } from './data-core'
import type { DashboardConfig, PipelineConfig, PipelineSource, ReportConfig, SemanticConfig } from '../config/types'
import type { Lang } from '../i18n/i18n'
import { buildReportModel } from '../report/build'
import type { YearData } from '../report/contract'
import { sheetsToCsv } from '../report/csv'
import { writeReport, type ReportModel } from '../report/write'
import type { Compare, View } from '../semantic/windows'
import { inspectReport, monthlyRun, type Inspected, type MonthlyRequest, type MonthlyResult, type RawBlob } from '../report/monthly-core'
import type { FileProgress } from '../report/ytd'
import { hashBytes } from '../pipeline/hash'
import { toPreview, type PreviewResult } from '../pipeline/preview'
import { runFile } from '../pipeline/run'
import { dryRunBundle, stoppable, type DryRunError } from '../semantic/dryrun'
import { runMetricTest, type TestResult, type TestTable } from '../semantic/test-run'
import type { SqlEngine } from '../pipeline/sql'
import { addReportFile, clearLibrary, listLibrary, loadYears, removeYear, type AddFileResult, type AddOptions, type LibraryEntry } from '../library/core'
import { opfsStore } from '../library/opfs-store'
import { DashboardSession, type FilterValue, type Query, type SessionResult } from '../dashboard/session'
import { Engine, type Row } from './engine'

let engine: Engine | null = null
const need = () => {
  if (!engine) throw new Error('Engine is not open')
  return engine
}

/** In-memory DuckDB for derive and filter steps while previewing. Separate from the OPFS database. */
let scratch: Promise<SqlEngine> | null = null
const scratchSql = (): Promise<SqlEngine> => {
  // Locked: it only evaluates validated SQL. A timeout ends its worker, so the next call opens a fresh one.
  scratch ??= Engine.open(':memory:', { lock: true }).then((e) => ({
    exec: (sql) => e.exec(sql),
    query: (sql) => e.query(sql),
    interrupt: () => {
      scratch = null
      return e.interrupt()
    },
  }))
  return scratch
}

/** The dashboard's engine: every loaded year in one locked in-memory DuckDB, rebuilt only when the library or the config changes. */
const dashboard = new DashboardSession(async () => {
  const e = await Engine.open(':memory:', { lock: true })
  return { exec: (sql) => e.exec(sql), query: (sql) => e.query(sql), interrupt: () => e.interrupt(), close: () => e.close() }
}, opfsStore())

const api = {
  ping: () => 'pong' as const,
  readFile(data: ArrayBuffer, fileName: string, opts?: ReadOptions): ReadResult {
    return readWorkbook(data, fileName, opts)
  },
  async engineOpen(path: string, lock = false): Promise<string> {
    await engine?.close()
    engine = await Engine.open(path, { lock })
    return engine.version()
  },
  /** Runs one raw file through one source of the pipeline config and returns what the pipeline screen shows. */
  async pipelinePreview(req: {
    data: ArrayBuffer
    fileName: string
    sources: PipelineSource[]
    lookups: Record<string, Record<string, unknown>[]>
    sourceId?: string
  }): Promise<PreviewResult> {
    const rows = readWorkbook(req.data, req.fileName).sheets[0]?.rows ?? []
    const result = await runFile(
      { sources: req.sources, lookups: req.lookups, sql: await scratchSql() },
      { fileName: req.fileName, rows, hash: await hashBytes(req.data), ...(req.sourceId === undefined ? {} : { sourceId: req.sourceId }) },
    )
    return toPreview(result)
  },
  /** Run test of the metric editor: the given tables go into the locked scratch engine, the metric runs through the sandbox. */
  async metricTest(req: { semantic: SemanticConfig; metric: string; dims?: string[]; tables: Record<string, TestTable> }): Promise<TestResult> {
    return runMetricTest(await scratchSql(), req.semantic, req)
  },
  /** Publish dry run: every SQL of the bundle runs on empty tables in a fresh locked engine that is closed afterwards. */
  async dryRun(req: { pipeline?: PipelineConfig; semantic?: SemanticConfig }): Promise<DryRunError[]> {
    const e = await Engine.open(':memory:', { lock: true })
    // After a timeout the engine's worker is gone: every later call fails at once instead of waiting forever
    const guard = stoppable({ exec: (sql) => e.exec(sql), query: (sql) => e.query(sql), interrupt: () => e.interrupt() })
    try {
      return await dryRunBundle(guard.engine, req)
    } finally {
      if (!guard.stopped()) await e.close().catch(() => undefined)
    }
  },
  /** Checks a file chosen as last month's yearly report. */
  inspectReport(blob: RawBlob): Inspected {
    return inspectReport(blob)
  },
  /** The YTD merge of a monthly update: previous report plus raw files through the pipeline. `onFile` reports progress per file. */
  async monthlyRun(req: MonthlyRequest, onFile?: (e: FileProgress) => void): Promise<MonthlyResult> {
    return monthlyRun(await scratchSql(), req, onFile)
  },
  /** Summary sheets of one year, computed from that year alone in a fresh locked engine that is closed afterwards (R26). */
  async reportModel(req: { semantic: SemanticConfig; report: ReportConfig; year: YearData; lang: Lang; configVersion: number | null; generatedAt: string; notes?: string[] }): Promise<ReportModel> {
    const e = await Engine.open(':memory:', { lock: true })
    const guard = stoppable({ exec: (sql) => e.exec(sql), query: (sql) => e.query(sql), interrupt: () => e.interrupt() })
    try {
      const { semantic, report, year, ...opts } = req
      return await buildReportModel(guard.engine, semantic, report, year, opts)
    } finally {
      if (!guard.stopped()) await e.close().catch(() => undefined)
    }
  },
  /** Report library (T4.1): yearly reports kept in OPFS between visits. */
  libraryList: (): Promise<LibraryEntry[]> => listLibrary(opfsStore()),
  libraryAdd: (blob: RawBlob, opts: AddOptions): Promise<AddFileResult> => addReportFile(opfsStore(), blob, opts),
  libraryRemove: (year: number): Promise<boolean> => removeYear(opfsStore(), year),
  libraryClear: (): Promise<void> => clearLibrary(opfsStore()),
  /** The data of every loaded year, oldest first (the dashboard computes over all of them, R28). */
  libraryYears: (): Promise<YearData[]> => loadYears(opfsStore()),
  /** The dashboard export as file bytes: .xlsx (report-shaped sheets) or one .csv of every table. */
  async dashboardExport(req: { semantic: SemanticConfig; dashboard: DashboardConfig; lang: Lang; time: { asOf: string; view: View; compare: Compare }; format: 'xlsx' | 'csv'; generatedAt: string; configVersion: number | null }): Promise<Uint8Array> {
    const { format, semantic, dashboard: config, ...rest } = req
    const model = await dashboard.exportModel(semantic, config, rest)
    return format === 'csv' ? new TextEncoder().encode(sheetsToCsv(model.sheets)) : writeReport(model)
  },
  dashboardRun: (semantic: SemanticConfig, queries: Query[], lang: Lang, filters: FilterValue[] = [], valueDims: string[] = []): Promise<SessionResult> => dashboard.run(semantic, queries, lang, filters, valueDims),
  engineExec: (sql: string): Promise<void> => need().exec(sql),
  engineQuery: (sql: string): Promise<Row[]> => need().query(sql),
  engineLoadCsv: (table: string, csv: string): Promise<void> => need().loadCsv(table, csv),
  engineCheckpoint: (): Promise<void> => need().checkpoint(),
  /** Hard stop for a running query: ends the DuckDB worker. Open the engine again afterwards. */
  async engineInterrupt(): Promise<void> {
    await need().interrupt()
    engine = null
  },
  async engineClose(): Promise<void> {
    await engine?.close()
    engine = null
  },
}
export type DataWorkerApi = typeof api

Comlink.expose(api)
