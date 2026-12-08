import * as Comlink from 'comlink'
import { readWorkbook, type ReadOptions, type ReadResult } from './data-core'

const api = {
  ping: () => 'pong' as const,
  readFile(data: ArrayBuffer, fileName: string, opts?: ReadOptions): ReadResult {
    return readWorkbook(data, fileName, opts)
  },
}
export type DataWorkerApi = typeof api

Comlink.expose(api)
