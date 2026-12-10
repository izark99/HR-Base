import { describe, expect, it } from 'vitest'
import type { DashboardCard } from '../../config/types'
import { addPage, cellAt, newCard, placeCard, removeCard, removePage, setType, slugFor } from './model'

const card = (id: string, x: number, y: number, w: number, h: number): DashboardCard => ({ id, type: 'kpi', metric: 'm', grid: { x, y, w, h } })
const T = { vi: 'Ghi chú', en: 'Note' }
const at = (cards: DashboardCard[], id: string) => cards.find((c) => c.id === id)?.grid

describe('placeCard', () => {
  it('moves a card and keeps it inside the 12 columns and above row 0', () => {
    const cards = [card('a', 0, 0, 3, 2)]
    expect(at(placeCard(cards, 'a', { x: 5, y: 4 }), 'a')).toEqual({ x: 5, y: 4, w: 3, h: 2 })
    expect(at(placeCard(cards, 'a', { x: 11, y: -3 }), 'a')).toEqual({ x: 9, y: 0, w: 3, h: 2 })
    expect(at(placeCard(cards, 'a', { x: -4, y: 1 }), 'a')).toEqual({ x: 0, y: 1, w: 3, h: 2 })
  })

  it('resizes within limits: at least 1 x 1, at most the columns that are left', () => {
    const cards = [card('a', 8, 0, 3, 2)]
    expect(at(placeCard(cards, 'a', { w: 9 }), 'a')).toEqual({ x: 3, y: 0, w: 9, h: 2 })
    expect(at(placeCard(cards, 'a', { w: 0, h: 0 }), 'a')).toEqual({ x: 8, y: 0, w: 1, h: 1 })
    expect(at(placeCard(cards, 'a', { w: 40 }), 'a')?.w).toBe(12)
  })

  it('pushes a card it lands on down, and whatever that card now touches', () => {
    const cards = [card('a', 0, 0, 6, 2), card('b', 6, 0, 6, 2), card('c', 0, 2, 6, 2)]
    const out = placeCard(cards, 'b', { x: 0, y: 0 })
    expect(at(out, 'b')).toEqual({ x: 0, y: 0, w: 6, h: 2 })
    expect(at(out, 'a')).toEqual({ x: 0, y: 2, w: 6, h: 2 })
    expect(at(out, 'c')).toEqual({ x: 0, y: 4, w: 6, h: 2 })
  })

  it('never leaves two cards overlapping', () => {
    const cards = [card('a', 0, 0, 4, 3), card('b', 4, 0, 4, 3), card('c', 8, 0, 4, 3), card('d', 0, 3, 12, 2)]
    const out = placeCard(cards, 'c', { x: 2, y: 0, w: 8 })
    for (const p of out) for (const q of out) if (p.id < q.id) expect(overlap(p, q)).toBe(false)
  })

  it('leaves a card where it is when nothing changes, and ignores an unknown id', () => {
    const cards = [card('a', 1, 1, 2, 2), card('b', 5, 5, 2, 2)]
    expect(placeCard(cards, 'a', {})).toEqual(cards)
    expect(placeCard(cards, 'zz', { x: 3 })).toBe(cards)
  })
})
const overlap = (p: DashboardCard, q: DashboardCard) => p.grid.x < q.grid.x + q.grid.w && q.grid.x < p.grid.x + p.grid.w && p.grid.y < q.grid.y + q.grid.h && q.grid.y < p.grid.y + p.grid.h

describe('cellAt', () => {
  const rect = { left: 100, top: 50, width: 1200 + 11 * 20 }
  it('maps a pointer to a grid cell with the column gap and the row height', () => {
    // column width (1420 - 220) / 12 = 100, pitch 120
    expect(cellAt({ x: 100, y: 50 }, rect, 40, 20)).toEqual({ x: 0, y: 0 })
    expect(cellAt({ x: 100 + 120 * 3 + 5, y: 50 + 60 * 2 + 5 }, rect, 40, 20)).toEqual({ x: 3, y: 2 })
    expect(cellAt({ x: 5000, y: 50 }, rect, 40, 20).x).toBe(11)
    expect(cellAt({ x: 0, y: 0 }, rect, 40, 20)).toEqual({ x: 0, y: 0 })
  })
})

describe('newCard', () => {
  it('gives the card a free id, a default size per type and a place below everything', () => {
    const existing = [card('card-1', 0, 0, 3, 3), card('card-2', 3, 0, 9, 6)]
    const k = newCard('kpi', existing, { metric: 'headcount', dimension: 'sector', text: T })
    expect(k.id).toBe('card-3')
    expect(k.grid).toEqual({ x: 0, y: 6, w: 3, h: 3 })
    expect(k.metric).toBe('headcount')
    const c = newCard('chart', existing, { metric: 'headcount', dimension: 'sector', text: T })
    expect(c).toMatchObject({ type: 'chart', chart: 'bar', metrics: ['headcount'], dimension: 'sector' })
    expect(c.grid).toMatchObject({ w: 6, h: 5 })
    expect(newCard('text', [], { metric: '', dimension: '', text: T })).toMatchObject({ type: 'text', text: T, grid: { w: 12, h: 2 } })
    expect(newCard('table', [], { metric: 'm', dimension: 'd', text: T })).toMatchObject({ type: 'table', metrics: ['m'], dimension: 'd' })
  })
})

describe('setType', () => {
  it('keeps position, title and metric when the type changes, and fills what the new type needs', () => {
    const k: DashboardCard = { id: 'a', type: 'kpi', metric: 'headcount', title: { vi: 'x', en: 'x' }, grid: { x: 2, y: 1, w: 3, h: 3 } }
    const c = setType(k, 'chart', { metric: 'headcount', dimension: 'sector', text: T })
    expect(c).toMatchObject({ id: 'a', type: 'chart', chart: 'bar', metrics: ['headcount'], title: { vi: 'x', en: 'x' }, grid: { x: 2, y: 1, w: 3, h: 3 } })
    expect(c.metric).toBeUndefined()
    const back = setType(c, 'kpi', { metric: 'zz', dimension: '', text: T })
    expect(back).toMatchObject({ type: 'kpi', metric: 'headcount' })
    expect(back.chart).toBeUndefined()
  })
})

describe('pages and cards', () => {
  const pages = [{ id: 'overview', title: { vi: 'A', en: 'A' }, cards: [card('a', 0, 0, 3, 3), card('b', 3, 0, 3, 3)] }]
  it('adds a page with a unique slug id and refuses to remove the last one', () => {
    const two = addPage(pages, { vi: 'Nhân sự', en: 'People' })
    expect(two.map((p) => p.id)).toEqual(['overview', 'people'])
    expect(addPage(two, { vi: 'Nhân sự', en: 'People' }).at(-1)?.id).toBe('people-2')
    expect(removePage(two, 'people').map((p) => p.id)).toEqual(['overview'])
    expect(removePage(pages, 'overview')).toBe(pages)
  })
  it('removes a card', () => {
    expect(removeCard(pages[0]?.cards ?? [], 'a').map((c) => c.id)).toEqual(['b'])
  })
  it('slugs Vietnamese titles to lowercase ascii and falls back for empty ones', () => {
    expect(slugFor('Đánh giá năm', [])).toBe('danh-gia-nam')
    expect(slugFor('  ', [])).toBe('page')
    expect(slugFor('Page', ['page', 'page-2'])).toBe('page-3')
  })
})
