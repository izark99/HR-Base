// CPU cost of the /engine Function's own JavaScript (not body streaming), with a fake R2 object.
// Run with: node --experimental-strip-types scripts/spike/function-cpu.mjs
import { handleEngine } from '../../functions/_lib/engine.ts'

const size = 36_000_000
const chunk = new Uint8Array(64 * 1024)
const bucket = {
  async get() {
    return {
      size,
      httpEtag: '"x"',
      body: new ReadableStream({
        pull(c) {
          c.enqueue(chunk)
        },
      }),
    }
  },
}
const env = { DB: {}, ENGINE: bucket }
const path = '/1.32.0/duckdb-eh.wasm'
const N = 2000
for (let i = 0; i < 200; i++) await handleEngine(new Request('https://x.test/engine' + path), env, path) // warm up
const c0 = process.cpuUsage()
for (let i = 0; i < N; i++) {
  const r = await handleEngine(new Request('https://x.test/engine' + path), env, path)
  await r.body.cancel()
}
const c = process.cpuUsage(c0)
console.log(JSON.stringify({ calls: N, cpuMsPerCall: Number(((c.user + c.system) / 1000 / N).toFixed(4)) }))
