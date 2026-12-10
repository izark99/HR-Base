import { act, renderHook, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, ConflictError, createApi, type Api, type Bundle, type Me } from './api'
import type { ConfigParts } from './bundle'
import { toBundle } from './bundle'
import type { Session } from './context'
import { AUTOSAVE_MS, useServerConfig } from './sync'

const L = (s: string) => ({ vi: s, en: s })
const defaults: ConfigParts = { pipeline: { sources: [] }, semantic: { metrics: [] }, report: { sheets: [] }, dashboard: { pages: [{ id: 'd', title: L('D') }] }, i18n: {} }
const stored: Bundle = { schema_version: 1, dashboard: { pages: [{ id: 'server', title: L('S') }] }, pipeline: {}, semantic: {}, report: {}, i18n: {} }
const me = (role: Me['role']): Session['me'] => ({ username: 'u', role, must_change: false })

function fakeApi(over: Partial<Api> = {}): Api {
  const base = {
    published: vi.fn().mockResolvedValue({ version: 1, bundle: stored }),
    draft: vi.fn().mockResolvedValue({ bundle: stored, base_version: 1, revision: 4, updated_by: 'x', updated_at: 1 }),
    saveDraft: vi.fn().mockImplementation((_b: Bundle, lock: { revision: number }) => Promise.resolve({ ok: true, revision: lock.revision + 1 })),
    publish: vi.fn().mockResolvedValue({ ok: true, version: 2 }),
    rollback: vi.fn().mockResolvedValue({ ok: true, base_version: 2, revision: 9 }),
    versions: vi.fn().mockResolvedValue([]),
  }
  return { ...createApi(() => Promise.reject(new Error('x'))), ...base, ...over } as Api
}
const session = (api: Api, role: Me['role'] = 'admin'): Session => ({ me: me(role), api, signOut: () => Promise.resolve() })

function setup(s: Session | null) {
  return renderHook(() => {
    const [parts, setParts] = useState<ConfigParts>(defaults)
    const sync = useServerConfig(s, parts, setParts, defaults)
    return { parts, setParts, sync }
  })
}
const edit = (r: ReturnType<typeof setup>, title: string) => act(() => r.result.current.setParts((p) => ({ ...p, dashboard: { pages: [{ id: 'server', title: L(title) }] } })))

afterEach(() => vi.useRealTimers())

describe('useServerConfig', () => {
  it('local mode: ready at once, nothing is fetched or saved', () => {
    const r = setup(null)
    expect(r.result.current.sync.load).toBe('ready')
    expect(r.result.current.parts).toEqual(defaults)
  })

  it('admin: loads the draft, the load itself is not an edit, then autosaves after a pause with the lock and moves it on', async () => {
    vi.useFakeTimers()
    const api = fakeApi()
    const r = setup(session(api))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(r.result.current.sync.load).toBe('ready')
    expect(r.result.current.parts.dashboard.pages?.[0]?.id).toBe('server')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2))
    expect(api.saveDraft).not.toHaveBeenCalled()
    edit(r, 'one')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 10))
    expect(api.saveDraft).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(20))
    expect(api.saveDraft).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.saveDraft).mock.calls[0]?.[1]).toEqual({ base_version: 1, revision: 4 })
    expect(r.result.current.sync.save).toBe('saved')
    edit(r, 'two')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10))
    expect(vi.mocked(api.saveDraft).mock.calls[1]?.[1]).toEqual({ base_version: 1, revision: 5 })
  })

  it('a conflict stops autosave and says so; reload takes the server draft and edits resume', async () => {
    vi.useFakeTimers()
    const saveDraft = vi.fn().mockRejectedValueOnce(new ConflictError(409, 'The draft changed'))
    const api = fakeApi({ saveDraft })
    const r = setup(session(api))
    await act(() => vi.advanceTimersByTimeAsync(0))
    edit(r, 'mine')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10))
    expect(r.result.current.sync.save).toBe('conflict')
    edit(r, 'mine again')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3))
    expect(saveDraft).toHaveBeenCalledTimes(1)
    await act(() => r.result.current.sync.reload())
    expect(r.result.current.sync.save).toBe('idle')
    expect(r.result.current.parts.dashboard.pages?.[0]?.title).toEqual(L('S'))
  })

  it('a 422 keeps the server errors for the banner and the next edit tries again', async () => {
    vi.useFakeTimers()
    const saveDraft = vi.fn().mockRejectedValueOnce(new ApiError(422, 'Invalid bundle', ['semantic.metrics: bad'])).mockResolvedValue({ ok: true, revision: 5 })
    const r = setup(session(fakeApi({ saveDraft })))
    await act(() => vi.advanceTimersByTimeAsync(0))
    edit(r, 'bad')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10))
    expect(r.result.current.sync.save).toBe('invalid')
    expect(r.result.current.sync.saveErrors).toEqual(['semantic.metrics: bad'])
    edit(r, 'fixed')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 10))
    expect(r.result.current.sync.save).toBe('saved')
    expect(r.result.current.sync.saveErrors).toEqual([])
  })

  it('a plain user gets the published config and never saves', async () => {
    vi.useFakeTimers()
    const api = fakeApi()
    const r = setup(session(api, 'user'))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(api.draft).not.toHaveBeenCalled()
    expect(r.result.current.parts.dashboard.pages?.[0]?.id).toBe('server')
    edit(r, 'sneaky')
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3))
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('publish saves the pending edit first, publishes with the lock, and the badge clears', async () => {
    const published = vi.fn().mockResolvedValueOnce({ version: 1, bundle: stored })
    const api = fakeApi({ published })
    const r = setup(session(api))
    await waitFor(() => expect(r.result.current.sync.load).toBe('ready'))
    expect(r.result.current.sync.draftDiffers).toBe(false)
    edit(r, 'new title')
    await waitFor(() => expect(r.result.current.sync.draftDiffers).toBe(true))
    published.mockResolvedValueOnce({ version: 2, bundle: toBundle(r.result.current.parts) })
    let v = 0
    await act(async () => {
      v = await r.result.current.sync.publish('note')
    })
    expect(v).toBe(2)
    expect(api.saveDraft).toHaveBeenCalled()
    expect(vi.mocked(api.publish).mock.calls[0]).toEqual([{ base_version: 1, revision: 5 }, 'note'])
    expect(r.result.current.sync.published?.version).toBe(2)
    expect(r.result.current.sync.draftDiffers).toBe(false)
  })

  it('rollback copies the version into the draft and shows it', async () => {
    const draft = vi.fn().mockResolvedValueOnce({ bundle: stored, base_version: 1, revision: 4, updated_by: null, updated_at: 0 })
    const api = fakeApi({ draft })
    const r = setup(session(api))
    await waitFor(() => expect(r.result.current.sync.load).toBe('ready'))
    draft.mockResolvedValueOnce({ bundle: { ...stored, dashboard: { pages: [{ id: 'old', title: L('Old') }] } }, base_version: 2, revision: 9, updated_by: null, updated_at: 0 })
    await act(() => r.result.current.sync.rollback(1))
    expect(api.rollback).toHaveBeenCalledWith(1, { base_version: 1, revision: 4 })
    expect(r.result.current.parts.dashboard.pages?.[0]?.id).toBe('old')
  })

  it('the first load failing says so', async () => {
    const r = setup(session(fakeApi({ published: vi.fn().mockRejectedValue(new ApiError(0, 'unreachable')) })))
    await waitFor(() => expect(r.result.current.sync.load).toBe('failed'))
  })
})
