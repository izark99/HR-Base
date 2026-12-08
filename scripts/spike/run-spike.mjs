// Phase 0 spike runner: measures the six SPEC items in headless Chromium against `vite preview`.
// Prerequisites: npm run fixtures; PERF raw files (python testcase/make_fixtures.py --dataset PERF ...); node scripts/spike/make-reports.mjs
// Usage: node scripts/spike/run-spike.mjs   (prints JSON, saves testcase/data/perf/spike/results.json)
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import zlib from 'node:zlib'

const root = join(import.meta.dirname, '..', '..')
const perf = join(root, 'testcase', 'data', 'perf')
const port = 4190
const log = (...a) => console.error('[spike]', ...a)

const reports = readdirSync(join(perf, 'spike')).filter((f) => /^report_\d{4}\.xlsx$/.test(f)).sort().map((f) => join(perf, 'spike', f))
const raw = readdirSync(join(perf, 'raw')).filter((f) => f.includes('202512')).map((f) => join(perf, 'raw', f))
if (reports.length !== 5 || raw.length === 0) throw new Error('Missing spike data: run make_fixtures.py --dataset PERF and scripts/spike/make-reports.mjs')

log('building with HRBASE_PROBE=1')
execFileSync('npm', ['run', 'build'], { cwd: root, env: { ...process.env, HRBASE_PROBE: '1' }, stdio: 'ignore' })
const server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true })
await new Promise((r) => setTimeout(r, 3000))

// peak memory: sum of RSS over all chromium processes, sampled every 250 ms (shared pages are counted per process)
let peakKB = 0
const sampler = setInterval(() => {
  try {
    const out = execFileSync('ps', ['-eo', 'rss=,args='], { encoding: 'utf8' })
    let sum = 0
    for (const line of out.split('\n')) if (/chrom/i.test(line) && !/ps -eo/.test(line)) sum += Number(line.trim().split(/\s+/)[0]) || 0
    peakKB = Math.max(peakKB, sum)
  } catch { /* ignore */ }
}, 250)
const resetPeak = () => (peakKB = 0)

const result = { machine: { cpus: Number(execFileSync('nproc', { encoding: 'utf8' })), note: 'headless Chromium, localhost, no network throttling' } }
let browser
try {
  browser = await chromium.launch()
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  page.on('pageerror', (e) => log('pageerror', e.message))
  const open = async () => {
    await page.goto(`http://localhost:${port}/spike.html`)
    await page.waitForFunction(() => document.getElementById('status')?.textContent === 'ready')
  }
  const call = (fn, ...args) => page.evaluate(([f, a]) => globalThis.spike[f](...a), [fn, args])
  await open()

  // 1. engine size and first load
  const dist = join(root, 'node_modules', '@duckdb', 'duckdb-wasm', 'dist')
  const sizes = {}
  for (const f of ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) {
    const b = readFileSync(join(dist, f))
    sizes[f] = { rawMB: +(b.length / 1e6).toFixed(1), gzipMB: +(zlib.gzipSync(b, { level: 9 }).length / 1e6).toFixed(1), brotliMB: +(zlib.brotliCompressSync(b).length / 1e6).toFixed(1) }
  }
  const fetchEngine = await call('fetchEngine')
  const firstInit = await call('init', ':memory:')
  const warmInit = await call('init', ':memory:')
  const brotliTotal = Object.values(sizes).reduce((s, x) => s + x.brotliMB, 0)
  const gzipTotal = Object.values(sizes).reduce((s, x) => s + x.gzipMB, 0)
  result.engine = {
    sizes,
    localDownloadMs: fetchEngine.ms,
    firstInitMs: firstInit.openMs,
    warmInitMs: warmInit.openMs,
    downloadAt20MbitSec: { brotli: +((brotliTotal * 8) / 20).toFixed(1), gzip: +((gzipTotal * 8) / 20).toFixed(1), uncompressed: +(((Object.values(sizes).reduce((s, x) => s + x.rawMB, 0)) * 8) / 20).toFixed(1) },
    version: firstInit.version,
  }
  result.engine.functionCpu = JSON.parse(execFileSync('node', ['--experimental-strip-types', '--no-warnings', 'scripts/spike/function-cpu.mjs'], { cwd: root, encoding: 'utf8' }))
  log('engine done', JSON.stringify(result.engine))

  // clean OPFS database from earlier runs
  await page.evaluate(async () => {
    const r = await navigator.storage.getDirectory()
    for (const n of ['spike.db', 'spike.db.wal']) await r.removeEntry(n).catch(() => undefined)
  })

  // 3. load 5 yearly reports into OPFS
  await page.setInputFiles('#reports', reports)
  await page.setInputFiles('#raw', raw)
  resetPeak()
  const t0 = Date.now()
  await call('init', 'opfs://spike.db')
  const loaded = await call('loadReports')
  const itemMap = readFileSync(join(root, 'testcase', 'config', 'pay_item_map_B.csv'), 'utf8')
  const derived = await call('derive', itemMap)
  const loadWallMs = Date.now() - t0
  result.load = { reports: loaded, derive: derived, wallMs: loadWallMs, peakRssMB: Math.round(peakKB / 1024), storage: await call('storage'), counts: await call('counts') }
  log('load done', loadWallMs, 'ms')

  // 2. persistence across reload + reload time
  await call('close')
  const reloads = []
  for (let i = 0; i < 2; i++) {
    await open()
    const s = Date.now()
    const init = await call('init', 'opfs://spike.db')
    const c = await call('counts')
    reloads.push({ wallMs: Date.now() - s, openMs: init.openMs, firstQueryMs: c.queryMs, hc: c.hc, pay: c.pay })
    await call('close')
  }
  result.reload = reloads

  // fallback measurement: parse the 5 reports in k workers
  result.parallelLoad = []
  for (const k of [2, 4]) {
    await open()
    await page.setInputFiles('#reports', reports)
    await page.evaluate(async () => {
      const r = await navigator.storage.getDirectory()
      for (const n of ['spike2.db', 'spike2.db.wal']) await r.removeEntry(n).catch(() => undefined)
    })
    resetPeak()
    const r = await call('parallelLoad', k, 'opfs://spike2.db')
    result.parallelLoad.push({ ...r, peakRssMB: Math.round(peakKB / 1024) })
    log('parallel', k, JSON.stringify(result.parallelLoad.at(-1)))
  }

  // 5. five heavy queries
  await open()
  await page.setInputFiles('#raw', raw)
  await call('init', 'opfs://spike.db')
  const Q = {
    'Headcount by month, dept, position group': `SELECT period, dept, position_group, count(*) AS hc FROM data_hc WHERE status = 'Active' GROUP BY ALL ORDER BY ALL`,
    'Rolling 12-month turnover': `WITH m AS (SELECT period, count(*) FILTER (WHERE status = 'Active') AS hc, count(*) FILTER (WHERE status = 'Inactive') AS leavers FROM data_hc GROUP BY period)
      SELECT period, sum(leavers) OVER w AS leavers12, avg(hc) OVER w AS avg_hc12, sum(leavers) OVER w / avg(hc) OVER w AS turnover FROM m WINDOW w AS (ORDER BY period ROWS BETWEEN 11 PRECEDING AND CURRENT ROW) ORDER BY period`,
    'YTD comp per head by dept and grade': `SELECT h.dept, h.grade, sum(p.amount) FILTER (WHERE m.bucket IN ('BASE','ALLOW','VAR')) / count(DISTINCT h.period || h.employee_id) AS comp_per_head
      FROM pay_long p JOIN item_map m USING (source_item) JOIN data_hc h ON h.period = p.period AND h.employee_id = p.employee_id WHERE p.period BETWEEN '2025-01' AND '2025-09' GROUP BY ALL`,
    'Total comp percentiles by grade and month': `WITH t AS (SELECT period, employee_id, sum(amount) AS total FROM pay_long GROUP BY ALL)
      SELECT h.grade, h.period, quantile_cont(t.total, [0.25, 0.5, 0.75]) AS q FROM t JOIN data_hc h ON h.period = t.period AND h.employee_id = t.employee_id GROUP BY ALL`,
    'Same-window (Jan-Sep) trend over 5 years': `SELECT left(h.period, 4) AS yr, count(*) FILTER (WHERE h.period = left(h.period, 4) || '-09' AND h.status = 'Active') AS hc_end,
      count(*) FILTER (WHERE h.status = 'Inactive') AS leavers, (SELECT sum(amount) FROM pay_long p WHERE left(p.period, 4) = left(h.period, 4) AND right(p.period, 2) <= '09') AS cost
      FROM data_hc h WHERE right(h.period, 2) <= '09' GROUP BY ALL ORDER BY 1`,
  }
  result.queries = {}
  for (const [name, sql] of Object.entries(Q)) result.queries[name] = await call('timeQuery', sql, 5)
  log('queries done')

  // 4 + 6. one monthly run (partial) and ExcelJS write
  resetPeak()
  const parsed = await call('parseRaw')
  const written = await call('writeReport', '2025')
  result.monthly = {
    rawMonth: parsed,
    readPreviousReportMs: loaded.at(-1).parseMs + loaded.at(-1).csvMs + loaded.at(-1).insertMs,
    write: written,
    partialTotalMs: parsed.parseMs + loaded.at(-1).parseMs + loaded.at(-1).csvMs + loaded.at(-1).insertMs + written.extractMs + written.buildMs + written.writeMs,
    peakRssMB: Math.round(peakKB / 1024),
    note: 'Lower bound: the pipeline (clean, lookup, derive) is not built yet, so its time is not included.',
  }
  await call('close')
} finally {
  clearInterval(sampler)
  await browser?.close()
  try { process.kill(-server.pid) } catch { /* already gone */ }
}
const out = JSON.stringify(result, null, 2)
writeFileSync(join(perf, 'spike', 'results.json'), out)
console.log(out)
