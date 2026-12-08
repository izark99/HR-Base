// Test-only page for the Phase 0 spike. scripts/spike/run-spike.mjs drives it through globalThis.spike.
import * as Comlink from 'comlink'
import type { SpikeApi } from './spike.worker'

const worker = new Worker(new URL('./spike.worker.ts', import.meta.url), { type: 'module' })
const api = Comlink.wrap<SpikeApi>(worker)
const files = (id: string) => [...((document.getElementById(id) as HTMLInputElement).files ?? [])]
const buf = async (f: File) => {
  const b = await f.arrayBuffer()
  return Comlink.transfer(b, [b])
}

const spike = {
  init: (path: string) => api.init(path),
  async loadReports() {
    const out = []
    for (const f of files('reports').sort((a, b) => a.name.localeCompare(b.name))) out.push(await api.loadReport(await buf(f), f.name))
    return out
  },
  derive: (csv: string) => api.derive(csv),
  timeQuery: (sql: string, runs: number) => api.timeQuery(sql, runs),
  counts: () => api.counts(),
  storage: () => api.storage(),
  async parseRaw() {
    const fs = await Promise.all(files('raw').map(async (f) => ({ name: f.name, buf: await buf(f) })))
    return api.parseRaw(Comlink.transfer(fs, fs.map((x) => x.buf)))
  },
  writeReport: (year: string) => api.writeReport(year),
  /** Parse the selected reports in `k` workers, insert into a fresh OPFS database, return the wall time. */
  async parallelLoad(k: number, path: string) {
    const pool = Array.from({ length: k }, () => Comlink.wrap<SpikeApi>(new Worker(new URL('./spike.worker.ts', import.meta.url), { type: 'module' })))
    const queue = files('reports').sort((a, b) => a.name.localeCompare(b.name))
    await api.init(path)
    const t0 = performance.now()
    let chain: Promise<unknown> = Promise.resolve()
    let rows = 0
    await Promise.all(
      pool.map(async (w) => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          const r = await w.parseReport(await buf(f), f.name)
          rows += 1
          chain = chain.then(() => api.insertCsv(r.hcCsv, r.payCsv))
        }
      }),
    )
    await chain
    const wallMs = Math.round(performance.now() - t0)
    const n = await api.counts()
    for (const w of pool) w[Comlink.releaseProxy]()
    await api.close()
    return { workers: k, reports: rows, wallMs, hc: n.hc, pay: n.pay }
  },
  async fetchEngine() {
    const t0 = performance.now()
    const out: Record<string, number> = {}
    for (const p of ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) {
      const r = await fetch(`/engine/${__DUCKDB_VERSION__}/${p}`, { cache: 'no-store' })
      out[p] = (await r.arrayBuffer()).byteLength
    }
    return { bytes: out, ms: Math.round(performance.now() - t0) }
  },
  close: () => api.close(),
}
declare const __DUCKDB_VERSION__: string
;(globalThis as unknown as { spike: typeof spike }).spike = spike
;(document.getElementById('status') as HTMLElement).textContent = 'ready'
