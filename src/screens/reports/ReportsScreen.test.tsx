import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { AddFileResult, LibraryEntry } from '../../library/core'
import { ReportsScreen } from './ReportsScreen'

const entry = (year: number, over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  year, months: [`${year}-01`, `${year}-12`], fileName: `report_${year}.xlsx`, hash: `h${year}`, configVersion: null, loadedAt: 'x', hcRows: 10, employees: 60 + (year % 10), ...over,
})
const file = (name: string) => new File(['x'], name)

interface Hooks {
  onAdd?: (f: File, drop?: number) => Promise<AddFileResult>
  onRemove?: (year: number) => Promise<void>
  onClear?: () => Promise<void>
}
function Harness({ initial = [], limit = 3, loadError = null, ...h }: Hooks & { initial?: LibraryEntry[] | null; limit?: number; loadError?: string | null }) {
  const [entries, setEntries] = useState<LibraryEntry[] | null>(initial)
  const add = async (f: File, drop?: number): Promise<AddFileResult> => {
    const r = await (h.onAdd ?? (() => Promise.reject(new Error('no onAdd'))))(f, drop)
    if (r.ok && (r.outcome.kind === 'added' || r.outcome.kind === 'replaced')) {
      const e = r.outcome.entry
      setEntries((cur) => [...(cur ?? []).filter((x) => x.year !== e.year && x.year !== (r.outcome.kind === 'added' ? r.outcome.dropped : -1)), e].sort((a, b) => a.year - b.year))
    }
    return r
  }
  return (
    <I18nProvider>
      <ReportsScreen
        entries={entries}
        limit={limit}
        loadError={loadError}
        onAdd={add}
        onRemove={async (y) => { await h.onRemove?.(y); setEntries((c) => (c ?? []).filter((e) => e.year !== y)) }}
        onClear={async () => { await h.onClear?.(); setEntries([]) }}
      />
    </I18nProvider>
  )
}
const pickFiles = (...names: string[]) => fireEvent.change(screen.getByLabelText('Chọn file báo cáo năm'), { target: { files: names.map(file) } })
const rows = () => screen.getAllByRole('row').slice(1)

describe('ReportsScreen', () => {
  it('shows a skeleton while loading, with no empty message yet', () => {
    render(<Harness initial={null} />)
    expect(screen.getByLabelText('Đang đọc thư viện báo cáo').getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByText(/Chưa có báo cáo nào/)).toBeNull()
  })

  it('empty: says what to do next and has one upload entry only', () => {
    render(<Harness initial={[]} />)
    expect(screen.getByText(/Chưa có báo cáo nào/)).toBeTruthy()
    expect(screen.getAllByLabelText('Chọn file báo cáo năm')).toHaveLength(1)
    expect(screen.getByText(/0 trên 3 năm đã nạp/)).toBeTruthy()
  })

  it('a read error is shown as an alert', () => {
    render(<Harness initial={[]} loadError="boom" />)
    expect(screen.getByRole('alert').textContent).toContain('boom')
  })

  it('lists the years newest first with months, employees, file and the config version', () => {
    render(<Harness initial={[entry(2024), entry(2025, { configVersion: 12 })]} />)
    expect(screen.getByText(/2 trên 3 năm đã nạp/)).toBeTruthy()
    const [r1, r2] = rows()
    expect(r1?.textContent).toContain('2025')
    expect(r1?.textContent).toContain('2025-01–2025-12')
    expect(r1?.textContent).toContain('v12')
    expect(r1?.textContent).toContain('report_2025.xlsx')
    expect(r2?.textContent).toContain('chưa phát hành')
  })

  it('adding a new year shows a banner and a row', async () => {
    const onAdd = vi.fn(() => Promise.resolve<AddFileResult>({ ok: true, outcome: { kind: 'added', entry: entry(2025) } }))
    render(<Harness onAdd={onAdd} />)
    pickFiles('report_2025.xlsx')
    expect(await screen.findByText(/report_2025\.xlsx đã thêm/)).toBeTruthy()
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: 'report_2025.xlsx' }), undefined)
  })

  it('replacing a loaded year marks it Replaced and says so', async () => {
    const onAdd = () => Promise.resolve<AddFileResult>({ ok: true, outcome: { kind: 'replaced', entry: entry(2025, { fileName: 'new.xlsx', hash: 'n' }), previous: entry(2025) } })
    render(<Harness initial={[entry(2025)]} onAdd={onAdd} />)
    pickFiles('new.xlsx')
    expect(await screen.findByText(/đã được thay bằng file mới/)).toBeTruthy()
    expect(within(rows()[0] as HTMLElement).getByText('Đã thay')).toBeTruthy()
  })

  it('the same file again is a notice and changes nothing', async () => {
    const onAdd = () => Promise.resolve<AddFileResult>({ ok: true, outcome: { kind: 'unchanged', entry: entry(2025) } })
    render(<Harness initial={[entry(2025)]} onAdd={onAdd} />)
    pickFiles('again.xlsx')
    expect(await screen.findByText(/giống hệt file đã nạp/)).toBeTruthy()
    expect(rows()).toHaveLength(1)
  })

  it('a refused file shows the reader\'s reason as an alert', async () => {
    const onAdd = () => Promise.resolve<AddFileResult>({ ok: false, problem: { code: 'NOT_A_REPORT', message: 'no Meta', params: {} } })
    render(<Harness onAdd={onAdd} />)
    pickFiles('x.xlsx')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('x.xlsx')
    expect(alert.textContent).toContain('không phải báo cáo năm')
  })

  it('a full library asks which year to drop in a dialog, then adds with that year', async () => {
    const calls: (number | undefined)[] = []
    const onAdd = (_f: File, drop?: number): Promise<AddFileResult> => {
      calls.push(drop)
      return Promise.resolve(drop === undefined
        ? { ok: true, outcome: { kind: 'full', year: 2026, loaded: [2024, 2025, 2023], limit: 3 } }
        : { ok: true, outcome: { kind: 'added', entry: entry(2026), dropped: drop } })
    }
    render(<Harness initial={[entry(2023), entry(2024), entry(2025)]} onAdd={onAdd} />)
    pickFiles('report_2026.xlsx')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('2026')
    fireEvent.click(within(dialog).getByRole('button', { name: /Bỏ năm 2023/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls).toEqual([undefined, 2023])
    await waitFor(() => expect(rows().map((r) => r.textContent?.slice(0, 4))).toEqual(['2026', '2025', '2024']))
  })

  it('skipping in the full dialog adds nothing and the next file still runs', async () => {
    const seen: string[] = []
    const onAdd = (f: File): Promise<AddFileResult> => {
      seen.push(f.name)
      return Promise.resolve(f.name === 'a.xlsx' ? { ok: true, outcome: { kind: 'full', year: 2026, loaded: [2025], limit: 1 } } : { ok: true, outcome: { kind: 'unchanged', entry: entry(2025) } })
    }
    render(<Harness limit={1} initial={[entry(2025)]} onAdd={onAdd} />)
    pickFiles('a.xlsx', 'b.xlsx')
    fireEvent.click(await screen.findByRole('button', { name: 'Không thêm file này' }))
    await waitFor(() => expect(seen).toEqual(['a.xlsx', 'b.xlsx']))
    expect(rows()).toHaveLength(1)
  })

  it('removing a year needs the year typed; Esc closes the dialog and keeps it', async () => {
    const onRemove = vi.fn(() => Promise.resolve())
    render(<Harness initial={[entry(2024), entry(2025)]} onRemove={onRemove} />)
    fireEvent.click(within(rows()[0] as HTMLElement).getByRole('button', { name: /Xoá 2025/ }))
    let dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Xoá' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onRemove).not.toHaveBeenCalled()
    fireEvent.click(within(rows()[0] as HTMLElement).getByRole('button', { name: /Xoá 2025/ }))
    dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '2025' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xoá' }))
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith(2025))
    await waitFor(() => expect(rows()).toHaveLength(1))
  })

  it('remove all needs the word typed and is disabled when empty', async () => {
    const onClear = vi.fn(() => Promise.resolve())
    const { unmount } = render(<Harness initial={[]} />)
    expect((screen.getByRole('button', { name: 'Xoá tất cả' }) as HTMLButtonElement).disabled).toBe(true)
    unmount()
    render(<Harness initial={[entry(2025)]} onClear={onClear} />)
    fireEvent.click(screen.getByRole('button', { name: 'Xoá tất cả' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'TẤT CẢ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xoá' }))
    await waitFor(() => expect(onClear).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/Chưa có báo cáo nào/)).toBeTruthy())
  })

  it('exactly one primary button on the screen', () => {
    render(<Harness initial={[entry(2025)]} />)
    expect(document.querySelectorAll('button.primary, .btn.primary')).toHaveLength(1)
  })
})
