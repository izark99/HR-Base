import { json, type Env } from './auth'
import { MAX_BUNDLE_BYTES, MAX_VERSIONS, validateBundle } from './bundle'
import { registerRoutes } from './routes'

const AUDIT_DAYS = 365

interface DraftRow {
  bundle: string
  base_version: number
  revision: number
  updated_by: string | null
  updated_at: number
}
interface VersionRow {
  version: number
  bundle: string
  note: string
  published_by: string
  published_at: number
  schema_version: number
}

/** Audit rows written in the same batch as the change they record, and only if that change (the previous statement) took effect. */
function auditStatements(env: Env, actor: string, action: string, detail = '') {
  const now = Date.now()
  return [
    env.DB.prepare('INSERT INTO audit_log (at, actor, action, detail) SELECT ?,?,?,? WHERE changes() = 1').bind(now, actor, action, detail),
    env.DB.prepare('DELETE FROM audit_log WHERE at < ?').bind(now - AUDIT_DAYS * 24 * 3600 * 1000),
  ]
}

const getDraft = (env: Env) => env.DB.prepare('SELECT * FROM config_draft WHERE id = 1').first<DraftRow>()
const latestVersion = async (env: Env) =>
  (await env.DB.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM config_versions').first<{ v: number }>())?.v ?? 0

const asInt = (v: unknown) => (Number.isInteger(v) ? (v as number) : null)

/** Returns an error response when the caller's base_version/revision do not match the draft. */
function lockError(d: DraftRow, body: Record<string, unknown>) {
  if (asInt(body.base_version) !== d.base_version || asInt(body.revision) !== d.revision)
    return json({ error: 'The draft changed. Reload it and try again.', base_version: d.base_version, revision: d.revision }, 409)
  return null
}

const staleDraft = () => json({ error: 'The draft changed. Reload it and try again.' }, 409)

function checkBundle(input: unknown) {
  if (new TextEncoder().encode(JSON.stringify(input ?? null)).length > MAX_BUNDLE_BYTES) return json({ error: 'Bundle too large' }, 413)
  const v = validateBundle(input)
  if ('errors' in v) return json({ error: 'Invalid bundle', errors: v.errors }, 422)
  return v.bundle
}

registerRoutes(async ({ path, method, body, me, env }) => {
  const isConfig = path.startsWith('/config/') || path === '/admin/audit'
  if (!isConfig) return null

  if (path === '/config/published' && method === 'GET') {
    const v = await env.DB.prepare('SELECT * FROM config_versions ORDER BY version DESC LIMIT 1').first<VersionRow>()
    if (!v) return json({ version: 0, bundle: null })
    return json({ version: v.version, bundle: JSON.parse(v.bundle), published_by: v.published_by, published_at: v.published_at })
  }

  if (me.role !== 'admin') return json({ error: 'Forbidden' }, 403)

  if (path === '/admin/audit' && method === 'GET') {
    const r = await env.DB.prepare('SELECT id, at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT 500').all()
    return json({ entries: r.results })
  }

  const draft = await getDraft(env)
  if (!draft) return json({ error: 'Server error' }, 500)

  if (path === '/config/draft' && method === 'GET') {
    return json({ bundle: JSON.parse(draft.bundle), base_version: draft.base_version, revision: draft.revision, updated_by: draft.updated_by, updated_at: draft.updated_at })
  }

  if ((path === '/config/draft' && method === 'PUT') || (path === '/config/import' && method === 'POST')) {
    const conflict = lockError(draft, body)
    if (conflict) return conflict
    const b = checkBundle(body.bundle)
    if (b instanceof Response) return b
    // The lock is part of the UPDATE itself, so two requests that both passed lockError cannot both win.
    const [saved] = await env.DB.batch([
      env.DB.prepare('UPDATE config_draft SET bundle=?, revision=revision+1, updated_by=?, updated_at=? WHERE id=1 AND base_version=? AND revision=?').bind(
        JSON.stringify(b),
        me.username,
        Date.now(),
        draft.base_version,
        draft.revision,
      ),
      ...auditStatements(env, me.username, path === '/config/import' ? 'config.import' : 'config.save', `revision ${draft.revision + 1}`),
    ])
    if (saved?.meta.changes !== 1) return staleDraft()
    return json({ ok: true, revision: draft.revision + 1 })
  }

  if (path === '/config/export' && method === 'GET') {
    return new Response(draft.bundle, {
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="hr-base-config.json"' },
    })
  }

  if (path === '/config/publish' && method === 'POST') {
    const conflict = lockError(draft, body)
    if (conflict) return conflict
    const b = checkBundle(JSON.parse(draft.bundle))
    if (b instanceof Response) return b
    const next = (await latestVersion(env)) + 1
    const note = typeof body.note === 'string' ? body.note.slice(0, 500) : ''
    const now = Date.now()
    let results
    try {
      // Everything is guarded by the locked base_version and revision: a save that lands first makes the insert add
      // no row, so only the exact draft that was validated can be published. The bundle is copied inside the database.
      results = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO config_versions (version, bundle, note, published_by, published_at, schema_version)
           SELECT ?, bundle, ?, ?, ?, ? FROM config_draft WHERE id=1 AND base_version=? AND revision=?`,
        ).bind(next, note, me.username, now, b.schema_version, draft.base_version, draft.revision),
        // Prune only when this publish's own row exists: a lost race adds no row and must not delete anything
        env.DB.prepare('DELETE FROM config_versions WHERE version <= ? AND EXISTS (SELECT 1 FROM config_versions WHERE version = ?)').bind(next - MAX_VERSIONS, next),
        env.DB.prepare('UPDATE config_draft SET base_version=?, revision=revision+1 WHERE id=1 AND base_version=? AND revision=?').bind(
          next,
          draft.base_version,
          draft.revision,
        ),
        ...auditStatements(env, me.username, 'config.publish', `version ${next}${note ? ': ' + note : ''}`),
      ])
    } catch (e) {
      // A duplicate version number means another publish took it first. Any other database error is a server fault.
      if (/UNIQUE|PRIMARY KEY/i.test(e instanceof Error ? e.message : String(e))) return json({ error: 'Another publish happened. Reload and try again.' }, 409)
      return json({ error: 'Publish failed. Try again; if it keeps failing, contact the admin.' }, 500)
    }
    if (results[0]?.meta.changes !== 1 || results[2]?.meta.changes !== 1) return staleDraft()
    return json({ ok: true, version: next })
  }

  if (path === '/config/versions' && method === 'GET') {
    const r = await env.DB.prepare('SELECT version, note, published_by, published_at, schema_version FROM config_versions ORDER BY version DESC').all()
    return json({ versions: r.results })
  }

  const m = /^\/config\/versions\/(\d+)(\/rollback)?$/.exec(path)
  if (m) {
    const version = Number(m[1])
    if (m[2] && method === 'POST') {
      const conflict = lockError(draft, body)
      if (conflict) return conflict
    }
    const v = await env.DB.prepare('SELECT * FROM config_versions WHERE version = ?').bind(version).first<VersionRow>()
    if (!v) return json({ error: 'Not found' }, 404)
    if (!m[2] && method === 'GET') return json({ ...v, bundle: JSON.parse(v.bundle) })
    if (m[2] && method === 'POST') {
      const base = await latestVersion(env)
      const [done] = await env.DB.batch([
        env.DB.prepare('UPDATE config_draft SET bundle=?, base_version=?, revision=revision+1, updated_by=?, updated_at=? WHERE id=1 AND base_version=? AND revision=?').bind(
          v.bundle,
          base,
          me.username,
          Date.now(),
          draft.base_version,
          draft.revision,
        ),
        ...auditStatements(env, me.username, 'config.rollback', `to version ${version}`),
      ])
      if (done?.meta.changes !== 1) return staleDraft()
      return json({ ok: true, base_version: base, revision: draft.revision + 1 })
    }
  }
  return json({ error: 'Not found' }, 404)
})
