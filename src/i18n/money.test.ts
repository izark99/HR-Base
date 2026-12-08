import { describe, expect, it } from 'vitest'
import { formatMoney, formatValue, moneyUnitLabel, MONEY_UNITS } from './money'

describe('formatMoney', () => {
  it('converts to the chosen unit (vi uses . for thousands and , for decimals)', () => {
    expect(formatMoney(18_773_785_000, 'dong', 'vi')).toBe('18.773.785.000')
    expect(formatMoney(18_773_785_000, 'thousand', 'vi')).toBe('18.773.785')
    expect(formatMoney(18_773_785_000, 'million', 'vi')).toBe('18.773,8')
    expect(formatMoney(18_773_785_000, 'billion', 'vi')).toBe('18,77')
  })
  it('uses en separators', () => {
    expect(formatMoney(18_773_785_000, 'dong', 'en')).toBe('18,773,785,000')
    expect(formatMoney(18_773_785_000, 'billion', 'en')).toBe('18.77')
  })
  it('honours explicit decimals', () => {
    expect(formatMoney(1_234_567, 'million', 'en', { decimals: 3 })).toBe('1.235')
    expect(formatMoney(1_500_000, 'million', 'vi', { decimals: 0 })).toBe('2')
  })
  it('handles negatives, zero and missing values', () => {
    expect(formatMoney(-2_500_000, 'million', 'en')).toBe('-2.5')
    expect(formatMoney(0, 'billion', 'vi')).toBe('0,00')
    expect(formatMoney(null, 'million', 'vi')).toBe('–')
    expect(formatMoney(Number.NaN, 'million', 'vi')).toBe('–')
  })
  it('does not lose precision on large money values', () => {
    expect(formatMoney(55_539_715_000, 'dong', 'en')).toBe('55,539,715,000')
  })
})

describe('unit labels', () => {
  it('names every unit in both languages', () => {
    expect(MONEY_UNITS).toEqual(['dong', 'thousand', 'million', 'billion'])
    expect(moneyUnitLabel('dong', 'vi')).toBe('đồng')
    expect(moneyUnitLabel('thousand', 'vi')).toBe('nghìn đồng')
    expect(moneyUnitLabel('million', 'vi')).toBe('triệu đồng')
    expect(moneyUnitLabel('billion', 'vi')).toBe('tỷ đồng')
    expect(moneyUnitLabel('billion', 'en')).toBe('billion VND')
  })
})

describe('formatValue', () => {
  const ctx = { lang: 'vi' as const, unit: 'million' as const }
  it('formats numbers, percents and money by metric format', () => {
    expect(formatValue(1234.5, { kind: 'number', decimals: 0 }, ctx)).toBe('1.235')
    expect(formatValue(0.0656, { kind: 'percent', decimals: 1 }, ctx)).toBe('6,6%')
    expect(formatValue(37_455_737, { kind: 'money' }, ctx)).toBe('37,5')
    expect(formatValue(0.0656, { kind: 'percent', decimals: 1 }, { lang: 'en', unit: 'million' })).toBe('6.6%')
  })
})
