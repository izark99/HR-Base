import { useRef, useState } from 'react'
import { useI18n } from '../../i18n/context'
import type { AddFileResult, LibraryEntry } from '../../library/core'
import { Badge } from '../../ui/Badge'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Dialog } from '../../ui/Dialog'
import { TextField } from '../../ui/TextField'

export interface ReportsScreenProps {
  /** null while the library is being read. */
  entries: LibraryEntry[] | null
  limit: number
  loadError?: string | null
  /** Adds one file; `drop` is the year to drop when the library is full. */
  onAdd: (file: File, drop?: number) => Promise<AddFileResult>
  onRemove: (year: number) => Promise<void>
  onClear: () => Promise<void>
}

type Notice = { id: number; tone: 'ok' | 'warn' | 'err'; text: string }
type Pending = { file: File; rest: File[]; year: number; loaded: number[]; limit: number }
type Removing = { kind: 'year'; year: number } | { kind: 'all' }

export function ReportsScreen({ entries, limit, loadError, onAdd, onRemove, onClear }: ReportsScreenProps) {
  const { t } = useI18n()
  const [notices, setNotices] = useState<Notice[]>([])
  const [replaced, setReplaced] = useState<Set<number>>(new Set())
  const [pending, setPending] = useState<Pending | null>(null)
  const [removing, setRemoving] = useState<Removing | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  const say = (tone: Notice['tone'], text: string) => setNotices((n) => [...n, { id: ++seq.current, tone, text }])
  const span = (e: LibraryEntry) => `${e.months[0] ?? ''}–${e.months.at(-1) ?? ''}`

  /** Adds the files one after another; stops at the first one that needs a decision from the user. */
  const run = async (files: File[], drop?: number) => {
    setBusy(true)
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i] as File
        let result: AddFileResult
        try {
          result = await onAdd(file, i === 0 ? drop : undefined)
        } catch (e) {
          say('err', `${file.name}: ${t('reports.failed')} (${e instanceof Error ? e.message : String(e)})`)
          continue
        }
        if (!result.ok) {
          say('err', `${file.name}: ${t('reports.refused')}. ${t(`data.err.${result.problem.code}`)} (${result.problem.message})`)
          continue
        }
        const o = result.outcome
        if (o.kind === 'full') {
          setPending({ file, rest: files.slice(i + 1), year: o.year, loaded: o.loaded, limit: o.limit })
          return
        }
        if (o.kind === 'unchanged') say('warn', `${file.name} ${t('reports.unchanged')}`)
        else if (o.kind === 'replaced') {
          setReplaced((s) => new Set(s).add(o.entry.year))
          say('ok', `${o.entry.year} ${t('reports.replacedBy')}: ${file.name} (${span(o.entry)})`)
        } else {
          setReplaced((s) => {
            const next = new Set(s)
            next.delete(o.entry.year)
            if (o.dropped !== undefined) next.delete(o.dropped)
            return next
          })
          say('ok', `${file.name} ${t('reports.added')} (${o.entry.year}, ${span(o.entry)})${o.dropped === undefined ? '' : ` · ${t('reports.dropped')} ${o.dropped}`}`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const choose = async (drop: number) => {
    const p = pending
    if (!p) return
    setPending(null)
    await run([p.file, ...p.rest], drop)
  }
  const skip = async () => {
    const p = pending
    if (!p) return
    setPending(null)
    await run(p.rest)
  }
  const closeRemove = () => {
    setRemoving(null)
    setTyped('')
  }
  const confirmRemove = async () => {
    const r = removing
    if (!r) return
    closeRemove()
    setBusy(true)
    try {
      if (r.kind === 'all') await onClear()
      else await onRemove(r.year)
      setReplaced((s) => (r.kind === 'all' ? new Set() : new Set([...s].filter((y) => y !== r.year))))
    } catch (e) {
      say('err', `${t('reports.failed')} (${e instanceof Error ? e.message : String(e)})`)
    } finally {
      setBusy(false)
    }
  }

  const list = entries ? [...entries].sort((a, b) => b.year - a.year) : null
  const word = removing?.kind === 'all' ? t('reports.allWord') : String(removing?.year ?? '')
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('reports.title')}</h1>
          <p className="small muted sub">{`${entries?.length ?? 0} ${t('reports.of')} ${limit} ${t('reports.yearsLoaded')}`}</p>
        </div>
        <div className="row">
          <Button variant="danger" disabled={busy || !entries || entries.length === 0} onClick={() => setRemoving({ kind: 'all' })}>
            {t('reports.removeAll')}
          </Button>
          <span className="filebtn">
            <Button variant="primary" disabled={busy || entries === null}>
              {busy ? t('reports.adding') : t('reports.add')}
            </Button>
            <input
              type="file"
              multiple
              accept=".xlsx"
              aria-label={t('reports.addLabel')}
              disabled={busy || entries === null}
              onChange={(e) => {
                const files = e.target.files ? [...e.target.files] : []
                e.target.value = ''
                if (files.length > 0) void run(files)
              }}
            />
          </span>
        </div>
      </div>

      {loadError ? (
        <Banner tone="err">
          <b>{t('reports.loadError')}</b>: {loadError}
        </Banner>
      ) : null}
      {notices.map((n) => (
        <Banner key={n.id} tone={n.tone}>
          <div className="row">
            <span className="grow">{n.text}</span>
            <Button size="sm" variant="ghost" aria-label={`${t('reports.dismiss')}: ${n.text}`} onClick={() => setNotices((x) => x.filter((y) => y.id !== n.id))}>
              {t('reports.dismiss')}
            </Button>
          </div>
        </Banner>
      ))}

      <Card title={t('reports.title')}>
        {list === null ? (
          <div aria-busy="true" aria-label={t('reports.loading')} className="stack">
            {[0, 1, 2].map((i) => (
              <span className="bone" key={i} style={{ height: 'var(--control-md)' }} />
            ))}
          </div>
        ) : list.length === 0 ? (
          <p className="small muted">{t('reports.empty')}</p>
        ) : (
          <div className="tbl-wrap">
            <table aria-label={t('reports.title')}>
              <thead>
                <tr>
                  <th>{t('reports.col.year')}</th>
                  <th>{t('reports.col.months')}</th>
                  <th className="r">{t('reports.col.employees')}</th>
                  <th>{t('reports.col.file')}</th>
                  <th>{t('reports.col.built')}</th>
                  <th>{t('reports.col.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((e) => (
                  <tr key={e.year}>
                    <td>{e.year}</td>
                    <td>{span(e)}</td>
                    <td className="r">{e.employees.toLocaleString('en-US')}</td>
                    <td className="mono">{e.fileName}</td>
                    <td>{e.configVersion === null ? t('reports.noVersion') : `v${e.configVersion}`}</td>
                    <td>{replaced.has(e.year) ? <Badge tone="accent">{t('reports.status.replaced')}</Badge> : <Badge tone="pass">{t('reports.status.ok')}</Badge>}</td>
                    <td className="r">
                      <Button size="sm" variant="ghost" aria-label={`${t('action.remove')} ${e.year}`} disabled={busy} onClick={() => setRemoving({ kind: 'year', year: e.year })}>
                        {t('action.remove')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="small muted">{t('reports.note')}</p>

      {pending ? (
        <Dialog title={t('reports.fullTitle')} onClose={() => void skip()}>
          <p className="small">
            {t('reports.fullBody')} {pending.year} ({t('reports.fullLimit')}: {pending.limit}) · <span className="mono">{pending.file.name}</span>
          </p>
          <div className="stack">
            {[...pending.loaded].sort((a, b) => a - b).map((y) => (
              <Button key={y} onClick={() => void choose(y)}>
                {`${t('reports.dropYear')} ${y}`}
              </Button>
            ))}
          </div>
          <div className="row">
            <Button variant="ghost" onClick={() => void skip()}>
              {t('reports.skip')}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {removing ? (
        <Dialog title={removing.kind === 'all' ? t('reports.removeAllTitle') : t('reports.removeTitle')} onClose={closeRemove}>
          <p className="small">{t('reports.removeBody')}</p>
          <TextField label={`${t('reports.confirmField')}: ${word}`} value={typed} onChange={setTyped} />
          <div className="row">
            <Button onClick={closeRemove}>{t('action.cancel')}</Button>
            <Button variant="danger" disabled={typed !== word} onClick={() => void confirmRemove()}>
              {t('action.remove')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
