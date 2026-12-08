// Spike worker (Phase 0 measurements only): load yearly reports into DuckDB, run queries, write a report with ExcelJS.
import * as Comlink from 'comlink'
import ExcelJS from 'exceljs'
import { readWorkbook } from '../workers/data-core'
import { Engine } from '../workers/engine'
import { toCsv } from '../workers/engine-core'

let eng: Engine | null = null
const e = () => {
  if (!eng) throw new Error('not open')
  return eng
}
const now = () => performance.now()
const snake = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

/** Rows of a data sheet: the header is the first row wider than 5 cells; everything above it is title text. */
function tableOf(rows: unknown[][]) {
  const h = rows.findIndex((r) => r.filter((c) => c !== '').length > 5)
  return { header: (rows[h] ?? []).map(String), body: rows.slice(h + 1) }
}

const api = {
  async init(path: string) {
    const t0 = now()
    await eng?.close()
    eng = await Engine.open(path)
    return { openMs: Math.round(now() - t0), version: await eng.version() }
  },
  async loadReport(buf: ArrayBuffer, name: string) {
    const t0 = now()
    const wb = readWorkbook(buf, name)
    const t1 = now()
    const hcSheet = wb.sheets.find((s) => s.name === 'Data_HC')
    const paySheet = wb.sheets.find((s) => s.name === 'Data_Pay')
    if (!hcSheet || !paySheet) throw new Error('missing data sheets')
    const hc = tableOf(hcSheet.rows)
    const pay = tableOf(paySheet.rows)
    const hcCsv = toCsv(hc.header.map(snake), hc.body)
    // pay item columns keep their raw names; the first four are fixed
    const payCsv = toCsv(pay.header.map((h, i) => (i < 4 ? snake(h) : h)), pay.body)
    const t2 = now()
    await e().loadCsv('data_hc', hcCsv)
    await e().loadCsv('data_pay', payCsv)
    const t3 = now()
    return { name, parseMs: Math.round(t1 - t0), csvMs: Math.round(t2 - t1), insertMs: Math.round(t3 - t2), hcRows: hc.body.length, payRows: pay.body.length }
  },
  /** Parse only (no database): used to test parsing in several workers at once. */
  parseReport(buf: ArrayBuffer, name: string) {
    const t0 = now()
    const wb = readWorkbook(buf, name)
    const t1 = now()
    const hc = tableOf(wb.sheets.find((x) => x.name === 'Data_HC')?.rows ?? [])
    const pay = tableOf(wb.sheets.find((x) => x.name === 'Data_Pay')?.rows ?? [])
    const hcCsv = toCsv(hc.header.map(snake), hc.body)
    const payCsv = toCsv(pay.header.map((h, i) => (i < 4 ? snake(h) : h)), pay.body)
    return { name, hcCsv, payCsv, parseMs: Math.round(t1 - t0), csvMs: Math.round(now() - t1) }
  },
  async insertCsv(hcCsv: string, payCsv: string) {
    const t0 = now()
    await e().loadCsv('data_hc', hcCsv)
    await e().loadCsv('data_pay', payCsv)
    return Math.round(now() - t0)
  },
  async derive(itemMapCsv: string) {
    const t0 = now()
    await e().exec('DROP TABLE IF EXISTS item_map')
    await e().loadCsv('item_map', itemMapCsv)
    await e().exec('DROP TABLE IF EXISTS pay_long')
    await e().exec(`CREATE TABLE pay_long AS SELECT period, employee_id, item AS source_item, amount
      FROM (UNPIVOT data_pay ON COLUMNS(* EXCLUDE (key, period, employee_id, sources)) INTO NAME item VALUE amount)`)
    await e().checkpoint()
    const n = (await e().query('SELECT count(*) AS n FROM pay_long'))[0]?.['n']
    return { deriveMs: Math.round(now() - t0), payLongRows: n }
  },
  async timeQuery(sql: string, runs: number) {
    const times: number[] = []
    let rows = 0
    for (let i = 0; i < runs; i++) {
      const t0 = now()
      rows = (await e().query(sql)).length
      times.push(Math.round(now() - t0))
    }
    return { firstMs: times[0] ?? 0, medianMs: [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)] ?? 0, rows }
  },
  async counts() {
    const t0 = now()
    const r = await e().query('SELECT (SELECT count(*) FROM data_hc) AS hc, (SELECT count(*) FROM data_pay) AS pay')
    return { hc: r[0]?.['hc'], pay: r[0]?.['pay'], queryMs: Math.round(now() - t0) }
  },
  async storage() {
    const s = await navigator.storage.estimate()
    return { usageMB: Math.round((s.usage ?? 0) / 1e6) }
  },
  async parseRaw(files: { name: string; buf: ArrayBuffer }[]) {
    const t0 = now()
    let rows = 0
    for (const f of files) for (const s of readWorkbook(f.buf, f.name).sheets) rows += s.totalRows
    return { files: files.length, rows, parseMs: Math.round(now() - t0) }
  },
  /** Write one yearly report like R27: three data/summary sheets with Excel tables. */
  async writeReport(year: string) {
    const t0 = now()
    const hc = await e().query(`SELECT * FROM data_hc WHERE period LIKE '${year}-%' ORDER BY period, employee_id`)
    const pay = await e().query(`SELECT * FROM data_pay WHERE period LIKE '${year}-%' ORDER BY period, employee_id`)
    const t1 = now()
    const wb = new ExcelJS.Workbook()
    const addData = (name: string, table: string, rows: Record<string, unknown>[]) => {
      const ws = wb.addWorksheet(name)
      const cols = Object.keys(rows[0] ?? {})
      ws.getCell('A2').value = name
      ws.addTable({
        name: table,
        ref: 'A3',
        headerRow: true,
        style: { theme: 'TableStyleLight1' },
        columns: cols.map((c) => ({ name: c, filterButton: true })),
        rows: rows.map((r) => cols.map((c) => r[c] ?? null)),
      })
    }
    addData('Data_HC', 'tbl_data_hc', hc)
    addData('Data_Pay', 'tbl_data_pay', pay)
    wb.addWorksheet('Meta').addRows([['Format', 'HR-Base yearly report'], ['Year', year]])
    const t2 = now()
    const buf = await wb.xlsx.writeBuffer()
    const t3 = now()
    return { extractMs: Math.round(t1 - t0), buildMs: Math.round(t2 - t1), writeMs: Math.round(t3 - t2), bytes: buf.byteLength, hcRows: hc.length, payRows: pay.length }
  },
  async close() {
    await eng?.close()
    eng = null
  },
}
export type SpikeApi = typeof api
Comlink.expose(api)
