// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readWorkbook } from '../workers/data-core'
import { parseAmount, parseBoolean, parseDate, parseInteger, parseNumber, parseText } from './values'

const ok = <T>(v: T) => ({ ok: true, value: v })

describe('parseAmount (R7)', () => {
  it('keeps numbers and rounds to a whole number', () => {
    expect(parseAmount(15000000)).toEqual(ok(15000000))
    expect(parseAmount(100.4)).toEqual(ok(100))
    expect(parseAmount(0)).toEqual(ok(0))
  })
  it('reads text with ".", "," or spaces as thousands separators', () => {
    expect(parseAmount('15.000.000')).toEqual(ok(15000000))
    expect(parseAmount('7,500,000')).toEqual(ok(7500000))
    expect(parseAmount('7 500 000')).toEqual(ok(7500000))
    expect(parseAmount(' 6.500.000 ')).toEqual(ok(6500000))
  })
  it('reads parentheses and a leading minus as negative', () => {
    expect(parseAmount('(500.000)')).toEqual(ok(-500000))
    expect(parseAmount('-500.000')).toEqual(ok(-500000))
    expect(parseAmount(-5)).toEqual(ok(-5))
  })
  it('treats empty as null and refuses text that is not an amount', () => {
    expect(parseAmount('')).toEqual(ok(null))
    expect(parseAmount(null)).toEqual(ok(null))
    expect(parseAmount(undefined)).toEqual(ok(null))
    expect(parseAmount('abc')).toEqual({ ok: false, reason: 'not an amount: "abc"' })
    expect(parseAmount('12a')).toMatchObject({ ok: false })
    expect(parseAmount(Number.NaN)).toMatchObject({ ok: false })
  })
})

describe('parseDate (R19)', () => {
  it('reads dd/mm/yyyy text', () => {
    expect(parseDate('02/03/2015')).toEqual(ok('2015-03-02'))
    expect(parseDate(' 2/3/2015 ')).toEqual(ok('2015-03-02'))
  })
  it('reads ISO text', () => {
    expect(parseDate('2015-03-02')).toEqual(ok('2015-03-02'))
  })
  it('refuses impossible dates and other text', () => {
    expect(parseDate('31/02/2015')).toMatchObject({ ok: false })
    expect(parseDate('13/13/2015')).toMatchObject({ ok: false })
    expect(parseDate('yesterday')).toMatchObject({ ok: false })
  })
  it('reads Excel serial numbers (epoch 1899-12-30)', () => {
    expect(parseDate(1)).toEqual(ok('1899-12-31'))
    expect(parseDate(42065)).toEqual(ok('2015-03-02'))
    expect(parseDate(42065.75)).toEqual(ok('2015-03-02'))
    expect(parseDate(-3)).toMatchObject({ ok: false })
  })
  it('treats empty as null', () => {
    expect(parseDate('')).toEqual(ok(null))
    expect(parseDate(null)).toEqual(ok(null))
  })
  describe('Date cells do not shift by a day in any time zone', () => {
    const original = process.env['TZ']
    afterEach(() => {
      if (original === undefined) delete process.env['TZ']
      else process.env['TZ'] = original
    })
    for (const tz of ['UTC', 'Asia/Ho_Chi_Minh', 'America/Los_Angeles', 'Pacific/Auckland']) {
      it(tz, () => {
        process.env['TZ'] = tz
        const dir = join(import.meta.dirname, '../../testcase/data/A/raw/NHANSU_202501.xlsx')
        const buf = readFileSync(dir)
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
        const rows = readWorkbook(ab, 'NHANSU_202501.xlsx').sheets[0]?.rows ?? []
        const first = rows.find((r) => r[1] === 'NV0001')
        expect(first?.[4]).toBeInstanceOf(Date)
        expect(parseDate(first?.[4])).toEqual(ok('1988-04-12'))
        expect(parseDate(new Date(2025, 0, 31))).toEqual(ok('2025-01-31')) // local midnight
        expect(parseDate(new Date(2025, 0, 31, 13, 30))).toEqual(ok('2025-01-31')) // afternoon stays on its day
        expect(parseDate(new Date(2025, 0, 31, 23, 0))).toEqual(ok('2025-01-31'))
        expect(parseDate(new Date(2025, 0, 30, 23, 56))).toEqual(ok('2025-01-31')) // drift just before midnight
        expect(parseDate(new Date(2025, 0, 31, 0, 4))).toEqual(ok('2025-01-31'))
      })
    }
  })
})

describe('other types', () => {
  it('text is trimmed and numbers keep no ".0"', () => {
    expect(parseText('  Hà Nội ')).toEqual(ok('Hà Nội'))
    expect(parseText(123)).toEqual(ok('123'))
    expect(parseText(1.5)).toEqual(ok('1.5'))
    expect(parseText(null)).toEqual(ok(''))
    expect(parseText(new Date(2020, 4, 6))).toEqual(ok('2020-05-06'))
  })
  it('integer and number', () => {
    expect(parseInteger('12')).toEqual(ok(12))
    expect(parseInteger(12)).toEqual(ok(12))
    expect(parseInteger(1.5)).toMatchObject({ ok: false })
    expect(parseInteger('')).toEqual(ok(null))
    expect(parseNumber('1.25')).toEqual(ok(1.25))
    expect(parseNumber(1.3)).toEqual(ok(1.3))
    expect(parseNumber('x')).toMatchObject({ ok: false })
  })
  it('boolean', () => {
    expect(parseBoolean('Yes')).toEqual(ok(true))
    expect(parseBoolean('không')).toEqual(ok(false))
    expect(parseBoolean(1)).toEqual(ok(true))
    expect(parseBoolean('')).toEqual(ok(null))
    expect(parseBoolean('maybe')).toMatchObject({ ok: false })
  })
})
