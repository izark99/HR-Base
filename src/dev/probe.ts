// Test-only page: measures how long the UI thread is blocked while a file is parsed.
// Built only when HRBASE_PROBE=1 (see vite.config.ts); never part of the production build.
import { readWorkbook } from '../workers/data-core'
import { createDataClient } from '../workers/data-client'

const status = document.getElementById('status') as HTMLElement
const input = document.getElementById('file') as HTMLInputElement

async function measure(run: (f: File) => Promise<number>) {
  const f = input.files?.[0]
  if (!f) throw new Error('no file')
  status.textContent = 'running'
  let last = performance.now()
  let maxGap = 0
  const tick = setInterval(() => {
    const now = performance.now()
    maxGap = Math.max(maxGap, now - last)
    last = now
  }, 10)
  await new Promise((r) => setTimeout(r, 50))
  const t0 = performance.now()
  const rows = await run(f)
  const ms = performance.now() - t0
  await new Promise((r) => setTimeout(r, 50))
  clearInterval(tick)
  ;(window as unknown as { probeResult: unknown }).probeResult = { rows, ms: Math.round(ms), maxGapMs: Math.round(maxGap) }
  status.textContent = 'done'
}

document.getElementById('run-worker')?.addEventListener('click', () => {
  const client = createDataClient()
  void measure(async (f) => (await client.readFile(f)).sheets[0]?.rows.length ?? 0).finally(() => client.terminate())
})
document.getElementById('run-main')?.addEventListener('click', () => {
  void measure(async (f) => readWorkbook(await f.arrayBuffer(), f.name).sheets[0]?.rows.length ?? 0)
})
