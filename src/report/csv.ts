// CSV of a dashboard export: every table of every sheet in one UTF-8 file. Each table is preceded by a line with its
// sheet and table name and followed by a blank line. Numbers are written as plain decimals (a dot, no grouping) so the
// file reads the same under every locale. Pure, no DOM.
import type { Cell, RenderedSheet } from './tables'

const BOM = String.fromCharCode(0xfeff)
// A text cell that starts like a formula would run when the file is opened in Excel (CSV injection): a leading
// apostrophe makes it text. Numbers are written as they are.
const FORMULA_START = /^[=+\-@\t\r]/
const field = (v: Cell): string => {
  if (v === null) return ''
  const s = typeof v === 'string' && FORMULA_START.test(v) ? `'${v}` : String(v)
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replaceAll('"', '""')}"` : s
}
const line = (cells: readonly Cell[]): string => cells.map(field).join(',')

export function sheetsToCsv(sheets: readonly RenderedSheet[]): string {
  const out: string[] = []
  for (const s of sheets)
    for (const b of s.blocks) {
      if (b.kind !== 'table') continue
      out.push(line([`${s.name} / ${b.name}`]), line(b.headers), ...b.rows.map(line), '')
    }
  // BOM so that Excel opens Vietnamese text as UTF-8
  return BOM + out.join('\r\n')
}
