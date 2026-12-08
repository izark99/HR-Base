/** RFC 4180 reader for lookup tables imported from CSV. Every value stays text; the first row is the header. */
export function parseCsv(input: string): Record<string, string>[] {
  const text = input.replace(/^\uFEFF/, '')
  const records: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let touched = false
  const endCell = () => {
    row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (touched || row.length > 1) records.push(row)
    row = []
    touched = false
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') {
      quoted = true
      touched = true
    } else if (ch === ',') {
      endCell()
      touched = true
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRow()
    } else {
      cell += ch
      touched = true
    }
  }
  if (touched || cell !== '' || row.length > 0) endRow()

  const [head, ...rest] = records
  if (!head) return []
  const names = head.map((h) => h.trim())
  const dup = names.find((n, i) => names.indexOf(n) !== i)
  if (dup !== undefined) throw new Error(`CSV header has a repeated column: "${dup}"`)
  return rest.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])))
}
