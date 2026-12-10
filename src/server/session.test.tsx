import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n/I18nProvider'
import { ApiError, createApi, type Api, type Me } from './api'
import { LOCAL_MODE } from './mode'
import { useSession } from './context'
import { SessionGate } from './session'

const admin: Me = { username: 'boss', role: 'admin', must_change: false }
const fake = (over: Partial<Api>): Api => ({ ...createApi(() => Promise.reject(new Error('x'))), ...over })
const Inside = () => <p>inside as {useSession()?.me.username}</p>
const view = (api: Api | null) => render(<I18nProvider><SessionGate api={api}><Inside /></SessionGate></I18nProvider>)

describe('SessionGate', () => {
  it('unit tests run in local mode; the app shows at once without a server', () => {
    expect(LOCAL_MODE).toBe(true)
    view(null)
    expect(screen.getByText('inside as')).toBeTruthy()
  })

  it('a signed-in user sees the app with their session', async () => {
    view(fake({ me: () => Promise.resolve(admin) }))
    expect(await screen.findByText('inside as boss')).toBeTruthy()
  })

  it('nobody signed in: sign-in form, wrong password shows the server message, then the app', async () => {
    const login = vi.fn().mockRejectedValueOnce(new ApiError(401, 'Invalid credentials')).mockResolvedValueOnce(admin)
    view(fake({ me: () => Promise.resolve(null), login }))
    fireEvent.change(await screen.findByLabelText('Tên đăng nhập'), { target: { value: ' boss ' } })
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))
    expect(await screen.findByText('Invalid credentials')).toBeTruthy()
    expect(login).toHaveBeenCalledWith('boss', 'nope')
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))
    expect(await screen.findByText('inside as boss')).toBeTruthy()
  })

  it('a user who must change the password sees only that form (and the rules: 10+ characters, repeat matches)', async () => {
    const changePassword = vi.fn().mockResolvedValue({ ok: true })
    view(fake({ me: () => Promise.resolve({ ...admin, must_change: true }), changePassword }))
    const save = await screen.findByRole('button', { name: 'Lưu mật khẩu' })
    expect(screen.queryByText(/inside as/)).toBeNull()
    fireEvent.change(screen.getByLabelText('Mật khẩu tạm thời'), { target: { value: 'temp-pass-1' } })
    fireEvent.change(screen.getByLabelText('Đặt mật khẩu mới'), { target: { value: 'short' } })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Đặt mật khẩu mới'), { target: { value: 'long-enough-1' } })
    fireEvent.change(screen.getByLabelText('Nhập lại mật khẩu mới'), { target: { value: 'different-1' } })
    expect(screen.getByText('Hai mật khẩu chưa khớp')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Nhập lại mật khẩu mới'), { target: { value: 'long-enough-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu mật khẩu' }))
    expect(await screen.findByText('inside as boss')).toBeTruthy()
    expect(changePassword).toHaveBeenCalledWith('temp-pass-1', 'long-enough-1')
  })

  it('NO AUTH BYPASS: with a server api that cannot be reached the app does not show, a retry button does', async () => {
    const me = vi.fn().mockRejectedValueOnce(new ApiError(0, 'unreachable')).mockResolvedValueOnce(admin)
    view(fake({ me }))
    expect(await screen.findByText('Không kết nối được máy chủ')).toBeTruthy()
    expect(screen.queryByText(/inside as/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => expect(screen.getByText('inside as boss')).toBeTruthy())
  })
})
