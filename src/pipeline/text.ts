/** Comparison form of a header or alias: trimmed, single spaces, lower case, composed Unicode. */
export function normText(v: unknown): string {
  if (v === null || v === undefined) return ''
  return String(v).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
}
