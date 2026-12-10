import { describe, expect, it } from 'vitest'
import { captionOf, defaultTime, monthName, windowWords } from './time'

describe('windowWords', () => {
  it('one month: "Sep 2025"; a range inside a year: "Jan–Sep 2025"; across years both years are named', () => {
    expect(windowWords(['2025-09'], 'en')).toBe('Sep 2025')
    expect(windowWords(['2025-01', '2025-02', '2025-03'], 'en')).toBe('Jan–Mar 2025')
    expect(windowWords(['2024-11', '2024-12', '2025-01'], 'en')).toBe('Nov 2024–Jan 2025')
    expect(windowWords([], 'en')).toBe('')
  })
  it('Vietnamese uses T1..T12', () => {
    expect(monthName('2025-03', 'vi')).toBe('T3')
    expect(windowWords(['2025-01', '2025-09'], 'vi')).toBe('T1–T9 2025')
  })
  it('a full calendar year is just the year', () => {
    const year = Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}`)
    expect(windowWords(year, 'en')).toBe('2024')
  })
})

describe('defaultTime', () => {
  const months = ['2024-11', '2025-09']
  it('as of the latest loaded month, YTD, same period last year', () => {
    expect(defaultTime(months, undefined)).toEqual({ asOf: '2025-09', view: 'ytd', compare: 'sply' })
  })
  it('follows the dashboard defaults; as_of means the month itself', () => {
    expect(defaultTime(months, { window: '12m', compare: 'previous' })).toEqual({ asOf: '2025-09', view: '12m', compare: 'previous' })
    expect(defaultTime(months, { window: 'as_of' })?.view).toBe('month')
  })
  it('nothing loaded gives no time state', () => {
    expect(defaultTime([], undefined)).toBeNull()
  })
})

describe('captionOf', () => {
  const count = { kind: 'number' as const, decimals: 0 }
  const f = { lang: 'en' as const, unit: 'million' as const }
  const prior = ['2024-01', '2024-09']
  it('counts: signed change against the prior window in words', () => {
    expect(captionOf({ change: 3, changePct: 0.05 }, count, prior, f)).toBe('+3 vs Jan–Sep 2024')
    expect(captionOf({ change: -2, changePct: -0.1 }, count, prior, f)).toBe('−2 vs Jan–Sep 2024')
    expect(captionOf({ change: 0, changePct: 0 }, count, prior, f)).toBe('0 vs Jan–Sep 2024')
  })
  it('rates: a point difference, above or below, never a percent of a percent', () => {
    const pct = { kind: 'percent' as const, decimals: 1 }
    expect(captionOf({ change: -0.008, changePct: null }, pct, prior, f)).toBe('0.8 pt below Jan–Sep 2024')
    expect(captionOf({ change: 0.02, changePct: null }, pct, prior, f)).toBe('2.0 pt above Jan–Sep 2024')
  })
  it('money: change and percent', () => {
    expect(captionOf({ change: 1500000, changePct: 0.061 }, { kind: 'money', decimals: 1 }, prior, f)).toBe('+1.5 (+6.1%) vs Jan–Sep 2024')
  })
  it('no change value gives an empty caption', () => {
    expect(captionOf({ change: null, changePct: null }, count, prior, f)).toBe('')
  })
})
