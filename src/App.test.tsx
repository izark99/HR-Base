import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { I18nProvider } from './i18n/I18nProvider'
import type { YearData } from './report/contract'
import type { DataClient } from './workers/data-client'
import type { ReportClient } from './workers/report-client'

const year: YearData = { year: 2025, hc: [], pay: [] }
function fakes() {
  const reportModel = vi.fn((req: unknown) => {
  void req
  return Promise.resolve({
      lang: 'vi', title: 't', confidential: 'c', generatedAt: 'x', configVersion: null, year,
      sheets: [{ id: 'overview', name: 'Overview', blocks: [{ kind: 'table', name: 'tbl_overview', headers: ['Chỉ số', 'Giá trị'], rows: [['Tuyển mới', 4]], formats: [[{ kind: 'text' }, { kind: 'number' }]] }] }],
    })
  })
  const data = {
    reportModel,
    inspectReport: vi.fn(),
    monthlyRun: vi.fn(() => Promise.resolve({ ok: true, years: [year], notices: [], loads: [], fileErrors: [], rejected: [] })),
    terminate: vi.fn(),
  } as unknown as DataClient
  const writer: ReportClient = { write: vi.fn(() => Promise.resolve(new Uint8Array([1]))), terminate: vi.fn() }
  return { data, writer, reportModel }
}
const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')) })

describe('App', () => {
  it('renders the shell with the pipeline screen', () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>,
    )
    expect(screen.getByRole('main')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pipeline')
  })

  it('Preview on the report screen says no year is loaded until a monthly update has run, then shows the sheets of the latest year', async () => {
    const { data, writer, reportModel } = fakes()
    render(
      <I18nProvider>
        <App makeClient={() => data} makeReportClient={() => writer} />
      </I18nProvider>,
    )
    go('#report')
    fireEvent.click(await screen.findByRole('button', { name: 'Xem trước' }))
    await screen.findByText(/Chưa có báo cáo năm nào được nạp/)
    expect(reportModel).not.toHaveBeenCalled()

    go('#data')
    fireEvent.change(await screen.findByLabelText('Chọn file dữ liệu thô'), { target: { files: [new File([new Uint8Array(4)], 'a.xlsx')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Chạy cập nhật' }))
    await waitFor(() => expect(data.monthlyRun).toHaveBeenCalled())
    await screen.findByText(/report_2025\.xlsx/)

    go('#report')
    fireEvent.click(await screen.findByRole('button', { name: 'Xem trước' }))
    await screen.findByText('Tuyển mới')
    expect(reportModel).toHaveBeenCalledTimes(2) // once for the report file of the run, once for the preview
    expect(reportModel.mock.calls.at(-1)?.[0]).toMatchObject({ year, lang: 'vi' })
  })
})
