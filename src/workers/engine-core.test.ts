import { describe, expect, it } from 'vitest'
import { toCsv, toPlainValue, validateDbPath, validateIdent } from './engine-core'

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

describe('validateIdent', () => {
  it('accepts lowercase snake identifiers only', () => {
    expect(validateIdent('data_hc')).toBe('data_hc')
    for (const x of ['', 'Data', '1a', 'a-b', 'a b', 'a;drop table x', 'a"b']) expect(() => validateIdent(x), x).toThrow()
  })
})

describe('toCsv', () => {
  it('quotes commas, quotes and newlines, and leaves empty cells empty', () => {
    const csv = toCsv(['a', 'b c'], [[1, 'x,y'], ['say "hi"', null], ['l1\nl2', '']])
    expect(csv).toBe('a,b c\n1,"x,y"\n"say ""hi""",\n"l1\nl2",')
  })
})
