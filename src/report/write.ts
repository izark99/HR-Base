// Writes the yearly report workbook with ExcelJS: README, the summary sheets from the report config, then the fixed
// data sheets Data_HC, Data_Pay and Meta (R27). Pure (no DOM, no DuckDB): the report worker only wraps it.
import ExcelJS from 'exceljs'
import type { Lang } from '../i18n/i18n'
import { byCodePoint, GRADE_HEADER, HC_COLUMNS, META_FIELDS, PAY_FIXED_HEADERS, REPORT_FORMAT, REPORT_SCHEMA_VERSION, SHEET, TABLE, type YearData } from './contract'
import type { Cell, CellFormat, RenderedBlock, RenderedSheet, RenderedTable } from './tables'
import { hcKey, monthsOf } from './year-data'

export interface ReportModel {
  lang: Lang
  /** First line of README, e.g. "HR-Base yearly report 2025". */
  title: string
  /** The "Confidential" label: README line and the print header of every sheet. */
  confidential: string
  /** ISO timestamp. It goes to README only, never into Meta (tbl_meta is exactly the four fields of R27). */
  generatedAt: string
  configVersion: number | null
  /** The year's data for the fixed data sheets; null for a dashboard export, which has summary sheets only. */
  year: YearData | null
  sheets: RenderedSheet[]
  /** Extra README lines (notes of the report config, run notices). */
  notes?: string[]
}

const LABELS: Record<Lang, { generated: string; version: string; months: string; dataHc: string; dataPay: string; meta: string; draft: string }> = {
  en: { generated: 'Generated at', version: 'Config version', months: 'Months', dataHc: 'Data HC', dataPay: 'Data Pay', meta: 'Meta', draft: 'unpublished draft' },
  vi: { generated: 'Tạo lúc', version: 'Phiên bản cấu hình', months: 'Các tháng', dataHc: 'Dữ liệu nhân sự', dataPay: 'Dữ liệu lương', meta: 'Meta', draft: 'bản nháp chưa công bố' },
}

export function numberFormat(f: CellFormat): string | undefined {
  if (f.kind === 'text') return undefined
  const d = f.decimals
  if (f.kind === 'money') return d && d > 0 ? `#,##0.${'0'.repeat(d)}` : '#,##0'
  if (f.kind === 'percent') return `0.${'0'.repeat(d ?? 2)}%`
  return d && d > 0 ? `0.${'0'.repeat(d)}` : undefined
}

const TABLE_STYLE = { theme: 'TableStyleLight1', showRowStripes: false } as const
const widthOf = (headers: readonly string[], rows: readonly (readonly Cell[])[]) =>
  headers.map((h, i) => Math.min(50, Math.max(10, h.length + 4, ...rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2))))

/** An Excel table with its header at (row, 1). Returns the first free row after it plus a two-row gap. */
function addTable(ws: ExcelJS.Worksheet, name: string, headers: string[], rows: Cell[][], row: number, formats?: (CellFormat | undefined)[][]): number {
  // Excel needs at least one data row in a table; an empty table gets one blank row (compare ignores blank rows)
  const body = rows.length > 0 ? rows : [headers.map(() => null)]
  ws.addTable({ name, ref: `A${row}`, headerRow: true, totalsRow: false, style: TABLE_STYLE, columns: headers.map((h) => ({ name: h, filterButton: true })), rows: body })
  if (formats)
    formats.forEach((fs, r) =>
      fs.forEach((f, c) => {
        const nf = f ? numberFormat(f) : undefined
        if (nf) ws.getCell(row + 1 + r, c + 1).numFmt = nf
      }),
    )
  return row + body.length + 3
}

function writeBlock(ws: ExcelJS.Worksheet, block: RenderedBlock, row: number): number {
  if (block.kind === 'title' || block.kind === 'notes') {
    if (block.text !== '') ws.getCell(row, 1).value = block.text
    if (block.kind === 'title') ws.getCell(row, 1).font = { bold: true, size: 12 }
    return row + 2
  }
  if (block.kind === 'kpi') {
    block.items.forEach((i, k) => {
      ws.getCell(row + k, 1).value = i.label
      const c = ws.getCell(row + k, 2)
      c.value = i.value
      const nf = numberFormat(i.format)
      if (nf) c.numFmt = nf
    })
    return row + block.items.length + 2
  }
  return addTable(ws, block.name, block.headers, block.rows, row, block.formats)
}

const printHeader = (ws: ExcelJS.Worksheet, text: string) => {
  ws.headerFooter.oddHeader = `&C&B${text.replaceAll('&', '&&')}`
}

function addSummary(wb: ExcelJS.Workbook, model: ReportModel, sheet: RenderedSheet) {
  const ws = wb.addWorksheet(sheet.name)
  printHeader(ws, model.confidential)
  ws.getCell(2, 1).value = sheet.name
  ws.getCell(2, 1).font = { bold: true, size: 14 }
  let row = 3
  let widths: number[] = []
  for (const b of sheet.blocks) {
    if (b.kind === 'table') widths = widths.map((w, i) => Math.max(w, widthOf(b.headers, b.rows)[i] ?? 0)).concat(widthOf(b.headers, b.rows).slice(widths.length))
    row = writeBlock(ws, b, row)
  }
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
}

function addReadme(wb: ExcelJS.Workbook, model: ReportModel) {
  const L = LABELS[model.lang]
  const ws = wb.addWorksheet('README')
  printHeader(ws, model.confidential)
  const lines = model.year
    ? [
        model.title,
        model.confidential,
        `${L.generated}: ${model.generatedAt}`,
        `${L.version}: ${model.configVersion ?? L.draft}`,
        `${L.months}: ${monthsOf(model.year).join(', ')}`,
        ...(model.notes ?? []),
      ]
    : [model.title, model.confidential, `${L.generated}: ${model.generatedAt}`, ...(model.notes ?? [])]
  lines.forEach((t, i) => (ws.getCell(i + 1, 1).value = t))
  ws.getCell(1, 1).font = { bold: true, size: 14 }
  ws.getColumn(1).width = 100
}

function addDataSheets(wb: ExcelJS.Workbook, model: ReportModel) {
  const L = LABELS[model.lang]
  const { year } = model
  if (!year) return
  const frozen = (ws: ExcelJS.Worksheet, title: string, widths: number[]) => {
    printHeader(ws, model.confidential)
    ws.getCell(2, 1).value = title
    ws.getCell(2, 1).font = { bold: true, size: 14 }
    ws.views = [{ state: 'frozen', ySplit: 3 }]
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w))
  }

  const hcHeaders = ['Key', ...HC_COLUMNS.map(([h]) => h), GRADE_HEADER]
  const hc = wb.addWorksheet(SHEET.hc)
  frozen(hc, L.dataHc, hcHeaders.map((h) => Math.min(30, Math.max(10, h.length + 4))))
  const hcRows = year.hc.map((r): Cell[] => [hcKey(r), ...HC_COLUMNS.map(([, f]) => (r[f] === undefined ? null : (r[f] as Cell))), r.grade])
  addTable(hc, TABLE.hc, hcHeaders, hcRows, 3)

  // Item columns: the items with a value in this year's rows, in code-point order (never the union of old headers)
  const items = [...new Set(year.pay.flatMap((p) => Object.keys(p.items)))].sort(byCodePoint)
  const payHeaders = [...PAY_FIXED_HEADERS, ...items]
  const pay = wb.addWorksheet(SHEET.pay)
  frozen(pay, L.dataPay, payHeaders.map((h) => Math.min(30, Math.max(12, h.length + 4))))
  const payRows = year.pay.map((p): Cell[] => [`${p.period}|${p.employee_id}`, p.period, p.employee_id, p.sources, ...items.map((i) => p.items[i] ?? null)])
  addTable(pay, TABLE.pay, payHeaders, payRows, 3)
  items.forEach((_, i) => (pay.getColumn(PAY_FIXED_HEADERS.length + i + 1).numFmt = '#,##0'))

  const meta = wb.addWorksheet(SHEET.meta)
  frozen(meta, L.meta, [24, 60])
  addTable(meta, TABLE.meta, ['Field', 'Value'], [
    [META_FIELDS.format, REPORT_FORMAT],
    [META_FIELDS.version, REPORT_SCHEMA_VERSION],
    [META_FIELDS.year, year.year],
    [META_FIELDS.months, monthsOf(year).join(',')],
  ], 3)
}

export function buildWorkbook(model: ReportModel): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'HR-Base'
  wb.created = new Date(model.generatedAt)
  addReadme(wb, model)
  for (const s of model.sheets) addSummary(wb, model, s)
  addDataSheets(wb, model)
  return wb
}

/** The report as .xlsx bytes. */
export async function writeReport(model: ReportModel): Promise<Uint8Array> {
  const buf = await buildWorkbook(model).xlsx.writeBuffer()
  return new Uint8Array(buf as ArrayBuffer)
}

export type { RenderedTable }
