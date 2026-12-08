// Spike data: 5 synthetic yearly reports (5,000 people x 12 months) shaped like the R27 data contract.
// Column names are read from an expected report so no names are hard-coded here. Output is git-ignored (testcase/data/perf).
// Usage: node scripts/spike/make-reports.mjs [people=5000] [years=5] [firstYear=2021]
import ExcelJS from 'exceljs'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..')
const people = Number(process.argv[2] ?? 5000)
const years = Number(process.argv[3] ?? 5)
const first = Number(process.argv[4] ?? 2021)
const outDir = join(root, 'testcase', 'data', 'perf', 'spike')
mkdirSync(outDir, { recursive: true })

// header rows from a real expected report (read with SheetJS; ExcelJS cannot load the oracle's tables)
import * as XLSX from 'xlsx'
const src = XLSX.read(readFileSync(join(root, 'testcase', 'expected', 'B', 'report_2025.xlsx')), { type: 'buffer', sheetRows: 3 })
const headerOf = (name) => XLSX.utils.sheet_to_json(src.Sheets[name], { header: 1 }).find((r) => r.length > 5)
const HC = headerOf('Data_HC')
const PAY = headerOf('Data_Pay')
const items = PAY.slice(4)

let seed = 12345
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const pick = (a) => a[Math.floor(rnd() * a.length)]
const depts = ['SX', 'KD-HN', 'KD-HCM', 'NS', 'KT', 'IT']
const sectors = { SX: 'Sản xuất', 'KD-HN': 'Kinh doanh', 'KD-HCM': 'Kinh doanh', NS: 'Văn phòng', KT: 'Văn phòng', IT: 'Văn phòng' }
const grades = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6']
const pad = (n) => String(n).padStart(2, '0')

// roster over all months: each person has [start, end) in month index
const totalMonths = years * 12
const roster = []
for (let i = 0; i < people; i++) roster.push({ id: 'NV' + String(i + 1).padStart(6, '0'), s: -Math.floor(rnd() * 60), e: Infinity, dept: pick(depts), grade: pick(grades) })
let nextId = people
for (let m = 0; m < totalMonths; m++) {
  const active = roster.filter((p) => p.s <= m && p.e > m)
  const leavers = Math.round(active.length * 0.008)
  for (let k = 0; k < leavers; k++) {
    const p = pick(active)
    if (p.e === Infinity) {
      p.e = m + 1
      roster.push({ id: 'NV' + String(++nextId).padStart(6, '0'), s: m + 1, e: Infinity, dept: p.dept, grade: pick(grades) })
    }
  }
}

let totalRows = 0
for (let y = 0; y < years; y++) {
  const year = first + y
  const path = join(outDir, `report_${year}.xlsx`)
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: false, useSharedStrings: false })
  const hc = wb.addWorksheet('Data_HC')
  const pay = wb.addWorksheet('Data_Pay')
  hc.addRow([]).commit(); hc.addRow(['Data Hc']).commit(); hc.addRow(HC).commit()
  pay.addRow([]).commit(); pay.addRow(['Data Pay']).commit(); pay.addRow(PAY).commit()
  for (let mi = 0; mi < 12; mi++) {
    const m = y * 12 + mi
    const period = `${year}-${pad(mi + 1)}`
    for (const p of roster) {
      const leaving = p.e === m + 1 // last month shows as leaver
      if (!(p.s <= m && p.e > m) && !(p.e === m)) continue
      const inactive = p.e === m
      const age = 22 + (p.id.charCodeAt(7) % 30)
      hc.addRow([`${period}|${p.id}|${inactive ? 'Inactive' : 'Active'}`, period, p.id, 'Tên ' + p.id, inactive ? 'Inactive' : 'Active', 'Male', '1990-05-17', 'Việt Nam', 'Đại học', '2018-03-01', 'New', inactive ? `${year}-${pad(mi + 1)}-15` : null, inactive ? 'Cá nhân' : null, 'Không thời hạn', 'Hà Nội', p.dept, sectors[p.dept], 'P01', 'Nhân viên', 'Nhân viên', age, 5, p.grade]).commit()
      totalRows++
      if (inactive || leaving && false) continue
      const vals = items.map((_, k) => (k % 3 === 2 && rnd() < 0.6 ? null : Math.round((1 + rnd() * 20) * 100000)))
      pay.addRow([`${period}|${p.id}`, period, p.id, 'INSURANCE+PAY_OFFICE', ...vals]).commit()
    }
  }
  const meta = wb.addWorksheet('Meta')
  meta.addRow([]).commit(); meta.addRow(['Meta']).commit(); meta.addRow(['Key', 'Value']).commit()
  for (const r of [['Format', 'HR-Base yearly report'], ['Schema version', 1], ['Year', year], ['Months', '1,2,3,4,5,6,7,8,9,10,11,12']]) meta.addRow(r).commit()
  hc.commit(); pay.commit(); meta.commit()
  await wb.commit()
  console.log('wrote', path)
}
console.log('HC rows total', totalRows)
