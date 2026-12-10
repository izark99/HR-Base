import { describe, expect, it, vi } from 'vitest'
import { ApiError, ConflictError, createApi } from './api'

type F = (i: string, init?: RequestInit) => Promise<Response>
const reply = (status: number, body: unknown, raw?: string) => () => Promise.resolve(new Response(raw ?? JSON.stringify(body), { status }))

describe('api client', () => {
  it('me: the signed-in user, or null on 401', async () => {
    expect(await createApi(reply(200, { username: 'a', role: 'admin', must_change: false })).me()).toEqual({ username: 'a', role: 'admin', must_change: false })
    expect(await createApi(reply(401, { error: 'Unauthenticated' })).me()).toBeNull()
  })

  it('sends JSON to /api with the lock fields beside the bundle, and never on GET', async () => {
    const f = vi.fn<F>(reply(200, { ok: true, revision: 3 }))
    await createApi(f).saveDraft({ schema_version: 1 }, { base_version: 2, revision: 2 })
    expect(f).toHaveBeenCalledWith('/api/config/draft', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ base_version: 2, revision: 2, bundle: { schema_version: 1 } }), headers: { 'content-type': 'application/json' } }))
    const g = vi.fn<F>(reply(200, { versions: [] }))
    await createApi(g).versions()
    expect(g.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', headers: {} })
    expect(g.mock.calls[0]?.[1]).not.toHaveProperty('body')
  })

  it('409 is a ConflictError, 422 keeps the error list, other statuses are ApiError with the server message', async () => {
    await expect(createApi(reply(409, { error: 'The draft changed. Reload it and try again.' })).publish({ base_version: 0, revision: 0 }, '')).rejects.toBeInstanceOf(ConflictError)
    const e = await createApi(reply(422, { error: 'Invalid bundle', errors: ['a', 'b'] })).saveDraft({ schema_version: 1 }, { base_version: 0, revision: 0 }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ApiError)
    expect((e as ApiError).errors).toEqual(['a', 'b'])
    await expect(createApi(reply(400, { error: 'Cannot remove the last active admin' })).deleteUser(1)).rejects.toMatchObject({ status: 400, message: 'Cannot remove the last active admin' })
  })

  it('a network failure and a non-JSON answer both read as "unreachable" (status 0 or the HTTP status)', async () => {
    await expect(createApi(() => Promise.reject(new Error('offline'))).me()).rejects.toMatchObject({ status: 0, message: 'unreachable' })
    await expect(createApi(reply(200, null, '<!doctype html><title>app</title>')).me()).rejects.toMatchObject({ message: 'unreachable' })
  })
})
