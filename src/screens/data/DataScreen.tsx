import { useRef, useState, type DragEvent } from 'react'
import type { PipelineConfig } from '../../config/types'
import { useI18n } from '../../i18n/context'
import { parseCsv } from '../../pipeline/csv'
import type { Inspected, ReportProblem } from '../../report/monthly-core'
import type { MonthlyOutcome, Stage } from '../../report/monthly-run'
import type { FileProgress } from '../../report/ytd'
import { Badge } from '../../ui/Badge'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import type { Lookups } from '../pipeline/PipelineScreen'

export const MAX_FILES = 50
export const MAX_BYTES = 30 * 1024 * 1024

export interface DataScreenProps {
  pipeline: PipelineConfig
  lookups: Lookups
  onLookups: (v: Lookups) => void
  /** Checks a file chosen as last month's report. */
  onInspect: (file: File) => Promise<Inspected>
  onRun: (input: { previous: File | null; files: File[] }, progress: { onFile: (e: FileProgress) => void; onStage: (s: Stage) => void }) => Promise<MonthlyOutcome>
  /** Saves bytes as a file. Defaults to a browser download. */
  download?: (name: string, bytes: Uint8Array) => void
}

const browserDownload = (name: string, bytes: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

type Previous = { file: File; info: Inspected } | null
type Fileish = { state: 'queued' | 'reading' | 'done' | 'failed'; rows?: number }

export function DataScreen({ pipeline, lookups, onLookups, onInspect, onRun, download = browserDownload }: DataScreenProps) {
  const { t, label } = useI18n()
  const [previous, setPrevious] = useState<Previous>(null)
  const [files, setFiles] = useState<File[]>([])
  const [skipped, setSkipped] = useState<'many' | 'big' | null>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [progress, setProgress] = useState<Record<string, Fileish>>({})
  const [stage, setStage] = useState<Stage | null>(null)
  const [outcome, setOutcome] = useState<MonthlyOutcome | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const rawInput = useRef<HTMLInputElement>(null)
  const inspectSeq = useRef(0)

  const sourceLabel = (id: string) => {
    const s = pipeline.sources?.find((x) => x.id === id)
    return s ? label(s.label) : id
  }
  const reset = () => {
    setOutcome(null)
    setFailed(null)
    setProgress({})
    setStage(null)
  }
  const pickPrevious = async (f: File | undefined) => {
    if (!f) return
    reset()
    setPrevious(null)
    setInspecting(true)
    // Only the latest pick counts, and a check that throws is shown like any other problem with the file
    const mine = ++inspectSeq.current
    let info: Inspected
    try {
      info = await onInspect(f)
    } catch (e) {
      info = { ok: false, code: 'UNREADABLE', message: e instanceof Error ? e.message : String(e), params: {} }
    }
    if (mine !== inspectSeq.current) return
    setPrevious({ file: f, info })
    setInspecting(false)
  }
  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return
    reset()
    const incoming = [...list]
    const fit = incoming.filter((f) => f.size <= MAX_BYTES)
    const merged = [...files.filter((f) => !fit.some((n) => n.name === f.name)), ...fit]
    // Over the cap the whole batch is refused: a silently shortened list would give a report with months missing
    if (merged.length > MAX_FILES) {
      setSkipped('many')
      return
    }
    setFiles(merged)
    setSkipped(fit.length < incoming.length ? 'big' : null)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    addFiles(e.dataTransfer.files)
  }
  const startOver = () => {
    setPrevious(null)
    setFiles([])
    setSkipped(null)
    reset()
  }
  const previousOk = previous === null || previous.info.ok
  // Run waits for the previous report to be checked, or it would run without it
  const canRun = !busy && !inspecting && files.length > 0 && previousOk

  const run = async () => {
    reset()
    setBusy(true)
    setProgress(Object.fromEntries(files.map((f) => [f.name, { state: 'queued' } as Fileish])))
    try {
      const out = await onRun(
        { previous: previous?.file ?? null, files },
        {
          onFile: (e) => setProgress((p) => ({ ...p, [e.fileName]: { state: e.state, ...(e.rows === undefined ? {} : { rows: e.rows }) } })),
          onStage: setStage,
        },
      )
      setOutcome(out)
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setStage(null)
    }
  }
  const importCsv = async (id: string, f: File | undefined) => {
    if (f) onLookups({ ...lookups, [id]: parseCsv(await f.text()) })
  }

  const problemText = (p: ReportProblem) => `${t(`data.err.${p.code}`)} (${p.message})`
  const refusedText = outcome?.refused ? `${t('data.err.YEAR_MISMATCH')} (${outcome.refused.year}: ${outcome.refused.periods.join(', ')})` : null
  const replaced = outcome?.notices.filter((n) => n.kind === 'month_replaced') ?? []
  const rejectedBy = new Map((outcome?.rejected ?? []).map((r) => [r.fileName, r.count]))
  const states = Object.entries(progress)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('data.title')}</h1>
          <p className="small muted sub">{t('data.subtitle')}</p>
        </div>
        <div className="row">
          <Button variant="danger" disabled={busy || (!previous && files.length === 0 && !outcome)} onClick={startOver}>
            {t('data.startOver')}
          </Button>
          <Button variant="primary" disabled={!canRun} onClick={() => void run()}>
            {busy ? t('data.running') : t('data.run')}
          </Button>
        </div>
      </div>

      {outcome && outcome.reports.length > 0
        ? outcome.reports.map((r) => (
            <Banner key={r.fileName} tone="ok">
              <b>{r.fileName}</b> {t('data.covers')} {r.months[0]}–{r.months.at(-1)}
            </Banner>
          ))
        : null}
      {failed ? (
        <Banner tone="err">
          <b>{t('data.err.title')}</b>: {failed}
        </Banner>
      ) : null}
      {outcome?.previousProblem ? (
        <Banner tone="err">
          <b>{t('data.err.title')}</b>: {problemText(outcome.previousProblem)}
        </Banner>
      ) : null}
      {refusedText ? (
        <Banner tone="err">
          <b>{t('data.err.title')}</b>: {refusedText}
        </Banner>
      ) : null}
      {outcome && outcome.fileErrors.length > 0 ? (
        <Banner tone="err">
          <b>{t('data.err.files')}</b>
          <ul>
            {outcome.fileErrors.map((f) => (
              <li key={f.fileName}>
                <span className="mono">{f.fileName}</span>: {f.errors.join('; ')}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {replaced.length > 0 ? (
        <Banner tone="warn">
          <b>{t('data.notice.title')}</b>
          <ul>
            {replaced.map((n) =>
              n.kind === 'month_replaced' ? (
                <li key={`${n.sheet}${n.period}`}>
                  {t(`data.notice.${n.sheet}`)} {n.period} {t('data.notice.replaced')} ({n.rowsBefore} → {n.rowsAfter})
                  {n.sheet === 'pay' ? ` · ${t('data.notice.had')} ${n.sourcesBefore.join(', ')} · ${t('data.notice.has')} ${n.sourcesAfter.join(', ')}` : ''}
                </li>
              ) : null,
            )}
          </ul>
        </Banner>
      ) : null}

      <div className="grid12">
        <div className="span-4">
          <Card title={t('data.step1')} subtitle={t('data.step1Hint')}>
            <div className="stack">
              {previous ? (
                <div className="list">
                  <div className="it on">
                    <span className="grow small"><b>{previous.file.name}</b></span>
                    {previous.info.ok ? <span className="caption muted">{previous.info.months[0]}–{previous.info.months.at(-1)}</span> : null}
                  </div>
                </div>
              ) : null}
              {previous && !previous.info.ok ? <Banner tone="err">{problemText(previous.info)}</Banner> : null}
              <span className="filebtn">
                <Button size="sm">{previous ? t('data.replaceReport') : t('data.pickReport')}</Button>
                <input type="file" accept=".xlsx" aria-label={t('data.pickReport')} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pickPrevious(f) }} />
              </span>
            </div>
          </Card>
        </div>
        <div className="span-8">
          <Card title={t('data.step2')} subtitle={`${t('data.step2Hint')} · ${files.length} ${t('data.files')}`}>
            <div className="stack">
              <div
                className={`drop${over ? ' over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOver(true) }}
                onDragLeave={() => setOver(false)}
                onDrop={onDrop}
              >
                <strong className="small">{t('data.drop')}</strong>
                <span className="caption muted">{t('data.dropHint')}</span>
                <input
                  ref={rawInput}
                  type="file"
                  multiple
                  accept=".xlsx,.xlsm,.csv"
                  aria-label={t('data.dropLabel')}
                  disabled={busy}
                  onChange={(e) => { const l = e.target.files ? [...e.target.files] : null; e.target.value = ''; addFiles(l) }}
                />
              </div>
              {skipped ? <Banner tone="warn">{skipped === 'many' ? t('data.tooMany') : t('data.tooBig')}</Banner> : null}
              {files.length > 0 ? (
                <div className="list" aria-label={t('data.step2')}>
                  {files.map((f) => (
                    <div className="it" key={f.name}>
                      <span className="grow small mono">{f.name}</span>
                      <Button size="sm" variant="ghost" aria-label={`${t('data.removeFile')} ${f.name}`} disabled={busy} onClick={() => { reset(); setFiles(files.filter((x) => x !== f)) }}>
                        {t('action.remove')}
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </Card>
        </div>

        {states.length > 0 ? (
          <div className="span-12">
            <Card title={t('data.reading')} subtitle={stage && stage !== 'reading' ? t(`data.stage.${stage}`) : ''}>
              <div className="list" role="list" aria-label={t('data.reading')}>
                {states.map(([name, s]) => (
                  <div className="it" role="listitem" key={name}>
                    <span className="small mono file-col">{name}</span>
                    <div className="grow">
                      <div className="progress"><i style={{ width: s.state === 'queued' ? '0%' : s.state === 'reading' ? '50%' : '100%' }} /></div>
                    </div>
                    <span className="caption muted state-col">
                      {t(`data.state.${s.state}`)}{s.rows === undefined ? '' : ` · ${s.rows}`}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        ) : null}

        {outcome && outcome.loads.length > 0 ? (
          <div className="span-12">
            <Card title={t('data.result')} subtitle={t('data.resultHint')}>
              <div className="tbl-wrap dense">
                <table aria-label={t('data.result')}>
                  <thead>
                    <tr>
                      <th>{t('data.col.source')}</th>
                      <th>{t('data.col.period')}</th>
                      <th className="r">{t('data.col.rows')}</th>
                      <th>{t('data.col.file')}</th>
                      <th>{t('data.col.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.loads.map((l) => (
                      <tr key={`${l.table}${l.sourceId}${l.period}`}>
                        <td>{sourceLabel(l.sourceId)}</td>
                        <td>{l.period}</td>
                        <td className="r">{l.rowsAfter.toLocaleString('en-US')}</td>
                        <td className="mono">{l.fileName}</td>
                        <td>
                          <Badge tone={l.kind === 'added' ? 'pass' : l.kind === 'replaced' ? 'accent' : 'info'}>{t(`data.status.${l.kind}`)}</Badge>{' '}
                          {rejectedBy.has(l.fileName) ? <Badge tone="warn">{rejectedBy.get(l.fileName)} {t('data.status.rejected')}</Badge> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="row">
                {outcome.reports.map((r) => (
                  <Button key={r.fileName} onClick={() => download(r.fileName, r.bytes)}>
                    {t('data.download')} {r.fileName}
                  </Button>
                ))}
              </div>
            </Card>
          </div>
        ) : null}

        <div className="span-12">
          <Card title={t('data.lookups')} subtitle={t('data.lookupsHint')}>
            <div className="list">
              {Object.keys(lookups).map((id) => (
                <div className="it" key={id}>
                  <span className="grow small mono">{id}</span>
                  <span className="caption muted">{lookups[id]?.length ? `${lookups[id]?.length} ${t('data.lookupRows')}` : t('data.lookupEmpty')}</span>
                  <span className="filebtn">
                    <Button size="sm">{t('pipeline.importCsv')}</Button>
                    <input type="file" accept=".csv" aria-label={`${t('pipeline.importCsv')}: ${id}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void importCsv(id, f) }} />
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
