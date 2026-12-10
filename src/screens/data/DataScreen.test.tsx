import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PIPELINE } from '../../config/presets/pipeline'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { Inspected } from '../../report/monthly-core'
import type { MonthlyOutcome } from '../../report/monthly-run'
import { DataScreen, MAX_BYTES, MAX_FILES, type DataScreenProps } from './DataScreen'

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name)
const okReport: Inspected = { ok: true, year: 2025, months: ['2025-01', '2025-02'] }
const outcome = (over: Partial<MonthlyOutcome> = {}): MonthlyOutcome => ({
  ok: true,
  years: [],
  notices: [],
  loads: [{ table: 'hc', sourceId: 'nhansu', period: '2025-03', fileName: 'NHANSU_03.xlsx', kind: 'added', rowsBefore: 0, rowsAfter: 120 }] as MonthlyOutcome['loads'],
  fileErrors: [],
  rejected: [],
  reports: [{ year: 2025, fileName: 'report_2025.xlsx', bytes: new Uint8Array([1, 2, 3]), months: ['2025-01', '2025-03'] }],
  ...over,
})

function setup(props: Partial<DataScreenProps> = {}) {
  const p: DataScreenProps = {
    pipeline: DEFAULT_PIPELINE,
    lookups: { pay_item_map: [], job_map: [{ a: 1 }] },
    onLookups: vi.fn(),
    onInspect: vi.fn(() => Promise.resolve(okReport)),
    onRun: vi.fn(() => Promise.resolve(outcome())),
    download: vi.fn(),
    ...props,
  }
  render(
    <I18nProvider>
      <DataScreen {...p} />
    </I18nProvider>,
  )
  return p
}
const pickRaw = (files: File[]) => fireEvent.change(screen.getByLabelText('Chọn file dữ liệu thô'), { target: { files } })
const runBtn = () => screen.getByRole('button', { name: 'Chạy cập nhật' })

describe('DataScreen', () => {
  it('starts with Run disabled and exactly one primary button', () => {
    setup()
    expect((runBtn() as HTMLButtonElement).disabled).toBe(true)
    expect(document.querySelectorAll('.btn.primary')).toHaveLength(1)
    expect(document.querySelectorAll('select, textarea, input[type=checkbox], input[type=date]')).toHaveLength(0)
  })

  it('lists chosen files and removes one', () => {
    setup()
    pickRaw([file('a.xlsx'), file('b.xlsx')])
    expect(screen.getByText('a.xlsx')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ file a.xlsx' }))
    expect(screen.queryByText('a.xlsx')).toBeNull()
    expect(screen.getByText('b.xlsx')).toBeTruthy()
  })

  it('refuses a batch over 100 files as a whole and skips files over 30 MB, saying so', () => {
    setup()
    pickRaw(Array.from({ length: MAX_FILES + 3 }, (_, i) => file(`f${i}.xlsx`)))
    expect(screen.getByText('Tối đa 100 file mỗi lần chạy')).toBeTruthy()
    expect(screen.queryByText('f0.xlsx')).toBeNull()
    expect((runBtn() as HTMLButtonElement).disabled).toBe(true)
    pickRaw(Array.from({ length: MAX_FILES }, (_, i) => file(`g${i}.xlsx`)))
    expect(screen.getByText('g49.xlsx')).toBeTruthy()
    const big = file('big.xlsx')
    Object.defineProperty(big, 'size', { value: MAX_BYTES + 1 })
    pickRaw([big])
    expect(screen.getByText('File quá 30 MB bị bỏ qua')).toBeTruthy()
    expect(screen.queryByText('big.xlsx')).toBeNull()
  })

  it('shows the months of a valid previous report and an error for an invalid one, which blocks Run', async () => {
    const onInspect = vi.fn<DataScreenProps['onInspect']>().mockResolvedValueOnce(okReport).mockResolvedValueOnce({ ok: false, code: 'NOT_A_REPORT', message: 'no Meta', params: {} })
    setup({ onInspect })
    pickRaw([file('a.xlsx')])
    fireEvent.change(screen.getByLabelText('Chọn báo cáo'), { target: { files: [file('prev.xlsx')] } })
    await screen.findByText('2025-01–2025-02')
    expect((runBtn() as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Chọn báo cáo'), { target: { files: [file('bad.xlsx')] } })
    await screen.findByText(/không phải báo cáo năm/)
    expect((runBtn() as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps Run disabled while the previous report is still being checked, so it is never run without it', async () => {
    let settle: (i: Inspected) => void = () => undefined
    const onInspect = vi.fn(() => new Promise<Inspected>((r) => { settle = r }))
    const onRun = vi.fn(() => Promise.resolve(outcome()))
    setup({ onInspect, onRun })
    pickRaw([file('a.xlsx')])
    expect((runBtn() as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Chọn báo cáo'), { target: { files: [file('prev.xlsx')] } })
    await waitFor(() => expect((runBtn() as HTMLButtonElement).disabled).toBe(true))
    settle(okReport)
    await waitFor(() => expect((runBtn() as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(runBtn())
    await waitFor(() => expect(onRun).toHaveBeenCalled())
    expect((onRun.mock.calls[0] as unknown as [{ previous: File | null }])[0].previous?.name).toBe('prev.xlsx')
  })

  it('shows a check that throws as a problem with the file and keeps Run off', async () => {
    setup({ onInspect: () => Promise.reject(new Error('boom')) })
    pickRaw([file('a.xlsx')])
    fireEvent.change(screen.getByLabelText('Chọn báo cáo'), { target: { files: [file('p.xlsx')] } })
    await screen.findByText(/Không đọc được file này như bảng tính/)
    expect((runBtn() as HTMLButtonElement).disabled).toBe(true)
  })

  it('runs, shows per-file progress, the result table and a download that passes the report bytes', async () => {
    const onRun = vi.fn<DataScreenProps['onRun']>(async (_in, progress) => {
      progress.onStage('reading')
      progress.onFile({ fileName: 'NHANSU_03.xlsx', index: 0, total: 1, state: 'reading' })
      progress.onFile({ fileName: 'NHANSU_03.xlsx', index: 0, total: 1, state: 'done', rows: 120 })
      return outcome()
    })
    const p = setup({ onRun })
    pickRaw([file('NHANSU_03.xlsx')])
    fireEvent.click(runBtn())
    const ok = await screen.findByRole('status')
    expect(ok.textContent).toContain('report_2025.xlsx')
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(onRun.mock.calls[0]?.[0].files.map((f) => f.name)).toEqual(['NHANSU_03.xlsx'])
    const row = within(screen.getByRole('table', { name: '3 · Kết quả' })).getByText('NHANSU_03.xlsx').closest('tr')
    expect(row?.textContent).toContain('120')
    expect(row?.textContent).toContain('Đã thêm')
    expect(screen.getByRole('list', { name: 'Đang đọc file' }).textContent).toContain('Xong · 120')
    fireEvent.click(screen.getByRole('button', { name: 'Tải xuống report_2025.xlsx' }))
    expect(p.download).toHaveBeenCalledWith('report_2025.xlsx', new Uint8Array([1, 2, 3]))
  })

  it('disables Run while busy', async () => {
    let done: (o: MonthlyOutcome) => void = () => undefined
    const onRun = vi.fn(() => new Promise<MonthlyOutcome>((r) => { done = r }))
    setup({ onRun })
    pickRaw([file('a.xlsx')])
    fireEvent.click(runBtn())
    await waitFor(() => expect((screen.getByRole('button', { name: 'Đang chạy…' }) as HTMLButtonElement).disabled).toBe(true))
    done(outcome())
    await screen.findByRole('status')
  })

  it('warns about replaced months with the sources before and after', async () => {
    const notices = [{ kind: 'month_replaced', sheet: 'pay', period: '2025-02', rowsBefore: 5, rowsAfter: 6, sourcesBefore: ['PAY_OFFICE'], sourcesAfter: ['PAY_OFFICE', 'PAY_SALES'] }] as MonthlyOutcome['notices']
    setup({ onRun: () => Promise.resolve(outcome({ notices })) })
    pickRaw([file('a.xlsx')])
    fireEvent.click(runBtn())
    const warn = await screen.findByText('Tháng đã có trong báo cáo được thay thế')
    expect(warn.parentElement?.textContent).toContain('2025-02')
    expect(warn.parentElement?.textContent).toContain('PAY_OFFICE, PAY_SALES')
  })

  it('shows a refusal and offers no download when the year does not match', async () => {
    setup({ onRun: () => Promise.resolve(outcome({ ok: false, reports: [], refused: { code: 'YEAR_MISMATCH', year: 2024, periods: ['2024-12'] } })) })
    pickRaw([file('a.xlsx')])
    fireEvent.click(runBtn())
    await screen.findByText(/khác với dữ liệu thô/)
    expect(screen.queryByRole('button', { name: /Tải xuống/ })).toBeNull()
  })

  it('lists failed files and writes no report', async () => {
    setup({ onRun: () => Promise.resolve(outcome({ ok: false, reports: [], loads: [], fileErrors: [{ fileName: 'x.xlsx', errors: ['missing column'] }] as MonthlyOutcome['fileErrors'] })) })
    pickRaw([file('x.xlsx')])
    fireEvent.click(runBtn())
    await screen.findByText('File bị lỗi, chưa tạo báo cáo')
    expect(screen.getByText(/missing column/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Tải xuống/ })).toBeNull()
  })

  it('reports an exception from the run and Start over clears everything', async () => {
    setup({ onRun: () => Promise.reject(new Error('worker died')) })
    pickRaw([file('a.xlsx')])
    fireEvent.click(runBtn())
    await screen.findByText(/worker died/)
    fireEvent.click(screen.getByRole('button', { name: 'Làm lại từ đầu' }))
    expect(screen.queryByText(/worker died/)).toBeNull()
    expect(screen.queryByText('a.xlsx')).toBeNull()
  })

  it('imports a lookup CSV into the matching lookup id', async () => {
    const onLookups = vi.fn()
    setup({ onLookups })
    const input = screen.getByLabelText(/pay_item_map/)
    fireEvent.change(input, { target: { files: [new File(['k,v\nA,1\n'], 'm.csv')] } })
    await waitFor(() => expect(onLookups).toHaveBeenCalled())
    const next = onLookups.mock.calls[0]?.[0] as Record<string, unknown[]>
    expect(next.pay_item_map).toEqual([{ k: 'A', v: '1' }])
    expect(next.job_map).toEqual([{ a: 1 }])
  })
})
