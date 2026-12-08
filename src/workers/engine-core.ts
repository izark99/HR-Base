/** Pure helpers for the DuckDB engine layer (no DuckDB import, so they are unit-testable). */

export type PlainValue = string | number | boolean | null

/** DuckDB returns BigInt for 64-bit integers. Safe ones become numbers, larger ones strings. Dates become ISO strings. */
export function toPlainValue(v: unknown): PlainValue {
  if (typeof v === 'bigint') return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString()
  if (v instanceof Date) return v.toISOString()
  if (v === null || v === undefined) return null
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  return String(v)
}

/** Only an in-memory database or a flat OPFS file name is allowed. */
export function validateDbPath(path: string): string {
  if (path === ':memory:') return path
  if (/^opfs:\/\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(path) && !path.includes('..')) return path
  throw new Error(`Invalid database path: ${path}`)
}

export function validateIdent(name: string): string {
  if (/^[a-z][a-z0-9_]{0,62}$/.test(name)) return name
  throw new Error(`Invalid identifier: ${name}`)
}

const needsQuote = /[",\n\r]/

/** Small RFC 4180 writer for handing rows to DuckDB's read_csv. null and undefined become empty cells. */
export function toCsv(header: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return ''
    const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
    return needsQuote.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const out: string[] = [header.map(cell).join(',')]
  for (const r of rows) out.push(r.map(cell).join(','))
  return out.join('\n')
}
