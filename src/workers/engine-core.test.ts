import { describe, expect, it } from 'vitest'
import { toPlainValue, validateDbPath } from './engine-core'

describe('toPlainValue', () => {
  it('turns safe bigints into numbers and unsafe ones into strings', () => {
    expect(toPlainValue(5n)).toBe(5)
    expect(toPlainValue(BigInt(Number.MAX_SAFE_INTEGER) + 10n)).toBe('9007199254741001')
  })
  it('keeps other values and converts dates to ISO strings', () => {
    expect(toPlainValue('x')).toBe('x')
    expect(toPlainValue(1.5)).toBe(1.5)
    expect(toPlainValue(null)).toBeNull()
    expect(toPlainValue(new Date(Date.UTC(2025, 0, 31)))).toBe('2025-01-31T00:00:00.000Z')
  })
})

describe('validateDbPath', () => {
  it('accepts :memory: and opfs:// paths with a safe name', () => {
    expect(validateDbPath(':memory:')).toBe(':memory:')
    expect(validateDbPath('opfs://hrbase.db')).toBe('opfs://hrbase.db')
  })
  it('rejects anything else, including traversal and other schemes', () => {
    for (const p of ['', 'file.db', 'https://x/y.db', 'opfs://../x.db', 'opfs://a/b.db', 'opfs://']) {
      expect(() => validateDbPath(p), p).toThrow()
    }
  })
})
