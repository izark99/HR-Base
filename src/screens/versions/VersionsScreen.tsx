import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '../../i18n/context'
import type { DryRunError } from '../../semantic/dryrun'
import { ApiError, type Bundle, type VersionInfo } from '../../server/api'
import { diffBundles, type Change } from '../../server/diff'
import type { Published, SaveState } from '../../server/sync'
import { Badge } from '../../ui/Badge'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Dialog } from '../../ui/Dialog'
import { TextField } from '../../ui/TextField'

export interface VersionsScreenProps {
  /** The config as the screens hold it now (the draft). */
  draft: Bundle
  published: Published | null
  save: SaveState
  saveErrors: string[]
  loadVersions: () => Promise<VersionInfo[]>
  loadVersion: (n: number) => Promise<Bundle>
  /** Dry-runs every formula; an empty list means all of them run. */
  check: () => Promise<DryRunError[]>
  onPublish: (note: string) => Promise<number>
  onRollback: (n: number) => Promise<void>
  onReload: () => Promise<void>
}

type Target = 'published' | number
type Ask = { kind: 'publish' } | { kind: 'restore'; version: number } | { kind: 'discard' } | null
const NO_VERSIONS: VersionInfo[] = []

export function VersionsScreen({ draft, published, save, saveErrors, loadVersions, loadVersion, check, onPublish, onRollback, onReload }: VersionsScreenProps) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState<VersionInfo[] | null>(null)
  const [listError, setListError] = useState('')
  const [target, setTarget] = useState<Target>('published')
  const [targetBundle, setTargetBundle] = useState<Bundle | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [done, setDone] = useState('')
  const version = published?.version ?? 0
  const draftSchema = draft.schema_version
  const list = versions ?? NO_VERSIONS

  // The list follows the published version: publishing or restoring changes it
  useEffect(() => {
    let live = true
    loadVersions().then(
      (v) => live && (setVersions(v), setListError('')),
      (e: unknown) => live && setListError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [loadVersions, version])

  useEffect(() => {
    let live = true
    if (target === 'published') {
      // Before the first publish everything in the draft is new: compare with an empty bundle
      Promise.resolve(published?.bundle ?? { schema_version: draftSchema }).then((b) => live && setTargetBundle(b))
    } else {
      loadVersion(target).then((b) => live && setTargetBundle(b), () => live && setTargetBundle(null))
    }
    return () => {
      live = false
    }
  }, [target, published, draftSchema, loadVersion])

  const changes = useMemo<Change[]>(() => (targetBundle ? diffBundles(targetBundle, draft) : []), [targetBundle, draft])
  const unpublished = useMemo(() => diffBundles(published?.bundle ?? { schema_version: draftSchema }, draft).length, [published, draft, draftSchema])
  const blocked = save === 'conflict' || save === 'invalid' || save === 'failed'
  const when = (ms: number) => new Date(ms).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' })
  const close = () => {
    setAsk(null)
    setProblems([])
    setNote('')
  }

  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    setProblems([])
    try {
      setDone(await work())
      close()
    } catch (e) {
      setProblems(e instanceof ApiError && e.errors.length > 0 ? e.errors : [e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }
  const publish = () =>
    run(async () => {
      // Rule 2: every SQL must run before anything is published
      const bad = await check()
      if (bad.length > 0) {
        setProblems(bad.map((b) => `${b.where}: ${b.message}`))
        throw new ApiError(0, t('ver.refused'), bad.map((b) => `${b.where}: ${b.message}`))
      }
      const v = await onPublish(note.trim())
      setTarget('published')
      return `${t('ver.published')} v${v}`
    })
  const restore = (n: number) =>
    run(async () => {
      await onRollback(n)
      setTarget('published')
      return `${t('ver.restored')} v${n}`
    })

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('ver.title')}</h1>
          <p className="small muted sub">{t('ver.subtitle')}</p>
        </div>
        <div className="row">
          <Button onClick={() => { window.location.href = '/api/config/export' }}>{t('ver.export')}</Button>
          <Button variant="danger" disabled={unpublished === 0 || !published?.bundle} onClick={() => setAsk({ kind: 'discard' })}>{t('ver.discard')}</Button>
          <Button variant="primary" disabled={unpublished === 0 || blocked} onClick={() => setAsk({ kind: 'publish' })}>{published ? `${t('ver.publish')} v${version + 1}` : t('ver.publish')}</Button>
        </div>
      </div>

      {save === 'conflict' ? (
        <Banner tone="err">
          <b>{t('ver.conflict')}</b> {t('ver.conflictHint')}{' '}
          <Button size="sm" onClick={() => void onReload()}>{t('ver.reload')}</Button>
        </Banner>
      ) : null}
      {save === 'invalid' || save === 'failed' ? (
        <Banner tone="warn">
          <b>{t('ver.notSaved')}</b>
          <ul>{saveErrors.map((e) => <li key={e}>{e}</li>)}</ul>
        </Banner>
      ) : null}
      {done ? <Banner tone="ok">{done}</Banner> : null}
      {unpublished > 0 ? (
        <Banner tone="warn">
          <b>{`${unpublished} ${t('ver.unpublished')}`}</b> {published ? `${t('ver.since')} v${version}` : ''} {t('ver.checks')}
        </Banner>
      ) : null}

      <div className="split2">
        <Card title={t('ver.history')} subtitle={t('ver.historyHint')}>
          {listError ? <Banner tone="err">{listError}</Banner> : null}
          <div className="tbl-wrap">
            <table aria-label={t('ver.history')}>
              <thead>
                <tr>
                  <th>{t('ver.col.version')}</th>
                  <th>{t('ver.col.published')}</th>
                  <th>{t('ver.col.note')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {unpublished > 0 ? (
                  <tr className={target === 'published' ? 'sel' : ''}>
                    <td><Badge tone="warn">{t('ver.draft')}</Badge></td>
                    <td>–</td>
                    <td>{`${unpublished} ${t('ver.changes')}`}</td>
                    <td className="r"><Button size="sm" variant="ghost" onClick={() => setTarget('published')}>{t('ver.compare')}</Button></td>
                  </tr>
                ) : null}
                {list.map((v) => (
                  <tr key={v.version} className={target === v.version ? 'sel' : ''}>
                    <td>{`v${v.version}`}{v.version === version ? <> <Badge tone="pass">{t('ver.live')}</Badge></> : null}</td>
                    <td>{when(v.published_at)} · {v.published_by}</td>
                    <td>{v.note}</td>
                    <td className="r">
                      <Button size="sm" variant="ghost" aria-label={`${t('ver.compare')} v${v.version}`} onClick={() => setTarget(v.version)}>{t('ver.compare')}</Button>
                      <Button size="sm" variant="ghost" aria-label={`${t('ver.restore')} v${v.version}`} onClick={() => setAsk({ kind: 'restore', version: v.version })}>{t('ver.restore')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title={`${t('ver.draftVs')} ${target === 'published' ? (published ? `v${version}` : '–') : `v${target}`}`} subtitle={`${changes.length} ${t('ver.changes')}`}>
          {changes.length === 0 ? (
            <p className="small muted">{t('ver.noChanges')}</p>
          ) : (
            <div className="list" role="list">
              {changes.slice(0, 200).map((c) => (
                <div className="it" role="listitem" key={`${c.kind}:${c.path}`}>
                  <div className="grow">
                    <div className="small">
                      <span className={c.kind === 'added' ? 'diff-add' : c.kind === 'removed' ? 'diff-del' : 'diff-mod'}>{t(`ver.kind.${c.kind}`)}</span> <span className="mono">{c.path}</span>
                    </div>
                    <div className="caption muted mono">{c.before !== undefined ? c.before : ''}{c.before !== undefined && c.after !== undefined ? ' → ' : ''}{c.after !== undefined ? c.after : ''}</div>
                  </div>
                </div>
              ))}
              {changes.length > 200 ? <p className="caption muted">{`+ ${changes.length - 200}`}</p> : null}
            </div>
          )}
        </Card>
      </div>

      {ask?.kind === 'publish' ? (
        <Dialog title={`${t('ver.publish')} v${version + 1}`} onClose={close}>
          <div className="stack">
            <p className="small">{`${unpublished} ${t('ver.changes')}. ${t('ver.publishBody')}`}</p>
            <TextField label={t('ver.noteLabel')} value={note} onChange={setNote} autoFocus />
            {problems.length > 0 ? (
              <Banner tone="err">
                <b>{t('ver.refused')}</b>
                <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </Banner>
            ) : null}
            <div className="row">
              <Button variant="primary" disabled={busy} onClick={() => void publish()}>{busy ? t('ver.checking') : `${t('ver.publish')} v${version + 1}`}</Button>
              <Button variant="ghost" onClick={close}>{t('builder.cancel')}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {ask?.kind === 'restore' || ask?.kind === 'discard' ? (
        <Dialog title={ask.kind === 'restore' ? `${t('ver.restore')} v${ask.version}` : t('ver.discard')} onClose={close}>
          <div className="stack">
            <p className="small">{ask.kind === 'restore' ? t('ver.restoreBody').replace('{n}', String(unpublished)) : t('ver.discardBody').replace('{v}', `v${version}`).replace('{n}', String(unpublished))}</p>
            {problems.length > 0 ? <Banner tone="err">{problems.map((p) => <p key={p}>{p}</p>)}</Banner> : null}
            <div className="row">
              <Button variant="danger" disabled={busy} onClick={() => void restore(ask.kind === 'restore' ? ask.version : version)}>{ask.kind === 'restore' ? t('ver.restore') : t('ver.discard')}</Button>
              <Button variant="ghost" onClick={close}>{t('builder.cancel')}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
