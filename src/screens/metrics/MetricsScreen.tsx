import { useMemo, useState } from 'react'
import type { Aggregation, Metric, SemanticConfig, TimeBehaviour } from '../../config/types'
import { useI18n } from '../../i18n/context'
import { aiContext, AGGREGATIONS, fill, freeMetricId, metricProblems, newMetric, withAggregation, withTier } from '../../semantic/editor'
import type { DryRunError } from '../../semantic/dryrun'
import type { TestResult } from '../../semantic/test-run'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Checkbox } from '../../ui/Checkbox'
import { DataTable } from '../../ui/DataTable'
import { Dialog } from '../../ui/Dialog'
import { Dropdown } from '../../ui/Dropdown'
import { AreaField, TextField } from '../../ui/TextField'

export interface MetricsScreenProps {
  value: SemanticConfig
  onChange: (v: SemanticConfig) => void
  /** True when test data is loaded; without it Run test explains what is missing. */
  hasData: boolean
  onRunTest: (metric: string) => Promise<TestResult>
  /** Publish dry run of the whole config. */
  onCheck: () => Promise<DryRunError[]>
  /** Writes text to the clipboard. Defaults to the browser clipboard. */
  copy?: (text: string) => Promise<void>
}

const TIMES: TimeBehaviour[] = ['flow', 'stock', 'rate', 'average']
const FORMATS = ['number', 'percent', 'money'] as const

export function MetricsScreen({ value, onChange, hasData, onRunTest, onCheck, copy = (t) => navigator.clipboard.writeText(t) }: MetricsScreenProps) {
  const { t, label } = useI18n()
  const metrics = useMemo(() => value.metrics ?? [], [value.metrics])
  const [selected, setSelected] = useState(0)
  const [removing, setRemoving] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState<DryRunError[] | { failed: string } | null>(null)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)

  const idx = Math.min(selected, Math.max(0, metrics.length - 1))
  const m = metrics[idx]
  const datasets = value.datasets ?? []
  const firstDataset = datasets[0]?.id ?? ''
  const problems = m ? metricProblems(m, metrics, value) : []

  const setMetrics = (next: Metric[]) => onChange({ ...value, metrics: next })
  const setMetric = (x: Metric) => {
    setMetrics(metrics.map((y, i) => (i === idx ? x : y)))
    setResult(null)
  }
  const form = m?.form
  const metricOptions = metrics.filter((x) => x.id !== m?.id).map((x) => ({ value: x.id, label: `${label(x.label)} (${x.id})` }))

  const add = () => {
    const id = freeMetricId(metrics)
    setMetrics([...metrics, newMetric(id, t('metrics.new'), 1, firstDataset)])
    setSelected(metrics.length)
    setResult(null)
  }
  const remove = () => {
    setMetrics(metrics.filter((_, i) => i !== idx))
    setSelected(Math.max(0, idx - 1))
    setRemoving(false)
    setTyped('')
    setResult(null)
  }
  const run = async () => {
    if (!m) return
    setBusy(true)
    setResult(null)
    try {
      setResult(await onRunTest(m.id))
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }
  const check = async () => {
    setChecking(true)
    setChecked(null)
    try {
      setChecked(await onCheck())
    } catch (e) {
      setChecked({ failed: e instanceof Error ? e.message : String(e) })
    } finally {
      setChecking(false)
    }
  }
  const open = (e: DryRunError) => {
    const at = metrics.findIndex((x) => x.id === e.id)
    if (e.kind === 'metric' && at >= 0) {
      setSelected(at)
      setResult(null)
    }
  }
  const copyAi = async () => {
    try {
      await copy(aiContext(value, m))
      setCopied('ok')
    } catch {
      setCopied('fail')
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('metrics.title')}</h1>
          <p className="small muted sub">{t('metrics.subtitle')}</p>
        </div>
        <div className="row">
          <Button onClick={() => void copyAi()}>{t('metrics.copyAi')}</Button>
          <Button onClick={add}>{t('metrics.add')}</Button>
        </div>
      </div>
      {copied ? (
        <div role="status">
          <Banner tone={copied === 'ok' ? 'ok' : 'err'}>{copied === 'ok' ? t('metrics.copied') : t('metrics.copyFailed')}</Banner>
        </div>
      ) : null}

      <div className="split2">
        <div className="stack">
          <Card title={m ? label(m.label) : t('metrics.formula')} {...(m ? { subtitle: m.id } : {})}>
            {m ? (
              <div className="stack">
                <Dropdown
                  label={t('metrics.tier')}
                  value={String(m.tier)}
                  options={[{ value: '1', label: t('metrics.tier1') }, { value: '2', label: t('metrics.tier2') }]}
                  onChange={(v) => setMetric(withTier(m, v === '2' ? 2 : 1, firstDataset))}
                />
                {m.tier === 1 && form ? (
                  <>
                    <Dropdown label={t('metrics.aggregation')} value={form.aggregation} options={AGGREGATIONS.map((a) => ({ value: a, label: t(`metrics.agg.${a}`) }))} onChange={(v) => setMetric(withAggregation(m, v as Aggregation, firstDataset))} />
                    {form.aggregation === 'ratio' ? (
                      <>
                        <Dropdown label={t('metrics.numerator')} value={form.numerator ?? ''} options={metricOptions} placeholder={t('metrics.pick')} onChange={(v) => setMetric({ ...m, form: { ...form, numerator: v } })} />
                        <Dropdown label={t('metrics.denominator')} value={form.denominator ?? ''} options={metricOptions} placeholder={t('metrics.pick')} onChange={(v) => setMetric({ ...m, form: { ...form, denominator: v } })} />
                      </>
                    ) : (
                      <>
                        <Dropdown label={t('metrics.dataset')} value={form.dataset ?? ''} options={datasets.map((d) => ({ value: d.id, label: `${label(d.label)} (${d.id})` }))} placeholder={t('metrics.pick')} onChange={(v) => setMetric({ ...m, form: { ...form, dataset: v } })} />
                        <TextField label={t('metrics.column')} mono value={form.column ?? ''} onChange={(v) => setMetric({ ...m, form: { aggregation: form.aggregation, ...(form.dataset === undefined ? {} : { dataset: form.dataset }), ...(form.filters === undefined ? {} : { filters: form.filters }), ...(v === '' ? {} : { column: v }) } })} />
                      </>
                    )}
                  </>
                ) : (
                  <AreaField label={t('metrics.expression')} mono rows={5} value={m.expression ?? ''} placeholder={t('metrics.expressionHint')} onChange={(v) => setMetric({ ...m, expression: v })} />
                )}
                <div className="row">
                  <Button size="sm" disabled={busy || problems.length > 0} onClick={() => void run()}>
                    {busy ? t('metrics.running') : t('metrics.run')}
                  </Button>
                  {!hasData ? <span className="caption muted">{t('metrics.noData')}</span> : null}
                </div>
                {problems.length > 0 ? (
                  <Banner tone="warn">
                    <b>{t('metrics.problems')}</b>
                    <ul>
                      {problems.map((p) => {
                        const text = fill(t(p.key), p.args)
                        return <li key={text}>{text}</li>
                      })}
                    </ul>
                  </Banner>
                ) : null}
              </div>
            ) : (
              <p className="small muted">{t('metrics.none')}</p>
            )}
          </Card>

          {result ? (
            <Card title={t('metrics.result')}>
              {result.ok ? (
                <>
                  <p className="caption muted">
                    {t('metrics.ranIn')} {result.ms} ms · {result.rows.length}
                  </p>
                  {result.truncated ? <Banner tone="warn">{t('metrics.truncated')}</Banner> : null}
                  <DataTable label={t('metrics.result')} columns={result.columns.map((c) => ({ key: c, header: c, numeric: c.startsWith('m_') }))} rows={result.rows} />
                </>
              ) : (
                <Banner tone="err">{result.error}</Banner>
              )}
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card title={t('check.title')} subtitle={t('check.hint')}>
            <div className="row">
              <Button size="sm" disabled={checking} onClick={() => void check()}>
                {checking ? t('check.running') : t('check.run')}
              </Button>
            </div>
            {checked === null ? null : 'failed' in checked ? (
              <Banner tone="err">{checked.failed}</Banner>
            ) : checked.length === 0 ? (
              <Banner tone="ok">{t('check.ok')}</Banner>
            ) : (
              <div className="stack">
                <Banner tone="err">
                  <b>
                    {checked.length} {t('check.errors')}
                  </b>
                </Banner>
                <ul className="stack" aria-label={t('check.title')}>
                  {checked.map((e) => (
                    <li key={e.where} className="small">
                      <b>{t(`check.kind.${e.kind}`)}</b> <span className="mono">{e.id}</span>
                      {e.kind === 'metric' ? (
                        <Button size="sm" variant="ghost" onClick={() => open(e)}>
                          {t('check.open')}
                        </Button>
                      ) : null}
                      <div className="caption muted">{e.message.split('\n')[0]}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
          <Card title={t('metrics.list')} subtitle={`${metrics.length}`}>
            <div className="list" role="listbox" aria-label={t('metrics.list')}>
              {metrics.map((x, i) => (
                <div key={x.id} role="option" aria-selected={i === idx} tabIndex={0} className={`it${i === idx ? ' on' : ''}`} onClick={() => { setSelected(i); setResult(null) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(i); setResult(null) } }}>
                  <div className="grow">
                    <div className="small"><b>{label(x.label)}</b></div>
                    <div className="caption muted">{x.id}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
          {m ? (
            <Card title={t('metrics.settings')} actions={<Button size="sm" variant="ghost" onClick={() => setRemoving(true)}>{t('action.remove')}</Button>}>
              <div className="stack">
                <TextField label={t('metrics.id')} mono value={m.id} disabled onChange={() => undefined} />
                <TextField label={t('metrics.nameVi')} value={m.label.vi} onChange={(v) => setMetric({ ...m, label: { ...m.label, vi: v } })} />
                <TextField label={t('metrics.nameEn')} value={m.label.en} onChange={(v) => setMetric({ ...m, label: { ...m.label, en: v } })} />
                <Dropdown label={t('metrics.format')} value={m.format.kind} options={FORMATS.map((f) => ({ value: f, label: t(`metrics.format.${f}`) }))} onChange={(v) => setMetric({ ...m, format: { ...m.format, kind: v as Metric['format']['kind'] } })} />
                <Dropdown label={t('metrics.time')} value={m.time_behaviour} options={TIMES.map((x) => ({ value: x, label: t(`metrics.time.${x}`) }))} onChange={(v) => setMetric({ ...m, time_behaviour: v as TimeBehaviour })} />
                <Checkbox checked={m.higher_is_better} onChange={(v) => setMetric({ ...m, higher_is_better: v })}>
                  {t('metrics.higherBetter')}
                </Checkbox>
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      {removing && m ? (
        <Dialog title={t('metrics.removeTitle')} onClose={() => { setRemoving(false); setTyped('') }}>
          <p className="small">{t('metrics.removeBody')}</p>
          <TextField label={`${t('metrics.typeName')}: ${m.id}`} value={typed} onChange={setTyped} />
          <div className="row">
            <Button onClick={() => { setRemoving(false); setTyped('') }}>{t('action.cancel')}</Button>
            <Button variant="danger" disabled={typed !== m.id} onClick={remove}>{t('action.remove')}</Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
