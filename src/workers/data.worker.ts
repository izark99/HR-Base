import * as Comlink from 'comlink'
import { readWorkbook, type ReadOptions, type ReadResult } from './data-core'
import { Engine, type Row } from './engine'

let engine: Engine | null = null
const need = () => {
  if (!engine) throw new Error('Engine is not open')
  return engine
}

const api = {
  ping: () => 'pong' as const,
  readFile(data: ArrayBuffer, fileName: string, opts?: ReadOptions): ReadResult {
    return readWorkbook(data, fileName, opts)
  },
  async engineOpen(path: string): Promise<string> {
    await engine?.close()
    engine = await Engine.open(path)
    return engine.version()
  },
  engineExec: (sql: string): Promise<void> => need().exec(sql),
  engineQuery: (sql: string): Promise<Row[]> => need().query(sql),
  engineCheckpoint: (): Promise<void> => need().checkpoint(),
  async engineClose(): Promise<void> {
    await engine?.close()
    engine = null
  },
}
export type DataWorkerApi = typeof api

Comlink.expose(api)
