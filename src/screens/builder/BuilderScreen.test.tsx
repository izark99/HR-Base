import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DashboardConfig, SemanticConfig } from '../../config/types'
import { I18nProvider } from '../../i18n/I18nProvider'
import { BuilderScreen } from './BuilderScreen'

const L = (s: string) => ({ vi: s, en: s })
const m = (id: string, name: string) => ({ id, label: L(name), tier: 1 as const, time_behaviour: 'stock' as const, higher_is_better: true, format: { kind: 'number' as const, decimals: 0 }, form: { dataset: 'd', aggregation: 'count' as const } })
const semantic: SemanticConfig = {
  datasets: [{ id: 'd', label: L('d'), table: 'hc' }],
  dimensions: [{ id: 'sector', label: L('Sector'), dataset: 'd', column: 'sector' }],
  metrics: [m('headcount', 'Headcount'), m('leavers', 'Leavers')],
}
const start: DashboardConfig = {
  pages: [
    { id: 'p1', title: L('Overview'), cards: [
      { id: 'a', type: 'kpi', metric: 'headcount', title: L('People'), grid: { x: 0, y: 0, w: 3, h: 3 } },
      { id: 'b', type: 'chart', chart: 'bar', metrics: ['headcount'], title: L('Chart'), grid: { x: 3, y: 0, w: 6, h: 5 } },
    ] },
    { id: 'p2', title: L('Second'), cards: [] },
  ],
}

let latest: DashboardConfig = start
function Harness({ initial = start }: { initial?: DashboardConfig }) {
  const [v, setV] = useState(initial)
  return <BuilderScreen value={v} onChange={(n) => { latest = n; setV(n) }} semantic={semantic} />
}
const view = (initial = start) => {
  latest = initial
  return render(<I18nProvider><Harness initial={initial} /></I18nProvider>)
}
const grid = (id: string) => latest.pages?.[0]?.cards?.find((c) => c.id === id)?.grid
const card = (name: RegExp) => screen.getByRole('group', { name })

afterEach(() => vi.restoreAllMocks())

describe('BuilderScreen', () => {
  it('draws the cards of the first page and a property panel for the page', () => {
    view()
    expect(card(/People/)).toBeTruthy()
    expect(card(/Chart/)).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Tên (VI)' })).toBeTruthy()
  })

  it('selecting a card shows its properties; editing the title writes to the config', () => {
    view()
    fireEvent.focus(card(/People/))
    const title = screen.getByRole('textbox', { name: 'Tên (EN)' })
    expect((title as HTMLInputElement).value).toBe('People')
    fireEvent.change(title, { target: { value: 'Staff' } })
    expect(latest.pages?.[0]?.cards?.[0]?.title?.en).toBe('Staff')
  })

  it('a title in one language only names the missing one; clearing both removes the title', () => {
    view()
    fireEvent.focus(card(/People/))
    fireEvent.change(screen.getByRole('textbox', { name: 'Tên (EN)' }), { target: { value: '' } })
    expect(screen.getByText('Điền cả hai ngôn ngữ hoặc xoá cả hai')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Tên (VI)' }), { target: { value: '' } })
    expect(latest.pages?.[0]?.cards?.[0]).not.toHaveProperty('title')
    expect(screen.queryByText('Điền cả hai ngôn ngữ hoặc xoá cả hai')).toBeNull()
  })

  it('a new note card starts with text in both languages (the schema refuses an empty one)', () => {
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm thẻ' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ghi chú' }))
    expect(latest.pages?.[0]?.cards?.at(-1)?.text).toEqual({ vi: 'Ghi chú', en: 'Note' })
  })

  it('keyboard: arrows move the card one cell, Shift + arrows resize it', () => {
    view()
    const k = card(/People/)
    fireEvent.keyDown(k, { key: 'ArrowDown' })
    expect(grid('a')).toEqual({ x: 0, y: 1, w: 3, h: 3 })
    fireEvent.keyDown(card(/People/), { key: 'ArrowLeft' })
    expect(grid('a')?.x).toBe(0)
    fireEvent.keyDown(card(/People/), { key: 'ArrowRight', shiftKey: true })
    expect(grid('a')?.w).toBe(4)
  })

  it('a card moved onto another pushes it down: nothing overlaps', () => {
    view()
    for (let i = 0; i < 3; i++) fireEvent.keyDown(card(/People/), { key: 'ArrowRight' })
    const a = grid('a')
    const b = grid('b')
    expect(a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)
  })

  describe('pointer drag', () => {
    // canvas: 12 columns of 100 px with 20 px gaps, rows 40 px: pitch 120 x 60
    const mock = () => {
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({ gridAutoRows: '40px', columnGap: '20px', getPropertyValue: () => '' } as unknown as CSSStyleDeclaration)
      const canvas = screen.getByLabelText('Khung bố cục')
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1420, height: 600, right: 1420, bottom: 600, x: 0, y: 0, toJSON: () => ({}) })
      return canvas
    }
    const pointer = (type: string, target: Element | Window, x: number, y: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }))

    it('dragging a card by its body moves it by whole cells and commits on release', () => {
      view()
      mock()
      const k = card(/People/)
      pointer('pointerdown', k, 10, 10)
      pointer('pointermove', window, 10 + 120 * 2, 10 + 60 * 4)
      // preview while dragging, config unchanged until release
      expect(grid('a')).toEqual({ x: 0, y: 0, w: 3, h: 3 })
      expect(card(/People/).style.gridColumn).toBe('3 / span 3')
      pointer('pointerup', window, 10 + 240, 10 + 240)
      expect(grid('a')).toEqual({ x: 2, y: 4, w: 3, h: 3 })
    })

    it('dragging the corner handle resizes', () => {
      view()
      mock()
      const handle = card(/People/).querySelector('[data-resize]') as Element
      pointer('pointerdown', handle, 300, 100)
      pointer('pointermove', window, 120 * 5 + 5, 60 * 3 + 5)
      pointer('pointerup', window, 120 * 5 + 5, 60 * 3 + 5)
      expect(grid('a')).toEqual({ x: 0, y: 0, w: 6, h: 4 })
    })

    it('a drag that never moves changes nothing', () => {
      view()
      mock()
      const k = card(/People/)
      pointer('pointerdown', k, 10, 10)
      pointer('pointerup', window, 10, 10)
      expect(latest).toBe(start)
    })
  })

  it('position fields go through the same rules (column 1-based, never past the right edge)', () => {
    view()
    fireEvent.focus(card(/People/))
    fireEvent.change(screen.getByRole('textbox', { name: 'Cột' }), { target: { value: '12' } })
    expect(grid('a')?.x).toBe(9)
    fireEvent.change(screen.getByRole('textbox', { name: 'Rộng' }), { target: { value: '2' } })
    expect(grid('a')?.w).toBe(2)
  })

  it('Add card asks for the type, places the card below the others and selects it', () => {
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm thẻ' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bảng' }))
    const added = latest.pages?.[0]?.cards?.at(-1)
    expect(added).toMatchObject({ type: 'table', metrics: ['headcount'], grid: { x: 0, y: 5 } })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Tên (VI)' })).toBeTruthy()
  })

  it('changing the type keeps place and title and fills what the new type needs', () => {
    view()
    fireEvent.focus(card(/People/))
    fireEvent.click(screen.getByRole('combobox', { name: /Loại thẻ/ }))
    fireEvent.click(screen.getByRole('option', { name: 'Biểu đồ' }))
    expect(latest.pages?.[0]?.cards?.[0]).toMatchObject({ id: 'a', type: 'chart', chart: 'bar', metrics: ['headcount'], title: L('People'), grid: { x: 0, y: 0, w: 3, h: 3 } })
  })

  it('removes the selected card', () => {
    view()
    fireEvent.focus(card(/People/))
    fireEvent.click(screen.getByRole('button', { name: 'Xoá thẻ' }))
    expect(latest.pages?.[0]?.cards?.map((c) => c.id)).toEqual(['b'])
  })

  it('pages: add, switch, rename and remove with a confirmation that names the cost', () => {
    view()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm trang' }))
    expect(latest.pages).toHaveLength(3)
    expect(latest.pages?.at(-1)?.id).toBe('page-3')
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xoá trang' }))
    expect(screen.getByText('Xoá trang "Overview" cùng 2 thẻ của nó?')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Huỷ' }))
    expect(latest.pages).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Xoá trang' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xoá trang' }))
    expect(latest.pages?.map((p) => p.id)).toEqual(['p2', 'page-3'])
  })

  it('the last page cannot be removed', () => {
    view({ pages: [{ id: 'only', title: L('Only'), cards: [] }] })
    expect((screen.getByRole('button', { name: 'Xoá trang' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Trang này chưa có thẻ nào')).toBeTruthy()
  })

  it('shows what is wrong with a card instead of hiding it', () => {
    view({ pages: [{ id: 'p', title: L('P'), cards: [{ id: 'x', type: 'kpi', metric: 'ghost', grid: { x: 0, y: 0, w: 3, h: 3 } }] }] })
    expect(screen.getByText('Cần sửa trước khi dùng')).toBeTruthy()
    expect(screen.getAllByText(/ghost/).length).toBeGreaterThan(0)
  })
})
