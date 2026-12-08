import { useMemo, useState } from 'react'
import type { Label, PipelineConfig, PipelineSource, PipelineStep, StepType } from '../../config/types'
import { validateConfigBundle } from '../../config/validate'
import { useI18n } from '../../i18n/context'
import { parseCsv } from '../../pipeline/csv'
import type { PreviewResult } from '../../pipeline/preview'
import { Badge } from '../../ui/Badge'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { Dialog } from '../../ui/Dialog'
import { Dropdown } from '../../ui/Dropdown'
import { TextField } from '../../ui/TextField'
import { addableTypes, errorsForSource, freeSourceId, insertStep, moveStep, newSource, removeStep, STEP_FIELDS, stepSummary, stepTemplate, type Json } from './model'
import { StepForm } from './StepForm'

export type Lookups = Record<string, Record<string, unknown>[]>
export interface PipelineScreenProps {
  value: PipelineConfig
  onChange: (v: PipelineConfig) => void
  lookups: Lookups
  onLookups: (v: Lookups) => void
  /** Runs one raw file through the selected source in the data worker. */
  onPreview: (file: File, sourceId: string) => Promise<PreviewResult>
}

export function PipelineScreen({ value, onChange, lookups, onLookups, onPreview }: PipelineScreenProps) {
  const { t, label } = useI18n()
  const sources = useMemo(() => value.sources ?? [], [value.sources])
  const [selected, setSelected] = useState(0)
  const [stepIndex, setStepIndex] = useState(0)
  const [addType, setAddType] = useState<StepType | ''>('')
  const [removing, setRemoving] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PreviewResult | null>(null)

  const lookupIds = useMemo(() => Object.keys(lookups), [lookups])
  const errors = useMemo(
    () => validateConfigBundle({ schema_version: 1, pipeline: value, semantic: { lookups: lookupIds.map((id) => ({ id, rows: [] })) } }),
    [value, lookupIds],
  )

  const idx = Math.min(selected, Math.max(0, sources.length - 1))
  const source = sources[idx]
  const step = source?.steps[stepIndex]
  const sourceErrors = errorsForSource(errors, value, idx)

  const setSources = (next: PipelineSource[]) => onChange({ ...value, sources: next })
  const setSource = (s: PipelineSource) => setSources(sources.map((x, i) => (i === idx ? s : x)))

  const addSource = () => {
    const id = freeSourceId(sources)
    const l: Label = { vi: t('pipeline.newSource'), en: t('pipeline.newSource') }
    setSources([...sources, newSource(id, l)])
    setSelected(sources.length)
    setStepIndex(0)
    setPreview(null)
  }
  const removeSource = () => {
    setSources(sources.filter((_, i) => i !== idx))
    setSelected(Math.max(0, idx - 1))
    setStepIndex(0)
    setRemoving(false)
    setTyped('')
    setPreview(null)
  }
  const addStep = () => {
    if (!source || addType === '') return
    const r = insertStep(source, stepTemplate(addType, lookupIds))
    setSource(r.source)
    setStepIndex(r.index)
    setAddType('')
  }
  const run = async (file: File | undefined) => {
    if (!file || !source) return
    setBusy(true)
    setPreview(null)
    try {
      setPreview(await onPreview(file, source.id))
    } catch (e) {
      setPreview({ ok: false, fileName: file.name, errors: [e instanceof Error ? e.message : String(e)] })
    } finally {
      setBusy(false)
    }
  }
  const importCsv = async (table: string, file: File | undefined) => {
    if (!file) return
    onLookups({ ...lookups, [table]: parseCsv(await file.text()) })
  }

  const options = source ? addableTypes(source).map((ty) => ({ value: ty, label: t(`pipeline.step.${ty}`) })) : []
  const lookupStep = step?.type === 'lookup' ? step : undefined

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('pipeline.title')}</h1>
          <p className="small muted sub">{t('pipeline.subtitle')}</p>
        </div>
        <div className="row">
          <Button icon={undefined} onClick={addSource}>
            {t('pipeline.addSource')}
          </Button>
          <span className="filebtn">
            <Button variant="primary" tabIndex={-1} aria-hidden="true" disabled={!source || busy || sourceErrors.length > 0}>
              {busy ? t('pipeline.running') : t('pipeline.run')}
            </Button>
            <input type="file" aria-label={t('pipeline.run')} disabled={!source || busy || sourceErrors.length > 0} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void run(f) }} />
          </span>
        </div>
      </div>

      <div className="split">
        <Card title={t('pipeline.sources')} subtitle={`${sources.length} ${t('pipeline.sourcesCount')}`}>
          {sources.length === 0 ? <p className="small muted">{t('pipeline.noSource')}</p> : null}
          <div className="list" role="listbox" aria-label={t('pipeline.sources')}>
            {sources.map((s, i) => {
              const bad = errorsForSource(errors, value, i).length > 0
              return (
                <div
                  key={s.id}
                  role="option"
                  tabIndex={0}
                  aria-selected={i === idx}
                  className={`it${i === idx ? ' on' : ''}`}
                  onClick={() => {
                    setSelected(i)
                    setStepIndex(0)
                    setPreview(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelected(i)
                      setStepIndex(0)
                      setPreview(null)
                    }
                  }}
                >
                  <div className="grow">
                    <div className="small" style={{ fontWeight: 600 }}>
                      {label(s.label)}
                    </div>
                    <div className="caption muted mono">{s.id}</div>
                  </div>
                  <Badge tone={bad ? 'fail' : 'pass'}>{bad ? t('pipeline.issues') : t('pipeline.ok')}</Badge>
                </div>
              )
            })}
          </div>
        </Card>

        <Card
          title={source ? label(source.label) : t('pipeline.steps')}
          subtitle={t('pipeline.stepsHint')}
          actions={
            source ? (
              <Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>
                {t('pipeline.removeSource')}
              </Button>
            ) : undefined
          }
        >
          {sourceErrors.length > 0 ? (
            <Banner tone="err">
              <b>{t('pipeline.problems')}</b>
              <ul>
                {sourceErrors.slice(0, 5).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Banner>
          ) : null}
          <ol className="list steps" aria-label={t('pipeline.steps')}>
            {source?.steps.map((s: PipelineStep, i) => (
              <li key={i} className={`step${i === stepIndex ? ' on' : ''}`}>
                <span className="n">{i + 1}</span>
                <button type="button" className="step-main grow" aria-current={i === stepIndex ? 'step' : undefined} onClick={() => setStepIndex(i)}>
                  <span className="small" style={{ fontWeight: 600 }}>
                    {t(`pipeline.step.${s.type}`)}
                  </span>
                  <span className="caption muted step-desc">{stepSummary(s)}</span>
                </button>
                <Button size="sm" variant="ghost" aria-label={`${t('pipeline.moveUp')} ${i + 1}`} disabled={i === 0} onClick={() => source && ((r) => { setSource(r.source); setStepIndex(r.index) })(moveStep(source, i, -1))}>
                  ↑
                </Button>
                <Button size="sm" variant="ghost" aria-label={`${t('pipeline.moveDown')} ${i + 1}`} disabled={i === source.steps.length - 1} onClick={() => source && ((r) => { setSource(r.source); setStepIndex(r.index) })(moveStep(source, i, 1))}>
                  ↓
                </Button>
              </li>
            ))}
          </ol>
          {source ? (
            <div className="row">
              <Dropdown size="sm" label={t('pipeline.stepType')} value={addType} options={options} placeholder={t('pipeline.stepType')} onChange={(v) => setAddType(v as StepType)} />
              <Button size="sm" disabled={addType === ''} onClick={addStep}>
                {t('pipeline.addStep')}
              </Button>
            </div>
          ) : null}
        </Card>

        <Card
          title={step ? `${stepIndex + 1} · ${t(`pipeline.step.${step.type}`)}` : t('pipeline.settings')}
          actions={
            source && step ? (
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('pipeline.removeStep')}
                onClick={() => {
                  setSource(removeStep(source, stepIndex))
                  setStepIndex(Math.max(0, stepIndex - 1))
                }}
              >
                {t('pipeline.removeStep')}
              </Button>
            ) : undefined
          }
        >
          {source && step ? (
            <StepForm
              fields={STEP_FIELDS[step.type]}
              value={step as unknown as Json}
              onChange={(v) => setSource({ ...source, steps: source.steps.map((x, i) => (i === stepIndex ? (v as unknown as PipelineStep) : x)) })}
            />
          ) : null}
          {lookupStep ? (
            <div className="stack">
              <span className="filebtn">
                <Button size="sm">{t('pipeline.importCsv')}</Button>
                <input type="file" accept=".csv" aria-label={t('pipeline.importCsv')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void importCsv(lookupStep.table, f) }} />
              </span>
              <span className="caption muted">
                {lookups[lookupStep.table]?.length ?? 0} {t('pipeline.lookupRows')}
              </span>
            </div>
          ) : null}
        </Card>
      </div>

      <Card title={t('pipeline.preview')} subtitle={t('pipeline.previewHint')}>
        {preview === null ? (
          <p className="small muted">{busy ? t('pipeline.running') : t('pipeline.previewEmpty')}</p>
        ) : !preview.ok ? (
          <Banner tone="err">
            <b>{t('pipeline.failed')}</b> {preview.fileName}
            <ul>
              {preview.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Banner>
        ) : (
          <>
            <p className="small">
              {preview.fileName} · {t('pipeline.table')} <b>{preview.table}</b> · {t('pipeline.period')} <b>{preview.period}</b> · {preview.rowCount} {t('pipeline.rows')} · {preview.rejectedCount} {t('pipeline.rejected').toLowerCase()} · {preview.skipped} {t('pipeline.skipped')}
            </p>
            <DataTable label={t('pipeline.preview')} columns={preview.columns.map((c) => ({ key: c, header: c }))} rows={preview.rows} />
            <h3 className="h3">{t('pipeline.rejected')}</h3>
            {preview.rejectedCount === 0 ? (
              <p className="small muted">{t('pipeline.rejectedNone')}</p>
            ) : (
              <DataTable
                label={t('pipeline.rejected')}
                columns={[
                  { key: 'row', header: t('pipeline.row'), numeric: true },
                  { key: 'reason', header: t('pipeline.reason') },
                ]}
                rows={preview.rejected.map((r) => ({ row: r.row, reason: r.issues.join('; ') }))}
              />
            )}
          </>
        )}
      </Card>

      {removing && source ? (
        <Dialog title={t('pipeline.removeTitle')} onClose={() => { setRemoving(false); setTyped('') }}>
          <p className="small">{t('pipeline.removeBody')}</p>
          <TextField label={`${t('pipeline.typeName')}: ${source.id}`} value={typed} onChange={setTyped} />
          <div className="row">
            <Button onClick={() => { setRemoving(false); setTyped('') }}>{t('action.cancel')}</Button>
            <Button variant="danger" disabled={typed !== source.id} onClick={removeSource}>
              {t('action.remove')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
