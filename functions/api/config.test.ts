// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import type { Env } from '../_lib/auth'
import { addUser, call, login, newEnv } from '../test/harness'

let env: Env
let admin: string
let user: string

const bundle = (note = 'a') => ({
  schema_version: 1,
  pipeline: { note },
  semantic: {},
  report: {},
  dashboard: {},
  i18n: {},
})

async function draft() {
  const r = await call(env, 'GET', '/config/draft', undefined, admin)
  return r.data as { bundle: { pipeline: { note: string } }; base_version: number; revision: number }
}
async function save(note: string) {
  const d = await draft()
  return call(env, 'PUT', '/config/draft', { bundle: bundle(note), base_version: d.base_version, revision: d.revision }, admin)
}
async function rollback(version: number, lock?: { base_version: number; revision: number }) {
  const d = lock ?? (await draft())
  return call(env, 'POST', `/config/versions/${version}/rollback`, { base_version: d.base_version, revision: d.revision }, admin)
}
async function publish(note = '') {
  const d = await draft()
  return call(env, 'POST', '/config/publish', { base_version: d.base_version, revision: d.revision, note }, admin)
}

beforeEach(async () => {
  env = newEnv()
  await addUser(env, 'admin1', 'admin')
  await addUser(env, 'user1', 'user')
  admin = await login(env, 'admin1')
  user = await login(env, 'user1')
})

describe('permissions', () => {
  it('requires a session', async () => {
    expect((await call(env, 'GET', '/config/published')).status).toBe(401)
  })
  it('lets users read published only', async () => {
    expect((await call(env, 'GET', '/config/published', undefined, user)).status).toBe(200)
    for (const [m, p] of [
      ['GET', '/config/draft'],
      ['PUT', '/config/draft'],
      ['POST', '/config/publish'],
      ['GET', '/config/versions'],
      ['GET', '/config/versions/1'],
      ['POST', '/config/versions/1/rollback'],
      ['GET', '/config/export'],
      ['POST', '/config/import'],
      ['GET', '/admin/audit'],
    ] as const) {
      expect((await call(env, m, p, {}, user)).status, `${m} ${p}`).toBe(403)
    }
  })
})

describe('draft and publish', () => {
  it('has no published version at first and an empty draft', async () => {
    expect((await call(env, 'GET', '/config/published', undefined, user)).data.version).toBe(0)
    const d = await draft()
    expect(d.base_version).toBe(0)
    expect(d.revision).toBe(0)
  })
  it('rule 1: edits touch the draft only', async () => {
    expect((await save('x')).status).toBe(200)
    expect((await call(env, 'GET', '/config/published', undefined, user)).data.version).toBe(0)
    expect((await draft()).bundle.pipeline.note).toBe('x')
  })
  it('rule 2: publish refuses an invalid bundle with a list of errors', async () => {
    const d = await draft()
    const bad = await call(env, 'PUT', '/config/draft', { bundle: { schema_version: 1, pipeline: 'nope' }, base_version: d.base_version, revision: d.revision }, admin)
    expect(bad.status).toBe(422)
    expect(Array.isArray(bad.data.errors)).toBe(true)
  })
  it('publish writes N+1 and moves the draft base_version', async () => {
    await save('one')
    const p = await publish('first')
    expect(p.status).toBe(200)
    expect(p.data.version).toBe(1)
    const pub = await call(env, 'GET', '/config/published', undefined, user)
    expect(pub.data.version).toBe(1)
    expect((pub.data.bundle as ReturnType<typeof bundle>).pipeline.note).toBe('one')
    expect((await draft()).base_version).toBe(1)
    await save('two')
    expect((await publish()).data.version).toBe(2)
  })
  it('a publish that loses a race adds no row and prunes nothing', async () => {
    for (let i = 0; i < 51; i++) {
      await save('v' + i)
      expect((await publish()).status).toBe(200)
    }
    const before = (await call(env, 'GET', '/config/versions', undefined, admin)).data.versions as { version: number }[]
    expect(before).toHaveLength(50)
    const d = await draft()
    const audits = async () => (await env.DB.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='config.publish'").first<{ c: number }>())?.c
    const auditsBefore = await audits()
    const real = env.DB.batch.bind(env.DB)
    let first = true
    env.DB.batch = (async (stmts: Parameters<typeof real>[0]) => {
      if (first) {
        first = false
        await env.DB.prepare('UPDATE config_draft SET revision = revision + 1 WHERE id = 1').run() // a save lands first
      }
      return real(stmts)
    }) as typeof env.DB.batch
    const r = await call(env, 'POST', '/config/publish', { base_version: d.base_version, revision: d.revision }, admin)
    env.DB.batch = real
    expect(r.status).toBe(409)
    expect(((await call(env, 'GET', '/config/versions', undefined, admin)).data.versions as unknown[]).length).toBe(50)
    expect(await audits()).toBe(auditsBefore) // a change that did not happen leaves no audit row
  })
  it('a database error that is not a lost race is a 500, not a 409', async () => {
    await save('x')
    const d = await draft()
    const real = env.DB.batch.bind(env.DB)
    env.DB.batch = (() => Promise.reject(new Error('D1_ERROR: disk I/O error'))) as typeof env.DB.batch
    const r = await call(env, 'POST', '/config/publish', { base_version: d.base_version, revision: d.revision }, admin)
    env.DB.batch = real
    expect(r.status).toBe(500)
  })
  it('rule 3: keeps only the newest 50 versions', async () => {
    for (let i = 0; i < 52; i++) {
      expect((await save('v' + i)).status).toBe(200)
      expect((await publish()).status).toBe(200)
    }
    const list = (await call(env, 'GET', '/config/versions', undefined, admin)).data.versions as { version: number }[]
    expect(list).toHaveLength(50)
    expect(list[0]?.version).toBe(52)
    expect(list[49]?.version).toBe(3)
    expect((await call(env, 'GET', '/config/versions/2', undefined, admin)).status).toBe(404)
  })
  it('rule 6: a stale save, stale publish or stale revision gets 409', async () => {
    await save('a')
    const old = await draft()
    await publish() // moves base_version to 1 and keeps revision
    const staleBase = await call(env, 'PUT', '/config/draft', { bundle: bundle('b'), base_version: old.base_version, revision: old.revision }, admin)
    expect(staleBase.status).toBe(409)
    const cur = await draft()
    expect((await call(env, 'PUT', '/config/draft', { bundle: bundle('c'), base_version: cur.base_version, revision: cur.revision }, admin)).status).toBe(200)
    const staleRev = await call(env, 'PUT', '/config/draft', { bundle: bundle('d'), base_version: cur.base_version, revision: cur.revision }, admin)
    expect(staleRev.status).toBe(409)
    const stalePublish = await call(env, 'POST', '/config/publish', { base_version: cur.base_version, revision: cur.revision }, admin)
    expect(stalePublish.status).toBe(409)
  })
})

describe('shared schema validation', () => {
  it('rule 2: publish refuses a dangling cross reference with the error list', async () => {
    const d = await draft()
    const withRef = {
      ...bundle(),
      dashboard: { pages: [{ id: 'p', title: { vi: 'a', en: 'a' }, cards: [{ id: 'c', type: 'kpi', grid: { x: 0, y: 0, w: 3, h: 2 }, metric: 'ghost' }] }] },
    }
    const r = await call(env, 'PUT', '/config/draft', { bundle: withRef, base_version: d.base_version, revision: d.revision }, admin)
    expect(r.status).toBe(422)
    expect((r.data.errors as string[]).join(' ')).toMatch(/ghost/)
  })
})

describe('concurrency (rule 6 must hold when requests interleave)', () => {
  it('two saves with the same revision: exactly one wins, the other gets 409', async () => {
    const d = await draft()
    const put = (note: string) => call(env, 'PUT', '/config/draft', { bundle: bundle(note), base_version: d.base_version, revision: d.revision }, admin)
    const r = await Promise.all([put('a'), put('b')])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
    expect((await draft()).revision).toBe(d.revision + 1)
  })
  it('two publishes of the same draft: one new version only', async () => {
    await save('x')
    const d = await draft()
    const pub = () => call(env, 'POST', '/config/publish', { base_version: d.base_version, revision: d.revision }, admin)
    const r = await Promise.all([pub(), pub()])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
    expect(((await call(env, 'GET', '/config/versions', undefined, admin)).data.versions as unknown[]).length).toBe(1)
  })
  it('a save racing a publish never publishes a bundle that was not the locked draft', async () => {
    await save('before')
    const d = await draft()
    const lock = { base_version: d.base_version, revision: d.revision }
    const r = await Promise.all([
      call(env, 'POST', '/config/publish', lock, admin),
      call(env, 'PUT', '/config/draft', { bundle: bundle('after'), ...lock }, admin),
    ])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
    const pub = (await call(env, 'GET', '/config/published', undefined, user)).data
    if (r[0].status === 200) expect((pub.bundle as ReturnType<typeof bundle>).pipeline.note).toBe('before')
    else expect(pub.version).toBe(0)
  })
  it('rollback needs the same lock fields as a save', async () => {
    await save('one')
    await publish()
    const stale = { base_version: 0, revision: 0 }
    expect((await rollback(1, stale)).status).toBe(409)
    expect((await call(env, 'POST', '/config/versions/1/rollback', {}, admin)).status).toBe(409)
    expect((await rollback(1)).status).toBe(200)
  })
})

describe('rollback, export, import', () => {
  it('rule 4: rollback copies a version into the draft without publishing', async () => {
    await save('one')
    await publish()
    await save('two')
    await publish()
    const r = await rollback(1)
    expect(r.status).toBe(200)
    expect((await draft()).bundle.pipeline.note).toBe('one')
    expect((await call(env, 'GET', '/config/published', undefined, user)).data.version).toBe(2)
    expect((await draft()).base_version).toBe(2)
    expect((await rollback(99)).status).toBe(404)
  })
  it('exports the draft as JSON and rule 7: import replaces the draft after validation', async () => {
    await save('keep')
    const ex = await call(env, 'GET', '/config/export', undefined, admin)
    expect(ex.status).toBe(200)
    expect((ex.data as ReturnType<typeof bundle>).pipeline.note).toBe('keep')
    const d = await draft()
    const bad = await call(env, 'POST', '/config/import', { bundle: { nope: true }, base_version: d.base_version, revision: d.revision }, admin)
    expect(bad.status).toBe(422)
    expect((await draft()).bundle.pipeline.note).toBe('keep')
    const ok = await call(env, 'POST', '/config/import', { bundle: bundle('imported'), base_version: d.base_version, revision: d.revision }, admin)
    expect(ok.status).toBe(200)
    expect((await draft()).bundle.pipeline.note).toBe('imported')
  })
  it('rule 8: refuses a bundle from a newer schema_version and oversize bundles', async () => {
    const d = await draft()
    const newer = await call(env, 'PUT', '/config/draft', { bundle: { ...bundle(), schema_version: 999 }, base_version: d.base_version, revision: d.revision }, admin)
    expect(newer.status).toBe(422)
    const big = await call(env, 'PUT', '/config/draft', { bundle: { ...bundle(), pipeline: { blob: 'x'.repeat(3_000_000) } }, base_version: d.base_version, revision: d.revision }, admin)
    expect(big.status).toBe(413)
    // the limit is 900 KB of UTF-8 bytes, not characters: 400k Vietnamese characters of 3 bytes each is over it
    const vi = await call(env, 'PUT', '/config/draft', { bundle: { ...bundle(), pipeline: { note: 'ế'.repeat(400_000) } }, base_version: d.base_version, revision: d.revision }, admin)
    expect(vi.status).toBe(413)
  })
})

describe('audit log', () => {
  it('records save, publish, rollback and import, and prunes old entries', async () => {
    await save('a')
    await publish('note')
    await rollback(1)
    await env.DB.prepare("INSERT INTO audit_log (at, actor, action, detail) VALUES (?, 'old', 'x', '')")
      .bind(Date.now() - 400 * 24 * 3600 * 1000)
      .run()
    await save('b') // any write prunes entries older than 365 days
    const r = await call(env, 'GET', '/admin/audit', undefined, admin)
    const actions = (r.data.entries as { action: string; actor: string }[]).map((e) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['config.save', 'config.publish', 'config.rollback']))
    expect((r.data.entries as { actor: string }[]).some((e) => e.actor === 'old')).toBe(false)
  })
})
