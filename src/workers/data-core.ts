import * as XLSX from 'xlsx'

export type DataFileErrorCode = 'UNSUPPORTED_FORMAT' | 'CORRUPT_FILE'
export class DataFileError extends Error {
  constructor(
    readonly code: DataFileErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'DataFileError'
  }
}

export interface SheetData {
  name: string
  /** Rows as arrays; empty cells are ''. Dates are Date objects. */
  rows: unknown[][]
  /** Row count of the whole sheet, even when `rows` is capped. */
  totalRows: number
}
export interface ReadOptions {
  /** Cap the rows returned per sheet (previews). The rest of the sheet is not parsed. */
  maxRows?: number
  /** Read only this sheet. */
  sheet?: string
}
export interface ReadResult {
  fileName: string
  kind: 'xlsx' | 'csv'
  sheets: SheetData[]
}

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b

/** Pure and synchronous: runs inside the data worker, never on the UI thread. */
export function readWorkbook(data: ArrayBuffer, fileName: string, opts: ReadOptions = {}): ReadResult {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase()
  const kind = ext === 'xlsx' || ext === 'xlsm' ? 'xlsx' : ext === 'csv' ? 'csv' : null
  if (!kind) throw new DataFileError('UNSUPPORTED_FORMAT', `Unsupported file type: ${fileName}`)
  if (kind === 'xlsx' && !isZip(new Uint8Array(data, 0, Math.min(2, data.byteLength))))
    throw new DataFileError('CORRUPT_FILE', `Not a valid xlsx file: ${fileName}`)

  let wb: XLSX.WorkBook
  try {
    // CSV is decoded as UTF-8 here (the BOM is dropped); SheetJS then only has to parse text.
    const source = kind === 'csv' ? new TextDecoder('utf-8').decode(data) : data
    wb = XLSX.read(source, {
      type: kind === 'csv' ? 'string' : 'array',
      cellDates: true,
      ...(opts.maxRows === undefined ? {} : { sheetRows: opts.maxRows }),
      ...(opts.sheet === undefined ? {} : { sheets: opts.sheet }),
    })
  } catch (e) {
    throw new DataFileError('CORRUPT_FILE', e instanceof Error ? e.message : String(e))
  }

  const names = opts.sheet === undefined ? wb.SheetNames : wb.SheetNames.filter((n) => n === opts.sheet)
  const sheets = names.map((name): SheetData => {
    const ws = wb.Sheets[name]
    if (!ws) return { name, rows: [], totalRows: 0 }
    const full = ws['!fullref'] ?? ws['!ref']
    const totalRows = full ? XLSX.utils.decode_range(full).e.r + 1 : 0
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: true, raw: true })
    return { name, rows, totalRows }
  })
  return { fileName, kind, sheets }
}
