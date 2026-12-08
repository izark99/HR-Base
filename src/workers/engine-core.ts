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
