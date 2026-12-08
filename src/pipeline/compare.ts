import { parseCsv } from './csv'

const NUMBER = /^-?\d+(\.\d+)?$/

/**
 * Compares two CSV texts cell by cell (gate G1). Header and row order must match. Two cells are equal when their text is
 * equal or when both are numbers with the same value, so "1.0" equals "1". Returns readable differences, at most `limit`.
 */
export function compareCsv(actual: string, expected: string, limit = 10): string[] {
  const a = parseCsv(actual)
  const e = parseCsv(expected)
  const head = (t: string) => (t.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '')
  const out: string[] = []
  if (head(actual) !== head(expected)) out.push(`header differs: "${head(actual)}" vs expected "${head(expected)}"`)
  if (a.length !== e.length) out.push(`row count ${a.length} vs expected ${e.length}`)
  const cols = Object.keys(e[0] ?? {})
  for (let i = 0; i < Math.min(a.length, e.length) && out.length < limit; i++) {
    for (const c of cols) {
      const x = a[i]?.[c] ?? ''
      const y = e[i]?.[c] ?? ''
      if (x === y) continue
      if (NUMBER.test(x) && NUMBER.test(y) && Number(x) === Number(y)) continue
      out.push(`row ${i + 2}, column ${c}: "${x}" vs expected "${y}"`)
      if (out.length >= limit) break
    }
  }
  return out
}
