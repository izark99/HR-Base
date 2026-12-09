import * as Comlink from 'comlink'
import type { ReportModel } from '../report/write'
import type { ReportWorkerApi } from './report.worker'

export interface ReportClient {
  write: (model: ReportModel) => Promise<Uint8Array>
  terminate: () => void
}

/** Starts the report worker. Writing a report never runs on the UI thread. */
export function createReportClient(): ReportClient {
  const worker = new Worker(new URL('./report.worker.ts', import.meta.url), { type: 'module' })
  const api = Comlink.wrap<ReportWorkerApi>(worker)
  return { write: (model) => api.write(model), terminate: () => worker.terminate() }
}
