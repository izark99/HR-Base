import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { DashboardConfig, SemanticConfig } from '../config/types'
import { I18nProvider } from '../i18n/I18nProvider'
import { DashboardScreen } from './DashboardScreen'
import type { Query, SessionResult } from './session'

const built: Record<string, unknown>[] = []
vi.mock('./palette', () => ({
  usePalette: () => ({ series: ['a', 'b', 'c', 'd', 'e'], text: 't', muted: 'm', line: 'l', surface: 's' }),
}))
vi.mock('./EChart', () => ({
  usePalette: () => ({ series: ['a', 'b', 'c', 'd', 'e'], text: 't', muted: 'm', line: 'l', surface: 's' }),
  EChart: ({ build, label }: { build: (w: number) => Record<string, unknown>; label: string }) => {
    built.push(build(600))
    return <div role="img" aria-label={label} />
  },
}))

const L = (s: string) => ({ vi: s, en: s })
const m = (id: string, better: boolean, behaviour: 'stock' | 'flow' = 'stock') => ({ id, label: L(id), tier: 1 as const, time_behaviour: behaviour, higher_is_better: better, format: { kind: 'number' as const, decimals: 0 }, form: { dataset: 'd', aggregation: 'count' as const } })
const semantic: SemanticConfig = {
  datasets: [{ id: 'd', label: L('d'), table: 'hc' }],
  dimensions: [{ id: 'sector', label: L('Sector'), dataset: 'd', column: 'sector' }],
  metrics: [m('headcount', true), m('leavers', false, 'flow')],
}
const dashboard: DashboardConfig = {
  time_defaults: { window: 'ytd', compare: 'sply' },
  pages: [
    {
      id: 'p1', title: L('Overview'),
      cards: [
        { id: 'k1', type: 'kpi', metric: 'headcount', title: L('People'), grid: { x: 0, y: 0, w: 3, h: 3 } },
        { id: 'k2', type: 'kpi', metric: 'leavers', title: L('Gone'), grid: { x: 3, y: 0, w: 3, h: 3 } },
        { id: 'c1', type: 'chart', chart: 'bar', metrics: ['headcount', 'leavers'], title: L('Chart'), grid: { x: 0, y: 3, w: 6, h: 5 } },
        { id: 't1', type: 'table', metrics: ['headcount'], dimension: 'sector', title: L('Table'), grid: { x: 6, y: 3, w: 6, h: 5 } },
        { id: 'x1', type: 'text', title: L('Notes'), text: L('First line\n\nSecond line'), grid: { x: 0, y: 8, w: 12, h: 2 } },
        { id: 'bad', type: 'kpi', metric: 'ghost', title: L('Broken'), grid: { x: 6, y: 0, w: 3, h: 3 } },
      ],
    },
    { id: 'p2', title: L('Second'), cards: [{ id: 'k3', type: 'kpi', metric: 'headcount', title: L('Other page'), grid: { x: 0, y: 0, w: 3, h: 3 } }] },
  ],
}
const months = ['2024-01', '2024-02', '2025-01', '2025-02']
const value = (id: string, p: string) => (id === 'headcount' ? (p.startsWith('2025') ? 62 : 60) : p.startsWith('2025') ? 3 : 1)
const answer = (queries: Query[]): SessionResult => ({
  months,
  values: { sector: ['A', 'B'] },
  results: queries.map((q) => months.flatMap((p) => (q.dims.length === 0 ? [{ period: p, ...Object.fromEntries(q.metrics.map((id) => [`m_${id}`, value(id, p)])) }] : ['A', 'B'].map((s) => ({ period: p, d_sector: s, ...Object.fromEntries(q.metrics.map((id) => [`m_${id}`, value(id, p)])) }))))),
})
const view = (load: (q: Query[], l: 'vi' | 'en', f: { dim: string; values: string[] }[], v: string[]) => Promise<SessionResult>, cfg = dashboard) =>
  render(<I18nProvider><DashboardScreen dashboard={cfg} semantic={semantic} load={load} /></I18nProvider>)

describe('DashboardScreen', () => {
  it('shows a skeleton while loading, then KPI values with their comparison and the window in the subtitle', async () => {
    let release: (r: SessionResult) => void = () => undefined
    view((q) => new Promise((res) => { release = () => res(answer(q)) }))
    expect(screen.getByLabelText('Đang tính các chỉ số').getAttribute('aria-busy')).toBe('true')
    release(answer([]))
    expect(await screen.findByText('People')).toBeTruthy()
    expect(screen.getByText('T1–T2 2025 so với T1–T2 2024')).toBeTruthy()
  })

  it('KPI: value, change against the same period last year, tone by "higher is better" (not by sign)', async () => {
    view((q) => Promise.resolve(answer(q)))
    const people = (await screen.findByText('People')).closest('.kpi') as HTMLElement
    expect(within(people).getByText('62')).toBeTruthy()
    const cap = within(people).getByText(/\+2 so với T1–T2 2024/)
    expect(cap.className).toContain('good')
    // leavers rose from 2 to 6 over the window: up, but lower is better, so it is bad
    const gone = screen.getByText('Gone').closest('.kpi') as HTMLElement
    expect(within(gone).getByText(/\+4 so với/).className).toContain('bad')
  })

  it('a card that cannot be calculated shows its own error and the other cards still draw', async () => {
    view((q) => Promise.resolve(answer(q.filter((x) => !x.metrics.includes('ghost')))))
    expect(await screen.findByText(/Thẻ này không tính được/)).toBeTruthy()
    expect(screen.getByText('People')).toBeTruthy()
  })

  it('chart cards get an option with the card width; table cards show categories; text cards show paragraphs', async () => {
    built.length = 0
    view((q) => Promise.resolve(answer(q)))
    await screen.findByText('People')
    await waitFor(() => expect(built.length).toBeGreaterThan(0))
    const option = built[0] as { legend?: unknown; series: unknown[] }
    expect(option.series).toHaveLength(2)
    expect(option.legend).toBeDefined()
    const table = screen.getByText('Table').closest('section') as HTMLElement
    expect(within(table).getByText('A')).toBeTruthy()
    expect(within(table).getByText('B')).toBeTruthy()
    expect(screen.getByText('First line')).toBeTruthy()
    expect(screen.getByText('Second line')).toBeTruthy()
  })

  it('places cards on the 12-column grid from their config', async () => {
    view((q) => Promise.resolve(answer(q)))
    const k2 = (await screen.findByText('Gone')).closest('.kpi') as HTMLElement
    expect(k2.style.gridColumn).toBe('4 / span 3')
    expect(k2.style.gridRow).toBe('1 / span 3')
  })

  it('page tabs switch the cards without a new query', async () => {
    const load = vi.fn((q: Query[]) => Promise.resolve(answer(q)))
    view(load)
    await screen.findByText('People')
    const calls = load.mock.calls.length
    screen.getByRole('tab', { name: 'Second' }).click()
    expect(await screen.findByText('Other page')).toBeTruthy()
    expect(screen.queryByText('People')).toBeNull()
    expect(load.mock.calls.length).toBe(calls)
  })

  it('nothing loaded: says so and links to the reports screen', async () => {
    view(() => Promise.resolve({ months: [], results: [], values: {} }))
    expect(await screen.findByText('Chưa có báo cáo năm nào được nạp')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mở trang Báo cáo năm' }).getAttribute('href')).toBe('#reports')
  })

  it('a failed load is an alert with the message and a link to the metric configuration', async () => {
    view(() => Promise.reject(new Error('Binder Error: boom')))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('boom')
    expect(within(alert).getByRole('link').getAttribute('href')).toBe('#metrics')
  })

  it('a config without pages says so', async () => {
    view((q) => Promise.resolve(answer(q)), {})
    expect(await screen.findByText('Cấu hình chưa có trang nào.')).toBeTruthy()
  })

  describe('time controls', () => {
    const open = async () => {
      const load = vi.fn((q: Query[]) => Promise.resolve(answer(q)))
      view(load)
      await screen.findByText('People')
      return load
    }
    const pickOption = (dropdown: RegExp, option: string) => {
      fireEvent.click(screen.getByRole('combobox', { name: dropdown }))
      fireEvent.click(screen.getByRole('option', { name: option }))
    }
    it('defaults: as of the latest month, YTD, same period last year; Reset is disabled until something changes', async () => {
      await open()
      expect(screen.getByRole('radio', { name: 'YTD' }).getAttribute('aria-checked')).toBe('true')
      expect((screen.getByRole('button', { name: 'Đặt lại' }) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByRole('combobox', { name: /So sánh với/ }).textContent).toContain('Cùng kỳ năm trước')
    })
    it('As of a earlier month recalculates every card and the sentence, without a new query', async () => {
      const load = await open()
      const calls = load.mock.calls.length
      pickOption(/Đến tháng/, 'T1 2025')
      expect(screen.getByText('T1 2025 so với T1 2024')).toBeTruthy()
      expect(load.mock.calls.length).toBe(calls)
    })
    it('View changes the window: Month shows one month against the same month last year', async () => {
      await open()
      fireEvent.click(screen.getByRole('radio', { name: 'Tháng' }))
      expect(screen.getByText('T2 2025 so với T2 2024')).toBeTruthy()
      const gone = screen.getByText('Gone').closest('.kpi') as HTMLElement
      expect(within(gone).getByText(/\+2 so với T2 2024/)).toBeTruthy()
    })
    it('Compare to None removes the comparison captions and the "vs" in the sentence; Reset brings the defaults back', async () => {
      await open()
      pickOption(/So sánh với/, 'Không so sánh')
      expect(screen.getByText('T1–T2 2025')).toBeTruthy()
      const people = screen.getByText('People').closest('.kpi') as HTMLElement
      expect(within(people).queryByText(/so với/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Đặt lại' }))
      expect(screen.getByText('T1–T2 2025 so với T1–T2 2024')).toBeTruthy()
    })
  })

  describe('global filters', () => {
    const withFilter: DashboardConfig = { ...dashboard, filters: [{ id: 'sector', dimension: 'sector', label: L('Sector') }] }

    it('offers the values from the answer; picking one reloads with that filter, Reset clears it', async () => {
      const load = vi.fn<Parameters<typeof view>[0]>((q) => Promise.resolve(answer(q)))
      view(load, withFilter)
      await screen.findByText('People')
      expect(load.mock.calls[0]?.[3]).toEqual(['sector'])
      expect(load.mock.calls[0]?.[2]).toEqual([])
      fireEvent.click(screen.getByRole('combobox', { name: /Sector/ }))
      fireEvent.click(await screen.findByRole('option', { name: /^A$/ }))
      await waitFor(() => expect(load.mock.calls.at(-1)?.[2]).toEqual([{ dim: 'sector', values: ['A'] }]))
      fireEvent.click(screen.getByRole('button', { name: 'Đặt lại' }))
      await waitFor(() => expect(load.mock.calls.at(-1)?.[2]).toEqual([]))
    })

    it('picking every value is the same as no filter', async () => {
      const load = vi.fn<Parameters<typeof view>[0]>((q) => Promise.resolve(answer(q)))
      view(load, withFilter)
      await screen.findByText('People')
      fireEvent.click(screen.getByRole('combobox', { name: /Sector/ }))
      fireEvent.click(await screen.findByRole('option', { name: /^A$/ }))
      fireEvent.click(await screen.findByRole('option', { name: /^B$/ }))
      await waitFor(() => expect(load.mock.calls.at(-1)?.[2]).toEqual([]))
    })

    it('keeps the cards on screen (busy) while the filtered answer is in flight', async () => {
      let release: (r: SessionResult) => void = () => undefined
      let n = 0
      const load = (q: Query[]) => (++n === 1 ? Promise.resolve(answer(q)) : new Promise<SessionResult>((res) => { release = () => res(answer(q)) }))
      view(load, withFilter)
      await screen.findByText('People')
      fireEvent.click(screen.getByRole('combobox', { name: /Sector/ }))
      fireEvent.click(await screen.findByRole('option', { name: /^A$/ }))
      await waitFor(() => expect(document.querySelector('.dash')?.getAttribute('aria-busy')).toBe('true'))
      expect(screen.getByText('People')).toBeTruthy()
      release(answer([]))
      await waitFor(() => expect(document.querySelector('.dash')?.getAttribute('aria-busy')).toBe('false'))
    })

    it('says when a card is not reached by an active filter', async () => {
      const other: SemanticConfig = { ...semantic, datasets: [...(semantic.datasets ?? []), { id: 'e', label: L('e'), table: 'x' }], metrics: [...(semantic.metrics ?? []), { ...m('other', true), form: { dataset: 'e', aggregation: 'count' as const } }] }
      const cfg: DashboardConfig = { ...withFilter, pages: [{ id: 'p1', title: L('Overview'), cards: [{ id: 'o', type: 'kpi', metric: 'other', title: L('Elsewhere'), grid: { x: 0, y: 0, w: 3, h: 3 } }] }] }
      const load = (q: Query[]) => Promise.resolve(answer(q))
      render(<I18nProvider><DashboardScreen dashboard={cfg} semantic={other} load={load} /></I18nProvider>)
      await screen.findByText('Elsewhere')
      expect(screen.queryByText(/Không lọc theo/)).toBeNull()
      fireEvent.click(screen.getByRole('combobox', { name: /Sector/ }))
      fireEvent.click(await screen.findByRole('option', { name: /^A$/ }))
      expect(await screen.findByText('Không lọc theo Sector')).toBeTruthy()
    })
  })

  describe('export', () => {
    const open = (onExport?: (f: 'xlsx' | 'csv', t: { asOf: string; view: string; compare: string }) => Promise<void>) =>
      render(<I18nProvider><DashboardScreen dashboard={dashboard} semantic={semantic} load={(q) => Promise.resolve(answer(q))} onExport={onExport as never} /></I18nProvider>)

    it('has no export buttons when the host cannot export', async () => {
      open()
      await screen.findByText('People')
      expect(screen.queryByRole('button', { name: 'Xuất Excel' })).toBeNull()
    })

    it('exports Excel or CSV with the time controls on screen', async () => {
      const onExport = vi.fn(() => Promise.resolve())
      open(onExport)
      await screen.findByText('People')
      fireEvent.click(screen.getByRole('button', { name: 'Xuất CSV' }))
      await waitFor(() => expect(onExport).toHaveBeenCalledWith('csv', { asOf: '2025-02', view: 'ytd', compare: 'sply' }))
      fireEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
      await waitFor(() => expect(onExport).toHaveBeenLastCalledWith('xlsx', { asOf: '2025-02', view: 'ytd', compare: 'sply' }))
    })

    it('shows the reason when the export fails and lets the user try again', async () => {
      const onExport = vi.fn(() => Promise.reject(new Error('No yearly report is loaded')))
      open(onExport)
      await screen.findByText('People')
      fireEvent.click(screen.getByRole('button', { name: 'Xuất Excel' }))
      expect(await screen.findByText(/No yearly report is loaded/)).toBeTruthy()
      await waitFor(() => expect((screen.getByRole('button', { name: 'Xuất Excel' }) as HTMLButtonElement).disabled).toBe(false))
    })
  })
})
