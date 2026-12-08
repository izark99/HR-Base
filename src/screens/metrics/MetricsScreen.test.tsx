import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SEMANTIC } from '../../config/presets/semantic'
import type { SemanticConfig } from '../../config/types'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { DryRunError } from '../../semantic/dryrun'
import type { TestResult } from '../../semantic/test-run'
import { MetricsScreen } from './MetricsScreen'

function Harness({ onCheck = () => Promise.resolve([]), onConfig, onRunTest = () => Promise.resolve<TestResult>({ ok: true, columns: ['period', 'm_headcount'], rows: [{ period: '2025-01', m_headcount: 5 }], truncated: false, ms: 3 }), copy, hasData = true }: { onConfig?: (c: SemanticConfig) => void; onRunTest?: (m: string) => Promise<TestResult>; copy?: (t: string) => Promise<void>; hasData?: boolean; onCheck?: () => Promise<DryRunError[]> }) {
  const [cfg, setCfg] = useState<SemanticConfig>(DEFAULT_SEMANTIC)
  return (
    <I18nProvider>
      <MetricsScreen value={cfg} onChange={(c) => { setCfg(c); onConfig?.(c) }} hasData={hasData} onRunTest={onRunTest} onCheck={onCheck} {...(copy ? { copy } : {})} />
    </I18nProvider>
  )
}
const options = () => screen.getAllByRole('option').filter((o) => o.closest('[aria-label="Danh sách chỉ số"]'))

describe('MetricsScreen', () => {
  it('lists every preset metric and selects the first', () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Chỉ số')
    expect(options()).toHaveLength(DEFAULT_SEMANTIC.metrics?.length ?? -1)
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true')
  })
  it('adds a metric and selects it', () => {
    const seen: SemanticConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Thêm chỉ số' }))
    const n = DEFAULT_SEMANTIC.metrics?.length ?? 0
    expect(options()).toHaveLength(n + 1)
    expect(seen.at(-1)?.metrics?.at(-1)?.id).toBe(`metric_${n + 1}`)
    expect(options().at(-1)?.getAttribute('aria-selected')).toBe('true')
  })
  it('editing the name changes the config', () => {
    const seen: SemanticConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.change(screen.getByLabelText('Tên (EN)'), { target: { value: 'Head count' } })
    expect(seen.at(-1)?.metrics?.[0]?.label.en).toBe('Head count')
  })
  it('Run test shows the result table and the time it took', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Chạy thử' }))
    await waitFor(() => expect(screen.getByRole('table', { name: 'Kết quả chạy thử' })).toBeTruthy())
    expect(within(screen.getByRole('table', { name: 'Kết quả chạy thử' })).getByText('2025-01')).toBeTruthy()
    expect(screen.getByText(/Chạy trong 3 ms/)).toBeTruthy()
  })
  it('Run test shows an error as a banner and says when there is no data', async () => {
    render(<Harness hasData={false} onRunTest={() => Promise.resolve({ ok: false, error: 'Boom' })} />)
    expect(screen.getByText(/Chưa có dữ liệu để chạy thử/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Chạy thử' }))
    await waitFor(() => expect(screen.getByText('Boom')).toBeTruthy())
  })
  it('Run test is blocked while the metric has problems', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Thêm chỉ số' }))
    expect((screen.getByRole('button', { name: 'Chạy thử' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Tên (EN)'), { target: { value: '' } })
    expect(screen.getByText('Cần sửa')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Chạy thử' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('Copy context for AI writes the metric and the syntax rules to the clipboard', async () => {
    const copy = vi.fn(() => Promise.resolve())
    render(<Harness copy={copy} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép ngữ cảnh cho AI' }))
    await waitFor(() => expect(screen.getByText('Đã sao chép')).toBeTruthy())
    const text = (copy.mock.calls[0] as unknown as [string])[0]
    expect(text).toContain('{{metric_id:prev}}')
    expect(text).toContain('Metric being edited')
  })
  it('a blocked clipboard is reported, not swallowed', async () => {
    render(<Harness copy={() => Promise.reject(new Error('denied'))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép ngữ cảnh cho AI' }))
    await waitFor(() => expect(screen.getByText(/Không sao chép được/)).toBeTruthy())
  })
  it('removing needs the id typed', () => {
    const seen: SemanticConfig[] = []
    render(<Harness onConfig={(c) => seen.push(c)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Xoá' }))
    const del = screen.getAllByRole('button', { name: 'Xoá' }).at(-1) as HTMLButtonElement
    expect(del.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Gõ mã để xác nhận/), { target: { value: DEFAULT_SEMANTIC.metrics?.[0]?.id ?? '' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Xoá' }).at(-1) as HTMLButtonElement)
    expect(seen.at(-1)?.metrics).toHaveLength((DEFAULT_SEMANTIC.metrics?.length ?? 0) - 1)
  })
  it('Check config says ready when there are no errors', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra cấu hình' }))
    await waitFor(() => expect(screen.getByText(/sẵn sàng để xuất bản/)).toBeTruthy())
  })
  it('Check config lists each error with its kind and id, and Open selects the metric', async () => {
    const errs: DryRunError[] = [
      { where: 'semantic.metrics.turnover', id: 'turnover', kind: 'metric', message: 'Binder Error: bad column\nLINE 1' },
      { where: 'semantic.datasets.pay', id: 'pay', kind: 'dataset', message: 'Table "x" is not available here' },
    ]
    render(<Harness onCheck={() => Promise.resolve(errs)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra cấu hình' }))
    await waitFor(() => expect(screen.getByText(/2 lỗi/)).toBeTruthy())
    expect(screen.getByText('Binder Error: bad column')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mở' }))
    const sel = options().find((o) => o.getAttribute('aria-selected') === 'true')
    expect(sel?.textContent).toContain('turnover')
  })
  it('a failing check is reported, not swallowed', async () => {
    render(<Harness onCheck={() => Promise.reject(new Error('worker died'))} />)
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra cấu hình' }))
    await waitFor(() => expect(screen.getByText('worker died')).toBeTruthy())
  })
})
