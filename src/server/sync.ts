import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, ConflictError, type Bundle, type VersionInfo } from './api'
import { fromBundle, sameBundle, toBundle, type ConfigParts } from './bundle'
import type { Session } from './context'

export type LoadState = 'loading' | 'ready' | 'failed'
export type SaveState = 'idle' | 'saving' | 'saved' | 'conflict' | 'invalid' | 'failed'
export interface Published { version: number; bundle: Bundle | null }
export interface ConfigSync {
  load: LoadState
  save: SaveState
  /** Why the draft was not saved (422 list, or the server message). */
  saveErrors: string[]
  published: Published | null
  /** The edited config differs from the published one. */
  draftDiffers: boolean
  /** Take the server's draft and drop local edits (after a conflict). */
  reload: () => Promise<void>
  /** Saves what is on screen, then publishes it. Throws the server's refusal. */
  publish: (note: string) => Promise<number>
  /** Copies a version into the draft and shows it. */
  rollback: (version: number) => Promise<void>
  versions: () => Promise<VersionInfo[]>
}

export const AUTOSAVE_MS = 800
type Lock = { base_version: number; revision: number }

/**
 * Keeps the screens' config in step with the server. Admins work on the draft (autosaved, optimistic lock: a stale save
 * is a conflict, never an overwrite); other users get the published config and cannot change it. Without a session
 * (local mode) it does nothing.
 */
export function useServerConfig(session: Session | null, parts: ConfigParts, apply: (p: ConfigParts) => void, defaults: ConfigParts): ConfigSync {
  const [load, setLoad] = useState<LoadState>(session ? 'loading' : 'ready')
  const [save, setSave] = useState<SaveState>('idle')
  const [saveErrors, setSaveErrors] = useState<string[]>([])
  const [published, setPublished] = useState<Published | null>(null)
  const lock = useRef<Lock>({ base_version: 0, revision: 0 })
  const saved = useRef<Bundle | null>(null)
  const latest = useRef(parts)
  useEffect(() => {
    latest.current = parts
  })
  const admin = session?.me.role === 'admin'
  const api = session?.api

  const adopt = useCallback(
    (bundle: Bundle | null) => {
      const next = fromBundle(bundle, defaults)
      // What the server holds is the baseline: whatever the screens now show is not an edit
      saved.current = toBundle(next)
      apply(next)
    },
    [apply, defaults],
  )
  const fetchDraft = useCallback(async () => {
    if (!api) return
    const d = await api.draft()
    lock.current = { base_version: d.base_version, revision: d.revision }
    adopt(d.bundle)
    setSave('idle')
    setSaveErrors([])
  }, [api, adopt])

  useEffect(() => {
    if (!api) return
    let live = true
    const run = async () => {
      const pub = await api.published()
      if (!live) return
      setPublished({ version: pub.version, bundle: pub.bundle })
      if (admin) await fetchDraft()
      else adopt(pub.bundle)
      if (live) setLoad('ready')
    }
    run().catch(() => live && setLoad('failed'))
    return () => {
      live = false
    }
    // Loads once per session; adopt/fetchDraft only change with defaults, which are constants
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, admin])

  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!api || !admin) return true
    const bundle = toBundle(latest.current)
    if (saved.current && sameBundle(bundle, saved.current)) return true
    setSave('saving')
    try {
      const r = await api.saveDraft(bundle, lock.current)
      lock.current = { ...lock.current, revision: r.revision }
      saved.current = bundle
      setSave('saved')
      setSaveErrors([])
      return true
    } catch (e) {
      if (e instanceof ConflictError) setSave('conflict')
      else if (e instanceof ApiError && e.status === 422) {
        setSave('invalid')
        setSaveErrors(e.errors.length > 0 ? e.errors : [e.message])
      } else {
        setSave('failed')
        setSaveErrors([e instanceof Error ? e.message : String(e)])
      }
      return false
    }
  }, [api, admin])

  // Autosave: a pause in editing saves the draft. A conflict stops it until the admin reloads.
  const blocked = save === 'conflict'
  useEffect(() => {
    if (!api || !admin || load !== 'ready' || blocked) return
    if (saved.current && sameBundle(toBundle(parts), saved.current)) return
    const timer = setTimeout(() => void saveNow(), AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [api, admin, load, blocked, parts, saveNow])

  const publish = useCallback(
    async (note: string) => {
      if (!api) throw new Error('no server')
      if (!(await saveNow())) throw new ApiError(409, 'The draft could not be saved')
      const r = await api.publish(lock.current, note)
      lock.current = { base_version: r.version, revision: lock.current.revision + 1 }
      const pub = await api.published()
      setPublished({ version: pub.version, bundle: pub.bundle })
      return r.version
    },
    [api, saveNow],
  )
  const rollback = useCallback(
    async (version: number) => {
      if (!api) return
      if (!(await saveNow())) throw new ApiError(409, 'The draft could not be saved')
      await api.rollback(version, lock.current)
      await fetchDraft()
    },
    [api, saveNow, fetchDraft],
  )
  const versions = useCallback(() => (api ? api.versions() : Promise.resolve([])), [api])

  const draftDiffers = useMemo(() => !published?.bundle || !sameBundle(toBundle(parts), toBundle(fromBundle(published.bundle, defaults))), [parts, published, defaults])
  return { load, save, saveErrors, published, draftDiffers, reload: fetchDraft, publish, rollback, versions }
}
