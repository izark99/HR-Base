import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { DEFAULT_REPORT } from '../../config/presets/report'
import { DEFAULT_SEMANTIC } from '../../config/presets/semantic'
import type { ReportConfig } from '../../config/types'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { Lang } from '../../i18n/i18n'
import type { RenderedSheet } from '../../report/tables'
import { ReportScreen } from './ReportScreen'

type Preview = (r: ReportConfig, lang: Lang) => Promise<RenderedSheet[] | null>
function Harness({ initial = DEFAULT_REPORT, onConfig, onPreview = () => Promise.resolve(null) }: { initial?: ReportConfig; onConfig?: (c: ReportConfig) => void; onPreview?: Preview }) {
  const [cfg, setCfg] = useState<ReportConfig>(initial)
  return (
    <I18nProvider>
      <ReportScreen value={cfg} onChange={(c) => { setCfg(c); onConfig?.(c) }} semantic={DEFAULT_SEMANTIC} onPreview={onPreview} />
    </I18nProvider>
  )
}
const inList = (name: string) => screen.getAllByRole('option').filter((o) => o.closest(`[aria-label="${name}"]`))
const sheets = () => inList('Các sheet')
const blocks = () => inList('Khối của sheet')
const pick = (dropdown: string, option: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: new RegExp(dropdown) }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

describe('ReportScreen', () => {
  it('lists the sheets of the default report in order and says the data sheets are fixed', () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bố cục báo cáo')
    expect(sheets().map((s) => s.textContent)).toEqual(
      (DEFAULT_REPORT.sheets ?? []).map((s, i) => expect.stringContaining(`${i + 1}${s.title.vi}`) as unknown as string),
    )
    expect(sheets()[0]?.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText(/Data_HC · Data_Pay · Meta/)).toBeTruthy()
  })

  it('selecting a sheet shows its blocks; selecting a block shows its editor', () => {
    render(<Harness />)
    fireEvent.click(sheets()[1] ?? document.body)
    expect(blocks()).toHaveLength(4)
    fireEvent.click(blocks()[1] ?? document.body)
    expect(screen.getByLabelText('Tên bảng Excel')).toHaveProperty('value', 'tbl_headcount_sector')
  })

  it('editing a column name changes the config and nothing else', () => {
    const seen: ReportConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(sheets()[1] ?? document.body)
    fireEvent.click(blocks()[0] ?? document.body)
    const row = within(screen.getByRole('group', { name: 'Cột 1' }))
    expect(row.getByLabelText('Tên (VI)')).toHaveProperty('value', 'Nhân sự')
    fireEvent.change(row.getByLabelText('Tên (VI)'), { target: { value: 'Quân số' } })
    const cols = seen.at(-1)?.sheets?.[1]?.blocks?.[0]?.columns
    expect(cols?.[0]?.label.vi).toBe('Quân số')
    expect(cols?.[0]?.metric).toBe('headcount')
    expect(seen.at(-1)?.sheets?.[0]).toEqual(DEFAULT_REPORT.sheets?.[0])
  })

  it('changing the layout converts the table and keeps the report valid', () => {
    const seen: ReportConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(sheets()[2] ?? document.body)
    pick('Kiểu bảng', 'Theo chỉ số')
    const b = seen.at(-1)?.sheets?.[2]?.blocks?.[0]
    expect(b?.layout).toBe('items')
    expect(b?.items).toHaveLength(12)
    expect(b?.columns).toBeUndefined()
    expect(screen.queryByText('Cần sửa trước khi dùng')).toBeNull()
  })

  it('adds a column, a sheet and a block', () => {
    const seen: ReportConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(sheets()[2] ?? document.body)
    fireEvent.click(screen.getByRole('button', { name: 'Thêm cột' }))
    expect(seen.at(-1)?.sheets?.[2]?.blocks?.[0]?.columns).toHaveLength(13)
    fireEvent.click(screen.getByRole('button', { name: 'Thêm sheet' }))
    expect(sheets()).toHaveLength(7)
    expect(sheets().at(-1)?.getAttribute('aria-selected')).toBe('true')
    pick('Thêm khối', 'Bảng tổng hợp')
    expect(seen.at(-1)?.sheets?.at(-1)?.blocks).toHaveLength(1)
    expect(screen.queryByText('Cần sửa trước khi dùng')).toBeNull()
  })

  it('removing a sheet needs the typed id', () => {
    const seen: ReportConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(sheets()[5] ?? document.body)
    fireEvent.click(screen.getAllByRole('button', { name: 'Xoá' }).find((b) => b.closest('.card-head')?.textContent?.startsWith('Sheet:')) as HTMLElement)
    const dialog = within(screen.getByRole('dialog'))
    const remove = dialog.getByRole('button', { name: 'Xoá' })
    expect(remove).toHaveProperty('disabled', true)
    fireEvent.change(dialog.getByLabelText(/Gõ mã/), { target: { value: 'data_quality' } })
    expect(remove).toHaveProperty('disabled', false)
    fireEvent.click(remove)
    expect(seen.at(-1)?.sheets?.map((s) => s.id)).not.toContain('data_quality')
    expect(sheets()).toHaveLength(5)
  })

  it('a reused table name shows the problem and disables Preview', () => {
    const dup: ReportConfig = {
      ...DEFAULT_REPORT,
      sheets: (DEFAULT_REPORT.sheets ?? []).map((s) => (s.id === 'movement' ? { ...s, blocks: (s.blocks ?? []).map((b) => ({ ...b, table: 'tbl_overview' })) } : s)),
    }
    render(<Harness initial={dup} />)
    expect(screen.getByText('Cần sửa trước khi dùng')).toBeTruthy()
    expect(screen.getByText(/used twice/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Xem trước' })).toHaveProperty('disabled', true)
  })

  it('Preview without a loaded year explains what is missing', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước' }))
    expect(await screen.findByText(/Chưa có báo cáo năm nào được nạp/)).toBeTruthy()
  })

  it('Preview shows the first 6 rows of each table of the selected sheet', async () => {
    const rendered: RenderedSheet[] = [{
      id: 'overview', name: 'Overview',
      blocks: [{ kind: 'table', name: 'tbl_overview', headers: ['Metric', 'Value'], rows: Array.from({ length: 9 }, (_, i) => [`row ${i}`, i * 1000]), formats: [] }],
    }]
    let asked: Lang | null = null
    render(<Harness onPreview={(_, l) => { asked = l; return Promise.resolve(rendered) }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước' }))
    const table = await screen.findByRole('table', { name: 'tbl_overview' })
    expect(within(table).getAllByRole('row')).toHaveLength(7)
    expect(asked).toBe('vi')
    fireEvent.click(sheets()[1] ?? document.body)
    await waitFor(() => expect(screen.queryByRole('table', { name: 'tbl_overview' })).toBeNull())
  })

  it('a failing preview shows the message', async () => {
    render(<Harness onPreview={() => Promise.reject(new Error('boom'))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước' }))
    expect(await screen.findByText(/boom/)).toBeTruthy()
  })

  it('uses only custom controls and one primary button at most', () => {
    const { container } = render(<Harness />)
    expect(container.querySelectorAll('select, input[type=date], input[type=checkbox], input[type=search]')).toHaveLength(0)
    expect(container.querySelectorAll('.btn.primary').length).toBeLessThanOrEqual(1)
  })
})
