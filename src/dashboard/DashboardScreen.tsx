import { useEffect, useMemo, useState } from 'react'
import type { DashboardCard, DashboardConfig, SemanticConfig } from '../config/types'
import { useI18n } from '../i18n/context'
import { formatValue } from '../i18n/money'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { buildOption } from './chart-option'
import { cardQuery, computeCard, queryKey, type CardData, type Matrix, type TimeState } from './compute'
import { EChart } from './EChart'
import { usePalette } from './palette'
import type { Query, SessionResult } from './session'
import { addMonths, monthsOfWindow } from '../semantic/windows'

export interface DashboardScreenProps {
  dashboard: DashboardConfig
  semantic: SemanticConfig
  /** Runs the monthly queries of the cards over every loaded year. */
  load: (queries: Query[], lang: 'vi' | 'en') => Promise<SessionResult>
  /** Changes with the library and the config; a new value loads again. */
  version?: string
}

type Inputs = { load: DashboardScreenProps['load']; queries: Query[]; lang: 'vi' | 'en'; version: string }
type Answer = { status: 'error'; message: string } | { status: 'ready'; result: SessionResult; queries: Query[] }
type Settled = Answer & { inputs: Inputs }
type State = { status: 'loading' } | Answer

const NO_PAGES: NonNullable<DashboardConfig['pages']> = []
const NO_MONTHS: string[] = []
const span = (months: string[]) => (months.length === 0 ? '' : months.length === 1 ? months[0] ?? '' : `${months[0]}–${months.at(-1)}`)

export function DashboardScreen({ dashboard, semantic, load, version = '' }: DashboardScreenProps) {
  const { t, lang, label, unit } = useI18n()
  const pages = dashboard.pages ?? NO_PAGES
  const [pageId, setPageId] = useState(pages[0]?.id ?? '')
  const page = pages.find((p) => p.id === pageId) ?? pages[0]
  const [settled, setSettled] = useState<Settled | null>(null)

  // One query per distinct (metrics, dimensions) of the cards of every page: switching pages never queries again
  const queries = useMemo(() => {
    const seen = new Map<string, Query>()
    for (const p of pages) for (const c of p.cards ?? []) {
      const q = cardQuery(c)
      if (q) seen.set(queryKey(q), q)
    }
    return [...seen.values()]
  }, [pages])
  // The answer belongs to the inputs it was asked for; any other inputs (new config, language, library) read as loading
  const inputs = useMemo<Inputs>(() => ({ load, queries, lang, version }), [load, queries, lang, version])
  useEffect(() => {
    let live = true
    load(queries, lang).then(
      (result) => live && setSettled({ inputs, status: 'ready', result, queries }),
      (e: unknown) => live && setSettled({ inputs, status: 'error', message: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      live = false
    }
  }, [inputs, load, queries, lang])
  const state: State = settled && settled.inputs === inputs ? settled : { status: 'loading' }

  const months = state.status === 'ready' ? state.result.months : NO_MONTHS
  const time: TimeState | null = useMemo(() => {
    const last = months.at(-1)
    if (!last) return null
    const w = dashboard.time_defaults?.window
    return { asOf: last, view: w === undefined || w === 'as_of' ? (w === 'as_of' ? 'month' : 'ytd') : w, compare: dashboard.time_defaults?.compare ?? 'sply' }
  }, [months, dashboard.time_defaults])

  const subtitle = (() => {
    if (!time) return ''
    const cur = monthsOfWindow(time.view, time.asOf)
    const base = `${span(cur)}`
    if (time.compare === 'none') return base
    const prior = time.compare === 'sply' ? cur.map((p) => addMonths(p, -12)) : null
    return prior ? `${base} ${t('dash.vs')} ${span(prior)}` : base
  })()

  const body = () => {
    if (!page) return <p className="small muted">{t('dash.noPages')}</p>
    if (state.status === 'error')
      return (
        <Banner tone="err">
          <b>{t('dash.error')}</b>: {state.message} · <a href="#metrics">{t('dash.errorLink')}</a>
        </Banner>
      )
    if (state.status === 'loading')
      return (
        <div className="dash" aria-busy="true" aria-label={t('dash.loading')}>
          {(page.cards ?? []).map((c) => (
            <section key={c.id} className="card" style={gridOf(c)} aria-hidden="true">
              <span className="bone" style={{ width: '40%' }} />
              <span className="bone" style={{ flex: 1 }} />
            </section>
          ))}
        </div>
      )
    if (!time)
      return (
        <Banner tone="warn">
          <b>{t('dash.emptyTitle')}</b>. {t('dash.emptyBody')} <a href="#reports">{t('dash.emptyLink')}</a>
        </Banner>
      )
    return (
      <div className="dash">
        {(page.cards ?? []).map((c) => (
          <CardView key={c.id} card={c} semantic={semantic} result={state.result} queries={state.queries} time={time} />
        ))}
      </div>
    )
  }
  void unit
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('dash.title')}</h1>
          <p className="small muted sub">{subtitle || (page ? label(page.title) : '')}</p>
        </div>
      </div>
      {pages.length > 1 ? (
        <div className="dash-tabs" role="tablist" aria-label={t('dash.title')}>
          {pages.map((p) => (
            <Button key={p.id} size="sm" variant={p.id === page?.id ? 'default' : 'ghost'} role="tab" aria-selected={p.id === page?.id} onClick={() => setPageId(p.id)}>
              {label(p.title)}
            </Button>
          ))}
        </div>
      ) : null}
      {body()}
    </div>
  )
}

const gridOf = (c: DashboardCard) => ({ gridColumn: `${c.grid.x + 1} / span ${c.grid.w}`, gridRow: `${c.grid.y + 1} / span ${c.grid.h}` })

function CardView({ card, semantic, result, queries, time }: { card: DashboardCard; semantic: SemanticConfig; result: SessionResult; queries: Query[]; time: TimeState }) {
  const { t, lang, label, unit } = useI18n()
  const data = useMemo<{ ok: true; d: CardData } | { ok: false; message: string }>(() => {
    try {
      const q = cardQuery(card)
      const at = q ? queries.findIndex((x) => queryKey(x) === queryKey(q)) : -1
      return { ok: true, d: computeCard({ card, semantic, rows: at >= 0 ? (result.results[at] ?? []) : [], time, lang, loadedMonths: result.months }) }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }, [card, semantic, result, queries, time, lang])
  const fmt = { lang, unit }
  const style = gridOf(card)
  const title = card.title ? label(card.title) : ''

  if (!data.ok)
    return (
      <section className="card" style={style}>
        <Banner tone="err">
          <b>{t('dash.cardError')}</b>: {data.message}
        </Banner>
      </section>
    )
  const d = data.d
  if (d.kind === 'text')
    return (
      <Card title={title}>
        <div className="note-text small">{(card.text ? label(card.text) : '').split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div>
      </Card>
    )
  if (d.kind === 'kpi') {
    const c = d.comparison
    const tone = c?.change == null || c.change === 0 ? '' : (c.change > 0) === d.metric.higherIsBetter ? 'good' : 'bad'
    const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '')
    const rate = d.metric.format.kind === 'percent'
    const caption = c?.change == null ? '' : `${sign(c.change)}${formatValue(Math.abs(c.change), rate ? { ...d.metric.format, decimals: d.metric.format.decimals ?? 1 } : d.metric.format, fmt)}${rate ? ` ${lang === 'vi' ? 'điểm' : 'pt'}` : ''} ${t('dash.vs')} ${span(d.priorMonths ?? [])}`
    return (
      <div className="kpi" style={style}>
        <span className="small muted">{title || d.metric.label}</span>
        <span className="val">{formatValue(d.value, d.metric.format, fmt)}</span>
        <span className={`cap ${tone}`}>{caption || (d.value === null ? t('dash.noData') : '')}</span>
        {d.spark.some((v) => v !== null) ? <Spark values={d.spark} /> : null}
      </div>
    )
  }
  const m = d.matrix
  return (
    <section className="card" style={style}>
      <div className="card-head">
        <div className="t">
          <h2 className="h3">{title || m.series[0]?.name || ''}</h2>
        </div>
      </div>
      {d.kind === 'chart' && d.chart !== 'heatmap' ? <ChartBody chart={d.chart} matrix={m} title={title} /> : <TableBody matrix={m} heat={d.kind === 'chart'} />}
      {m.complete.includes(false) && m.categoryKind === 'year' ? <p className="caption muted">{t('dash.partial')}</p> : null}
    </section>
  )
}

function ChartBody({ chart, matrix, title }: { chart: NonNullable<DashboardCard['chart']>; matrix: Matrix; title: string }) {
  const { lang, unit, t } = useI18n()
  const palette = usePalette()
  const build = useMemo(() => (width: number) => buildOption({ chart, matrix, palette, fmt: { lang, unit }, width }), [chart, matrix, palette, lang, unit])
  if (matrix.categories.length === 0 || matrix.series.every((s) => s.values.every((v) => v === null))) return <p className="small muted">{t('dash.noData')}</p>
  return <EChart build={build} label={title || matrix.series.map((s) => s.name).join(', ')} />
}

function TableBody({ matrix, heat }: { matrix: Matrix; heat: boolean }) {
  const { lang, unit, t } = useI18n()
  if (matrix.categories.length === 0) return <p className="small muted">{t('dash.noData')}</p>
  const labelOf = (c: string) => (matrix.categoryKind === 'year' ? c : c)
  const max = Math.max(0, ...matrix.series.flatMap((s) => s.values.map((v) => Math.abs(v ?? 0))))
  return (
    <div className="tbl-wrap dense">
      <table className={heat ? 'heat' : undefined}>
        <thead>
          <tr>
            <th />
            {matrix.series.map((s) => (
              <th key={s.id} className="r">{s.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.categories.map((c, i) => (
            <tr key={c}>
              <td>{labelOf(c)}{matrix.categoryKind === 'year' && matrix.complete[i] === false ? '*' : ''}</td>
              {matrix.series.map((s) => {
                const v = s.values[i] ?? null
                const strength = heat && v !== null && max > 0 ? Math.round((Math.abs(v) / max) * 60) : 0
                return (
                  <td key={s.id} className="r" style={strength > 0 ? { background: `color-mix(in srgb, var(--chart-1) ${strength}%, transparent)` } : undefined}>
                    {formatValue(v, s.format, { lang, unit })}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Spark({ values }: { values: (number | null)[] }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null)
  const lo = Math.min(...pts.map((p) => p[1]))
  const hi = Math.max(...pts.map((p) => p[1]))
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * 100
  const y = (v: number) => (hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20)
  const path = pts.map(([i, v], k) => `${k === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  return (
    <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
