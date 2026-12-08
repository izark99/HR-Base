import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOOKUP_IDS, DEFAULT_PIPELINE } from '../../config/presets/pipeline'
import type { PipelineConfig } from '../../config/types'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { PreviewResult } from '../../pipeline/preview'
import { PipelineScreen, type Lookups } from './PipelineScreen'

const lookups = (): Lookups => Object.fromEntries(DEFAULT_LOOKUP_IDS.map((id) => [id, []]))

function Harness({ initial = DEFAULT_PIPELINE, onPreview = () => Promise.resolve<PreviewResult>({ ok: false, fileName: 'f', errors: ['x'] }), onConfig }: { initial?: PipelineConfig; onPreview?: (f: File, id: string) => Promise<PreviewResult>; onConfig?: (c: PipelineConfig) => void }) {
  const [cfg, setCfg] = useState(initial)
  const [lk, setLk] = useState(lookups)
  return (
    <I18nProvider>
      <PipelineScreen
        value={cfg}
        onChange={(c) => {
          setCfg(c)
          onConfig?.(c)
        }}
        lookups={lk}
        onLookups={setLk}
        onPreview={onPreview}
      />
    </I18nProvider>
  )
}
const stepNames = () => within(screen.getByRole('list', { name: 'Các bước' })).getAllByRole('listitem').map((li) => li.querySelector('.step-main .small')?.textContent)

describe('PipelineScreen', () => {
  it('lists the six preset sources, all valid, with the first selected', () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pipeline')
    const sources = screen.getAllByRole('option')
    expect(sources).toHaveLength(6)
    expect(sources[0]?.getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByText('Hợp lệ')).toHaveLength(6)
    expect(screen.queryByText('Có lỗi')).toBeNull()
  })
  it('shows the steps of the selected source in order and switches source on click', () => {
    render(<Harness />)
    expect(stepNames().slice(0, 4)).toEqual(['Nhận diện', 'Tiêu đề', 'Kỳ', 'Cột'])
    fireEvent.click(screen.getAllByRole('option')[1] as HTMLElement)
    expect(stepNames()).toContain('Chuyển cột thành dòng')
  })
  it('editing a step setting changes the config and the step summary', () => {
    const onConfig = vi.fn()
    render(<Harness onConfig={onConfig} />)
    fireEvent.click(screen.getByRole('button', { name: /Tiêu đề/ }))
    fireEvent.change(screen.getByLabelText('Số dòng tiêu đề'), { target: { value: '3' } })
    const cfg = onConfig.mock.calls.at(-1)?.[0] as PipelineConfig
    expect(cfg.sources?.[0]?.steps[1]).toMatchObject({ type: 'header', rows: 3 })
    expect(screen.getByRole('button', { name: /^Tiêu đề3 × /i })).toBeTruthy()
  })
  it('an invalid edit shows the problem and disables running', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Tiêu đề/ }))
    fireEvent.change(screen.getByLabelText('Tên cột mã nhân viên (mỗi dòng một tên)'), { target: { value: '' } })
    expect(screen.getByText('Cần sửa trước khi chạy')).toBeTruthy()
    expect(screen.getByText('Có lỗi')).toBeTruthy()
    expect((screen.getByLabelText('Chạy thử trên file') as HTMLInputElement).disabled).toBe(true)
  })
  it('adds a step in order, moves it and removes it', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('combobox', { name: /Loại bước/ }))
    fireEvent.click(screen.getByRole('option', { name: 'Lọc' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thêm bước' }))
    const names = stepNames()
    expect(names.at(-1)).toBe('Bảng đích')
    expect(names.at(-2)).toBe('Lọc')
    fireEvent.click(screen.getByRole('button', { name: 'Lên 14' }))
    expect(stepNames().at(-3)).toBe('Lọc')
    fireEvent.click(screen.getAllByRole('button', { name: 'Xoá bước' })[0] as HTMLElement)
    expect(stepNames()).not.toContain('Lọc')
  })
  it('adds a new source that is valid, and removes it only after its id is typed', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Thêm nguồn' }))
    expect(screen.getAllByRole('option')).toHaveLength(7)
    expect(screen.getAllByText('Hợp lệ')).toHaveLength(7)
    fireEvent.click(screen.getByRole('button', { name: 'Xoá nguồn' }))
    const remove = within(screen.getByRole('dialog')).getByRole('button', { name: 'Xoá' }) as HTMLButtonElement
    expect(remove.disabled).toBe(true)
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox'), { target: { value: 'new_source' } })
    expect(remove.disabled).toBe(false)
    fireEvent.click(remove)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByRole('option')).toHaveLength(6)
  })
  it('Esc cancels the removal dialog', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Xoá nguồn' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByRole('option')).toHaveLength(6)
  })
  it('runs a file in the worker and shows rows, counts and rejected rows with reasons', async () => {
    const onPreview = vi.fn(() =>
      Promise.resolve<PreviewResult>({
        ok: true,
        fileName: 'march.xlsx',
        sourceId: 'headcount',
        period: '2025-03',
        table: 'hc',
        columns: ['period', 'employee_id'],
        rowCount: 2,
        rows: [{ period: '2025-03', employee_id: 'E1' }, { period: '2025-03', employee_id: 'E2' }],
        rejectedCount: 1,
        rejected: [{ row: 7, issues: ['joined: not a date: "soon"'] }],
        skipped: 1,
      }),
    )
    render(<Harness onPreview={onPreview} />)
    const file = new File(['x'], 'march.xlsx')
    fireEvent.change(screen.getByLabelText('Chạy thử trên file'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByRole('table', { name: 'Xem trước kết quả' })).toBeTruthy())
    expect(onPreview).toHaveBeenCalledWith(file, 'headcount')
    expect(screen.getByText('E2')).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Dòng bị loại' })).toBeTruthy()
    expect(screen.getByText('joined: not a date: "soon"')).toBeTruthy()
    expect(screen.getByText(/2 dòng · 1 dòng bị loại · 1 dòng bỏ qua/)).toBeTruthy()
  })
  it('shows the errors of a file that cannot be processed, also when the worker throws', async () => {
    const onPreview = vi.fn(() => Promise.reject(new Error('worker crashed')))
    render(<Harness onPreview={onPreview} />)
    fireEvent.change(screen.getByLabelText('Chạy thử trên file'), { target: { files: [new File(['x'], 'bad.xlsx')] } })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('worker crashed'))
    expect(screen.getByRole('alert').textContent).toContain('bad.xlsx')
  })
  it('imports a lookup CSV for the selected lookup step', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Tra cứu.*status_raw/ }))
    expect(screen.getByText('0 dòng trong bảng tra cứu')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Nhập bảng tra cứu từ CSV'), { target: { files: [new File(['raw,value\nA,Active\nB,Inactive\n'], 'status.csv')] } })
    await waitFor(() => expect(screen.getByText('2 dòng trong bảng tra cứu')).toBeTruthy())
  })
  it('has one primary button and no native select, date, checkbox or search inputs', () => {
    render(<Harness />)
    expect(document.querySelectorAll('.btn.primary')).toHaveLength(1)
    expect(document.querySelector('select, input[type=date], input[type=checkbox], input[type=search]')).toBeNull()
  })
  it('tells the user when there are no sources', () => {
    render(<Harness initial={{ sources: [] }} />)
    expect(screen.getByText('Chưa có nguồn nào. Thêm nguồn để bắt đầu.')).toBeTruthy()
    expect((screen.getByLabelText('Chạy thử trên file') as HTMLInputElement).disabled).toBe(true)
  })
})
