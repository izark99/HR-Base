import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { I18nProvider } from './i18n/I18nProvider'
import { ApiError, createApi, type Api, type Bundle, type Me } from './server/api'
import { SessionContext, type Session } from './server/context'
import type { DataClient } from './workers/data-client'
import type { ReportClient } from './workers/report-client'

const empty: Bundle = { schema_version: 1, pipeline: {}, semantic: {}, report: {}, dashboard: {}, i18n: {} }
const fakeApi = (over: Partial<Api> = {}): Api => ({
  ...createApi(() => Promise.reject(new Error('x'))),
  published: vi.fn().mockResolvedValue({ version: 3, bundle: null }),
  draft: vi.fn().mockResolvedValue({ bundle: empty, base_version: 3, revision: 0, updated_by: null, updated_at: 0 }),
  saveDraft: vi.fn().mockResolvedValue({ ok: true, revision: 1 }),
  versions: vi.fn().mockResolvedValue([]),
  users: vi.fn().mockResolvedValue([]),
  audit: vi.fn().mockResolvedValue([]),
  ...over,
})
const data = { terminate: vi.fn(), dashboardRun: vi.fn().mockResolvedValue({ months: [], results: [], values: {} }), libraryList: vi.fn().mockResolvedValue([]) } as unknown as DataClient
const writer: ReportClient = { write: vi.fn(), terminate: vi.fn() }
const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')) })
function view(role: Me['role'], api: Api) {
  const session: Session = { me: { username: 'harold', role, must_change: false }, api, signOut: vi.fn().mockResolvedValue(undefined) }
  render(<I18nProvider><SessionContext.Provider value={session}><App makeClient={() => data} makeReportClient={() => writer} /></SessionContext.Provider></I18nProvider>)
  return session
}

describe('App with a server session', () => {
  it('shows a loading note, then the app on the draft (an untouched server draft means the app defaults)', async () => {
    const api = fakeApi()
    await go('#metrics')
    view('admin', api)
    expect(screen.getByText('Đang tải cấu hình…')).toBeTruthy()
    expect(await screen.findByRole('link', { name: /Phiên bản/ })).toBeTruthy()
    expect(api.draft).toHaveBeenCalledOnce()
    expect(screen.getByRole('link', { name: 'Người dùng' })).toBeTruthy()
    expect(screen.getByText('harold')).toBeTruthy()
  })

  it('a plain user has no configure screens: only dashboard, reports and the tool; admin URLs fall back to the dashboard', async () => {
    const api = fakeApi()
    await go('#versions')
    view('user', api)
    await screen.findByRole('link', { name: 'Báo cáo năm' })
    expect(screen.queryByRole('link', { name: /Phiên bản/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Chỉ số' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Người dùng' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Cập nhật hàng tháng' })).toBeTruthy()
    expect(api.draft).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { level: 1, name: 'Bảng điều khiển' })).toBeTruthy()
  })

  it('config that cannot be loaded blocks the app with a retry instead of showing defaults as if they were the rules', async () => {
    view('admin', fakeApi({ published: vi.fn().mockRejectedValue(new ApiError(0, 'unreachable')) }))
    expect(await screen.findByText('Không tải được cấu hình')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Báo cáo năm' })).toBeNull()
  })

  it('sign out goes to the session', async () => {
    await go('#dashboard')
    const s = view('admin', fakeApi())
    fireEvent.click(await screen.findByRole('button', { name: 'Đăng xuất' }))
    await waitFor(() => expect(s.signOut).toHaveBeenCalled())
  })

  it('the Versions screen opens for an admin', async () => {
    const api = fakeApi()
    await go('#versions')
    view('admin', api)
    expect(await screen.findByRole('heading', { level: 1, name: 'Phiên bản cấu hình' })).toBeTruthy()
  })
})
