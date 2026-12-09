// The report worker: writes the yearly report workbook with ExcelJS off the UI thread. The model comes from the data
// worker (summary sheets) plus the year data; this worker only lays it out and returns the .xlsx bytes.
import * as Comlink from 'comlink'
import { writeReport, type ReportModel } from '../report/write'

const api = {
  async write(model: ReportModel): Promise<Uint8Array> {
    const bytes = await writeReport(model)
    return Comlink.transfer(bytes, [bytes.buffer])
  },
}
export type ReportWorkerApi = typeof api

Comlink.expose(api)
