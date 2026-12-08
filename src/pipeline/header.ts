import type { HeaderStep } from '../config/types'
import { DEFAULT_SCAN_ROWS } from './detect'
import { normText } from './text'

export interface TableRecord {
  /** 1-based sheet row, for messages about rejected rows. */
  row: number
  /** Cell values by header name. Columns without a header name are left out; missing cells are ''. */
  values: Record<string, unknown>
}
export type TableResult =
  | { ok: true; names: string[]; idColumn: string; headerRow: number; duplicates: string[]; records: TableRecord[] }
  | { ok: false; reason: string }

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim())

/**
 * R6: the header is the first row within the scan window that holds an ID alias. With several header rows, each
 * column name is the last non-empty value from top to bottom. A merged cell holds its value in the top-left cell only,
 * so cells below and to the right of it are empty and the rule needs no merge information.
 * Rows below the header are returned as they are; skipping rows without an ID (R8) belongs to the clean step.
 */
export function readTable(step: HeaderStep, rows: unknown[][]): TableResult {
  const scan = step.max_scan_rows ?? DEFAULT_SCAN_ROWS
  const aliases = new Set(step.id_aliases.map(normText))
  const at = rows.slice(0, scan).findIndex((r) => r.some((c) => aliases.has(normText(c))))
  if (at < 0) return { ok: false, reason: `No header row with an ID column (${step.id_aliases.join(', ')}) in the first ${scan} rows` }

  const headerRows = rows.slice(at, at + (step.rows ?? 1))
  const width = Math.max(...headerRows.map((r) => r.length))
  const names: string[] = []
  for (let c = 0; c < width; c++) {
    let name = ''
    for (const r of headerRows) name = text(r[c]) || name
    names.push(name)
  }
  const idColumn = names.find((n) => aliases.has(normText(n)))
  if (idColumn === undefined) return { ok: false, reason: `The ID column is not in the last header row of rows ${at + 1}-${at + headerRows.length}` }

  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const n of names) {
    if (n === '') continue
    if (seen.has(n)) duplicates.add(n)
    seen.add(n)
  }
  const records = rows.slice(at + headerRows.length).map((r, i): TableRecord => {
    const values: Record<string, unknown> = {}
    names.forEach((n, c) => {
      if (n !== '' && !Object.hasOwn(values, n)) values[n] = r[c] ?? ''
    })
    return { row: at + headerRows.length + i + 1, values }
  })
  return { ok: true, names, idColumn, headerRow: at + 1, duplicates: [...duplicates], records }
}
