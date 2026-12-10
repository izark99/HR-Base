import { describe, expect, it } from 'vitest'
import { sheetsToCsv } from './csv'
import type { RenderedSheet } from './tables'

const BOM = String.fromCharCode(0xfeff)
const sheet: RenderedSheet = {
  id: 's',
  name: 'Time comparison',
  blocks: [
    { kind: 'title', text: 'ignored' },
    { kind: 'table', name: 'tbl_a', headers: ['Metric', 'Value'], rows: [['Hires, new', 1.5], ['say "x"', null]], formats: [] },
  ],
}

describe('sheetsToCsv', () => {
  it('writes the sheet and table name, headers and rows, quoting commas and quotes, empty for null', () => {
    expect(sheetsToCsv([sheet])).toBe(BOM + 'Time comparison / tbl_a\r\nMetric,Value\r\n"Hires, new",1.5\r\n"say ""x""",\r\n')
  })
  it('skips blocks that are not tables', () => {
    expect(sheetsToCsv([{ id: 'x', name: 'X', blocks: [{ kind: 'notes', text: 'n' }] }])).toBe(BOM)
  })
})
