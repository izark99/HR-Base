import { describe, expect, it } from 'vitest'
import { buildOption, legendRows, monthLabel, niceMax, type Palette } from './chart-option'
import type { Matrix, MatrixSeries } from './compute'

// Plain strings stand in for token values: the builder only passes through what it is given
const palette: Palette = { series: ['S1', 'S2', 'S3', 'S4', 'S5'], text: 'TEXT', muted: 'MUTED', line: 'LINE', surface: 'SURFACE' }
const fmt = { lang: 'en' as const, unit: 'million' as const }
const num = { kind: 'number' as const, decimals: 0 }
const matrix = (over: Partial<Matrix> = {}): Matrix => ({
  categoryKind: 'period', categories: ['2025-01', '2025-02', '2025-03'], complete: [true, true, true],
  series: [{ id: 'a', name: 'Hires', axis: 0, format: num, values: [1, 3, 2] }], ...over,
})
const S0 = matrix().series[0] as MatrixSeries
const opt = (chart: Parameters<typeof buildOption>[0]['chart'], m: Matrix, width = 600) => buildOption({ chart, matrix: m, palette, fmt, width }) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

describe('niceMax: round tick ends', () => {
  it.each([[0, 1], [0.7, 1], [1, 1], [1.2, 2], [2.1, 2.5], [2.5, 2.5], [3, 5], [5, 5], [6, 10], [61, 100], [180, 200], [230, 250], [4.4e9, 5e9]])('%s -> %s', (v, e) => expect(niceMax(v)).toBe(e))
})
describe('monthLabel', () => {
  it('three letters; with the year when the categories span years', () => {
    expect(monthLabel('2025-03', false)).toBe('Mar')
    expect(monthLabel('2025-12', true)).toBe('Dec 25')
  })
})
describe('legendRows', () => {
  it('one row when the names fit, more when they wrap', () => {
    expect(legendRows(['Base', 'Allowances'], 600)).toBe(1)
    expect(legendRows(['A very long series name number one', 'A very long series name number two', 'A very long series name number three'], 300)).toBeGreaterThan(1)
  })
})

describe('buildOption', () => {
  it('uses only palette colours and 12 px text', () => {
    const o = opt('bar', matrix({ series: [S0, { id: 'b', name: 'Leavers', axis: 0, format: num, values: [0, 1, 1] }] }))
    expect(o['color']).toEqual(['S1', 'S2'])
    const json = JSON.stringify(o)
    expect(json).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    const sizes = [...json.matchAll(/"fontSize":(\d+)/g)].map((m) => Number(m[1]))
    expect(sizes.length).toBeGreaterThan(0)
    expect(sizes.every((s) => s === 12)).toBe(true)
  })

  it('legend sits above the plot: grid top is below the legend height, which grows with wrapped rows', () => {
    const few = opt('bar', matrix({ series: [S0, { ...S0, id: 'b', name: 'B' }] }))
    const names = Array.from({ length: 8 }, (_, i) => ({ ...S0, id: `s${i}`, name: `Long series name ${i}` }))
    const many = opt('bar', matrix({ series: names }), 320)
    expect(few['legend'].top).toBe(0)
    expect(few['grid'].top).toBeGreaterThanOrEqual(few['legend'].top + 20)
    expect(many['grid'].top).toBeGreaterThan(few['grid'].top)
  })

  it('a single series has no legend (the card title says what it shows)', () => {
    expect(opt('bar', matrix())['legend']).toBeUndefined()
  })

  it('stacked puts every series in one stack; horizontal swaps the axes and keeps the first category on top', () => {
    const m = matrix({ series: [S0, { ...S0, id: 'b', name: 'B' }] })
    expect(opt('stacked', m)['series'].map((s: { stack: string }) => s.stack)).toEqual(['total', 'total'])
    const h = opt('horizontal', m)
    expect(h['yAxis'].type).toBe('category')
    expect(h['yAxis'].inverse).toBe(true)
    expect(h['xAxis'].type).toBe('value')
  })

  it('value axis starts at 0 and ends on a round number with a middle tick', () => {
    const y = opt('bar', matrix({ series: [{ ...S0, values: [0, 61, 40] }] }))['yAxis']
    expect(y.min).toBe(0)
    expect(y.max).toBe(100)
    expect(y.interval).toBe(50)
  })

  it('leavers stay positive bars: values are passed through as given, never negated', () => {
    const o = opt('bar', matrix({ series: [{ ...S0, name: 'Leavers', values: [2, 0, 1] }] }))
    expect(o['series'][0].data).toEqual([2, 0, 1])
    expect(o['yAxis'].min).toBe(0)
  })

  it('combo: bars on the left axis, lines on the right, both axes styled from the palette', () => {
    const m = matrix({ series: [S0, { id: 'r', name: 'Turnover', axis: 1, format: { kind: 'percent', decimals: 1 }, values: [0.1, 0.12, 0.2] }] })
    const o = opt('combo', m)
    expect(o['series'].map((s: { type: string; yAxisIndex: number }) => [s.type, s.yAxisIndex])).toEqual([['bar', 0], ['line', 1]])
    expect(o['yAxis']).toHaveLength(2)
    for (const a of o['yAxis']) {
      expect(a.axisLabel.color).toBe('MUTED')
      expect(a.splitLine.lineStyle.color).toBe('LINE')
    }
    expect(o['yAxis'][1].splitLine.show).toBe(false)
    expect(o['yAxis'][1].max).toBe(0.2)
  })

  it('line and area; area fills with its own colour', () => {
    expect(opt('line', matrix())['series'][0].type).toBe('line')
    expect(opt('area', matrix())['series'][0].areaStyle).toBeDefined()
  })

  it('donut: one ring, slices take palette colours in order, no axes', () => {
    const o = opt('donut', matrix({ categoryKind: 'label', categories: ['IT', 'HR'], complete: [true, true], series: [{ ...S0, values: [3, 2] }] }))
    expect(o['series'][0].type).toBe('pie')
    expect(o['series'][0].radius[0]).not.toBe(o['series'][0].radius[1])
    expect(o['xAxis']).toBeUndefined()
    expect(o['color']).toEqual(['S1', 'S2'])
  })

  it('categories: months are three letters, partial years carry a star, labels pass through', () => {
    expect(opt('bar', matrix())['xAxis'].data).toEqual(['Jan', 'Feb', 'Mar'])
    const y = opt('bar', matrix({ categoryKind: 'year', categories: ['2024', '2025'], complete: [true, false], series: [{ ...S0, values: [1, 2] }] }))
    expect(y['xAxis'].data).toEqual(['2024', '2025*'])
    expect(opt('bar', matrix({ categoryKind: 'period', categories: ['2024-12', '2025-01'], complete: [true, true], series: [{ ...S0, values: [1, 2] }] }))['xAxis'].data).toEqual(['Dec 24', 'Jan 25'])
  })

  it('a gap (null) stays a gap; the chart does not draw it as zero', () => {
    expect(opt('line', matrix({ series: [{ ...S0, values: [1, null, 2] }] }))['series'][0].data).toEqual([1, null, 2])
  })

  it('animation is off and the tooltip formats with the metric format', () => {
    const o = opt('bar', matrix({ series: [{ ...S0, format: { kind: 'percent', decimals: 1 }, values: [0.1, 0.2, 0.05] }] }))
    expect(o['animation']).toBe(false)
    expect(o['yAxis'].axisLabel.formatter(0.1)).toBe('10.0%')
  })
})
