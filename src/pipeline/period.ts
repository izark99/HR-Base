import type { PeriodStep } from '../config/types'
import { normText } from './text'

export type PeriodSource = 'file_name' | 'title_cell' | 'column'
export interface PeriodResult {
  /** `YYYY-MM` */
  period: string
  from: PeriodSource
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** First match of the pattern whose named groups year and month form a real month. */
function firstPeriod(pattern: string, text: string): string | null {
  const re = new RegExp(pattern, 'giu')
  for (const m of text.matchAll(re)) {
    const year = Number(m.groups?.['year'])
    const month = Number(m.groups?.['month'])
    if (year >= 1900 && year <= 2999 && month >= 1 && month <= 12) return `${year}-${String(month).padStart(2, '0')}`
  }
  return null
}

/**
 * Tries the candidates of a period step in order. `columnValue` supplies the value of a named column
 * (first data row) for `from: column`; it is only available after the table has been read.
 */
export function resolvePeriod(
  step: PeriodStep,
  fileName: string,
  rows: unknown[][],
  columnValue?: (column: string) => unknown,
): PeriodResult | null {
  for (const c of step.try) {
    let period: string | null = null
    if (c.from === 'file_name' && c.pattern) period = firstPeriod(c.pattern, baseName(fileName))
    else if (c.from === 'title_cell' && c.pattern) {
      for (const row of rows.slice(0, c.max_rows ?? 5)) {
        for (const cell of row) if (typeof cell === 'string' && (period = firstPeriod(c.pattern, cell.normalize('NFC')))) break
        if (period) break
      }
    } else if (c.from === 'column' && c.column) {
      const v = columnValue?.(c.column)
      const text = v === undefined || v === null ? '' : String(v)
      period = c.pattern ? firstPeriod(c.pattern, text) : /^\d{4}-\d{2}$/.test(normText(text)) ? firstPeriod('(?<year>\\d{4})-(?<month>\\d{2})', text) : null
    }
    if (period) return { period, from: c.from }
  }
  return null
}
