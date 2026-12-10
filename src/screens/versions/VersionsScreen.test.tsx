import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n/I18nProvider'
import type { DryRunError } from '../../semantic/dryrun'
import { ApiError, type Bundle, type VersionInfo } from '../../server/api'
import type { SaveState } from '../../server/sync'
import { VersionsScreen, type VersionsScreenProps } from './VersionsScreen'

const L = (s: string) => ({ vi: s, en: s })
const bundle = (den: string, extra = false): Bundle => ({ schema_version: 1, semantic: { metrics: [{ id: 'turnover', label: L('T'), form: { denominator: den } }, ...(extra ? [{ id: 'hires', label: L('H') }] : [])] } })
const info = (version: number, note: string): VersionInfo => ({ version, note, published_by: 'admin', published_at: Date.UTC(2026, 11, version), schema_version: 1 })
const v1 = bundle('avg')

function view(over: Partial<VersionsScreenProps> & { save?: SaveState } = {}) {
  const props: VersionsScreenProps = {
    draft: bundle('end', true),
    published: { version: 2, bundle: v1 },
    save: 'saved',
    saveErrors: [],
    loadVersions: vi.fn().mockResolvedValue([info(2, 'second'), info(1, 'first')]),
    loadVersion: vi.fn().mockImplementation((n: number) => Promise.resolve(n === 1 ? bundle('begin') : v1)),
    check: vi.fn().mockResolvedValue([]),
    onPublish: vi.fn().mockResolvedValue(3),
    onRollback: vi.fn().mockResolvedValue(undefined),
    onReload: vi.fn().mockResolvedValue(undefined),
    ...over,
  }
  render(<I18nProvider><VersionsScreen {...props} /></I18nProvider>)
  return props
}

describe('VersionsScreen', () => {
  it('shows the draft row, the live badge and the unpublished changes with a diff by object id', async () => {
    view()
    expect(await screen.findByText('v2')).toBeTruthy()
    expect(screen.getByText('Đang dùng')).toBeTruthy()
    expect(screen.getByText(/2 thay đổi chưa phát hành/)).toBeTruthy()
    expect(screen.getByText('semantic.metrics[turnover].form.denominator')).toBeTruthy()
    expect(screen.getByText('semantic.metrics[hires]')).toBeTruthy()
    expect(screen.getByText('"avg" → "end"')).toBeTruthy()
  })

  it('before the first publish everything in the draft counts as new, so v1 can be published', async () => {
    const p = view({ published: { version: 0, bundle: null }, loadVersions: vi.fn().mockResolvedValue([]) })
    expect((await screen.findByRole('button', { name: 'Phát hành v1' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByText('semantic')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Phát hành v1' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Phát hành v1' }))
    await waitFor(() => expect(p.onPublish).toHaveBeenCalled())
  })

  it('Compare against an older version changes the diff', async () => {
    view()
    fireEvent.click(await screen.findByRole('button', { name: 'So sánh v1' }))
    expect(await screen.findByText('"begin" → "end"')).toBeTruthy()
    expect(screen.getByText('Bản nháp so với v1')).toBeTruthy()
  })

  it('nothing to publish: Publish and Discard are off and the draft row is gone', async () => {
    view({ draft: v1 })
    await screen.findByText('v2')
    expect((screen.getByRole('button', { name: 'Phát hành v3' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Bỏ bản nháp' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('Bản nháp')).toBeNull()
    expect(screen.getByText('Không có khác biệt')).toBeTruthy()
  })

  it('Publish runs the formula check first and refuses with the list: nothing is published', async () => {
    const bad: DryRunError[] = [{ where: 'semantic.metrics.turnover', id: 'turnover', kind: 'metric', message: 'Column hc_prev does not exist' }]
    const p = view({ check: vi.fn().mockResolvedValue(bad) })
    fireEvent.click(await screen.findByRole('button', { name: 'Phát hành v3' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phát hành v3' }))
    expect(await within(dialog).findByText('semantic.metrics.turnover: Column hc_prev does not exist')).toBeTruthy()
    expect(p.onPublish).not.toHaveBeenCalled()
  })

  it('Publish with a note: check, then publish, then the dialog closes and says which version', async () => {
    const p = view()
    fireEvent.click(await screen.findByRole('button', { name: 'Phát hành v3' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Ghi chú (không bắt buộc)'), { target: { value: ' end of month ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phát hành v3' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(p.check).toHaveBeenCalledOnce()
    expect(p.onPublish).toHaveBeenCalledWith('end of month')
    expect(screen.getByText('Đã phát hành v3')).toBeTruthy()
  })

  it("the server's own refusal (422 list) is shown in the dialog", async () => {
    view({ onPublish: vi.fn().mockRejectedValue(new ApiError(422, 'Invalid bundle', ['dashboard.pages.p.cards.c: a kpi card needs a metric'])) })
    fireEvent.click(await screen.findByRole('button', { name: 'Phát hành v3' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Phát hành v3' }))
    expect(await screen.findByText('dashboard.pages.p.cards.c: a kpi card needs a metric')).toBeTruthy()
  })

  it('Restore asks first, names what is lost, then rolls back into the draft', async () => {
    const p = view()
    fireEvent.click(await screen.findByRole('button', { name: 'Khôi phục v1' }))
    expect(screen.getByText(/2 thay đổi chưa phát hành\) sẽ bị thay bằng phiên bản này/)).toBeTruthy()
    expect(p.onRollback).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Khôi phục' }))
    await waitFor(() => expect(p.onRollback).toHaveBeenCalledWith(1))
    expect(await screen.findByText('Đã khôi phục vào bản nháp v1')).toBeTruthy()
  })

  it('Discard draft goes back to the live version', async () => {
    const p = view()
    fireEvent.click(await screen.findByRole('button', { name: 'Bỏ bản nháp' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bỏ bản nháp' }))
    await waitFor(() => expect(p.onRollback).toHaveBeenCalledWith(2))
  })

  it('a conflict says so, offers Reload, and blocks Publish', async () => {
    const p = view({ save: 'conflict' })
    expect((await screen.findByRole('button', { name: 'Phát hành v3' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại bản nháp' }))
    expect(p.onReload).toHaveBeenCalled()
  })

  it('a draft the server would not save lists why', async () => {
    view({ save: 'invalid', saveErrors: ['semantic.metrics: bad'] })
    expect(await screen.findByText('semantic.metrics: bad')).toBeTruthy()
  })
})
