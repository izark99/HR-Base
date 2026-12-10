import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n/I18nProvider'
import { ApiError, type AuditEntry, type UserRow } from '../../server/api'
import { UsersScreen, type UsersScreenProps } from './UsersScreen'

const u = (id: number, username: string, over: Partial<UserRow> = {}): UserRow => ({ id, username, role: 'user', status: 'active', must_change: 0, last_login: Date.UTC(2026, 11, 7, 10), created_at: 1, ...over })
const audit: AuditEntry[] = [{ id: 2, at: Date.UTC(2026, 11, 8), actor: 'boss', action: 'config.publish', detail: 'version 3' }]

function view(over: Partial<UsersScreenProps['api']> = {}) {
  const api = {
    users: vi.fn().mockResolvedValue([u(1, 'boss', { role: 'admin' }), u(2, 'analyst'), u(3, 'newbie', { must_change: 1, last_login: null }), u(4, 'old', { status: 'locked' })]),
    createUser: vi.fn().mockResolvedValue({ ok: true }),
    updateUser: vi.fn().mockResolvedValue({ ok: true }),
    deleteUser: vi.fn().mockResolvedValue({ ok: true }),
    audit: vi.fn().mockResolvedValue(audit),
    ...over,
  } as UsersScreenProps['api']
  render(<I18nProvider><UsersScreen api={api} self="boss" /></I18nProvider>)
  return api
}

describe('UsersScreen', () => {
  it('lists accounts with role and status as words, marks your own, and shows the audit log', async () => {
    view()
    expect(await screen.findByText('analyst')).toBeTruthy()
    expect(screen.getByText('4 tài khoản')).toBeTruthy()
    expect(screen.getByText('Bạn')).toBeTruthy()
    expect(screen.getByText('Phải đổi mật khẩu')).toBeTruthy()
    expect(screen.getByText('Bị khoá')).toBeTruthy()
    expect(screen.getByText('Chưa bao giờ')).toBeTruthy()
    expect(screen.getByText('config.publish')).toBeTruthy()
  })

  it('creates a user with a temporary password and the chosen role, then refreshes the list', async () => {
    const api = view()
    await screen.findByText('analyst')
    fireEvent.click(screen.getByRole('button', { name: 'Tạo người dùng' }))
    const d = screen.getByRole('dialog')
    fireEvent.change(within(d).getByLabelText('Tên đăng nhập'), { target: { value: ' hr.viewer ' } })
    fireEvent.change(within(d).getByLabelText('Mật khẩu tạm thời'), { target: { value: 'temp-pass-123' } })
    fireEvent.click(within(d).getByRole('button', { name: 'Tạo người dùng' }))
    await waitFor(() => expect(api.createUser).toHaveBeenCalledWith('hr.viewer', 'temp-pass-123', 'user'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(vi.mocked(api.users).mock.calls.length).toBe(2)
  })

  it("shows the server's own message when it refuses (duplicate name), and keeps the dialog open", async () => {
    view({ createUser: vi.fn().mockRejectedValue(new ApiError(409, 'Username already exists')) })
    await screen.findByText('analyst')
    fireEvent.click(screen.getByRole('button', { name: 'Tạo người dùng' }))
    const d = screen.getByRole('dialog')
    fireEvent.change(within(d).getByLabelText('Tên đăng nhập'), { target: { value: 'analyst' } })
    fireEvent.change(within(d).getByLabelText('Mật khẩu tạm thời'), { target: { value: 'temp-pass-123' } })
    fireEvent.click(within(d).getByRole('button', { name: 'Tạo người dùng' }))
    expect(await within(d).findByText('Username already exists')).toBeTruthy()
  })

  it('reset password, lock and unlock go through updateUser', async () => {
    const api = view()
    fireEvent.click(await screen.findByRole('button', { name: 'Đặt lại mật khẩu analyst' }))
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Mật khẩu tạm thời'), { target: { value: 'brand-new-pass' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Đặt lại mật khẩu' }))
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith(2, { password: 'brand-new-pass' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Khoá analyst' }))
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith(2, { status: 'locked' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mở khoá old' }))
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith(4, { status: 'active' }))
  })

  it('delete asks first; the last-admin refusal comes from the server and is shown, not re-implemented', async () => {
    const api = view({ deleteUser: vi.fn().mockRejectedValue(new ApiError(400, 'Cannot remove the last active admin')) })
    fireEvent.click(await screen.findByRole('button', { name: 'Xoá boss' }))
    expect(api.deleteUser).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xoá' }))
    expect(await screen.findByText('Cannot remove the last active admin')).toBeTruthy()
    expect(api.deleteUser).toHaveBeenCalledWith(1)
  })

  it('a role change from the table shows the refusal in the page banner', async () => {
    view({ updateUser: vi.fn().mockRejectedValue(new ApiError(400, 'Cannot remove the last active admin or lock yourself')) })
    fireEvent.click(await screen.findByRole('button', { name: 'Hạ xuống người dùng boss' }))
    expect(await screen.findByText('Cannot remove the last active admin or lock yourself')).toBeTruthy()
  })
})
