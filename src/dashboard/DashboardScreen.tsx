import { useEffect, useMemo, useState } from 'react'
import type { DashboardCard, DashboardConfig, SemanticConfig } from '../config/types'
import { useI18n } from '../i18n/context'
import { formatValue } from '../i18n/money'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { buildOption } from './chart-option'
import { cardQuery, computeCard, queryKey, unfilteredBy, type CardData, type Matrix, type TimeState } from './compute'
import { EChart } from './EChart'
import { usePalette } from './palette'
import type { FilterValue, Query, SessionResult } from './session'
import { MultiSelect } from '../ui/MultiSelect'
import { compareWindow, monthsOfWindow, type Compare, type View } from '../semantic/windows'
import { Dropdown } from '../ui/Dropdown'
import { captionOf, defaultTime, windowWords } from './time'

export interface DashboardScreenProps {
  dashboard: DashboardConfig
  semantic: SemanticConfig
  /** Runs the monthly queries of the cards over every loaded year. */
  load: (queries: Query[], lang: 'vi' | 'en', filters: FilterValue[], valueDims: string[]) => Promise<SessionResult>
  /** Builds and saves the export of the current time controls; absent when the host cannot export. */
  onExport?: (format: 'xlsx' | 'csv', time: TimeState) => Promise<void>
  /** Changes with the library and the config; a new value loads again. */
  version?: string
}

type Inputs = { load: DashboardScreenProps['load']; queries: Query[]; lang: 'vi' | 'en'; version: string; filters: FilterValue[] }
type Answer = { status: 'error'; message: string } | { status: 'ready'; result: SessionResult; queries: Query[] }
type Settled = Answer & { inputs: Inputs }
type State = { status: 'loading' } | Answer

const NO_PAGES: NonNullable<DashboardConfig['pages']> = []
const NO_MONTHS: string[] = []
const NO_FILTERS: NonNullable<DashboardConfig['filters']> = []

export function DashboardScreen({ dashboard, semantic, load, onExport, version = '' }: DashboardScreenProps) {
  const { t, lang, label } = useI18n()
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
  const filterDefs = dashboard.filters ?? NO_FILTERS
  const valueDims = useMemo(() => [...new Set(filterDefs.map((f) => f.dimension))], [filterDefs])
  const [chosen, setChosen] = useState<Record<string, string[]>>({})
  // Options of every filter, from the last answer; they never change with the filters themselves
  const [options, setOptions] = useState<Record<string, string[]>>({})
  const filters = useMemo<FilterValue[]>(
    () => {
      const byDim = new Map<string, Set<string>>()
      for (const f of filterDefs) {
        const picked = chosen[f.id] ?? []
        const all = options[f.dimension] ?? []
        // Nothing picked, or every value picked, is no filter
        if (picked.length === 0 || (all.length > 0 && all.every((o) => picked.includes(o)))) continue
        byDim.set(f.dimension, new Set([...(byDim.get(f.dimension) ?? []), ...picked]))
      }
      return [...byDim.entries()].map(([dim, v]) => ({ dim, values: [...v] }))
    },
    [filterDefs, chosen, options],
  )
  // The answer belongs to the inputs it was asked for. New inputs keep the last answer on screen (dimmed) until theirs
  // arrives, so a filter click never flashes a skeleton; with no answer yet it reads as loading.
  const inputs = useMemo<Inputs>(() => ({ load, queries, lang, version, filters }), [load, queries, lang, version, filters])
  useEffect(() => {
    let live = true
    load(queries, lang, filters, valueDims).then(
      (result) => {
        if (!live) return
        // Same content keeps the same object: a new identity would change the filters, the inputs and loop
        setOptions((prev) => (JSON.stringify(prev) === JSON.stringify(result.values) ? prev : result.values))
        setSettled({ inputs, status: 'ready', result, queries })
      },
      (e: unknown) => live && setSettled({ inputs, status: 'error', message: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      live = false
    }
  }, [inputs, load, queries, lang, filters, valueDims])
  const state: State = settled ?? { status: 'loading' }
  const stale = settled !== null && settled.inputs !== inputs

  const months = state.status === 'ready' ? state.result.months : NO_MONTHS
  const [picked, setPicked] = useState<Partial<TimeState>>({})
  const base = useMemo(() => defaultTime(months, dashboard.time_defaults), [months, dashboard.time_defaults])
  const time: TimeState | null = base ? { ...base, ...picked } : null

  const subtitle = (() => {
    if (!time) return ''
    const cur = monthsOfWindow(time.view, time.asOf)
    const prior = compareWindow(time.view, time.asOf, time.compare)
    return prior ? `${windowWords(cur, lang)} ${t('dash.vs')} ${windowWords(prior, lang)}` : windowWords(cur, lang)
  })()
  const [exporting, setExporting] = useState<'xlsx' | 'csv' | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const exportTo = async (format: 'xlsx' | 'csv') => {
    if (!onExport || !time) return
    setExporting(format)
    setExportError(null)
    try {
      await onExport(format, time)
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(null)
    }
  }
  const VIEWS: View[] = ['month', 'qtd', 'ytd', '12m', 'year']
  const COMPARES: Compare[] = ['sply', 'previous', 'none']
  const controls = time ? (
    <div className="row time-row">
      <Dropdown label={t('dash.asOf')} value={time.asOf} options={[...months].reverse().map((p) => ({ value: p, label: windowWords([p], lang) }))} onChange={(v) => setPicked((x) => ({ ...x, asOf: v }))} />
      <div className="field">
        <span className="lbl" id="dash-view">{t('dash.view')}</span>
        <div className="seg" role="radiogroup" aria-labelledby="dash-view">
          {VIEWS.map((v) => (
            <button key={v} type="button" role="radio" aria-checked={time.view === v} className={time.view === v ? 'on' : ''} onClick={() => setPicked((x) => ({ ...x, view: v }))}>
              {t(`dash.view.${v}`)}
            </button>
          ))}
        </div>
      </div>
      <Dropdown label={t('dash.compare')} value={time.compare} options={COMPARES.map((c) => ({ value: c, label: t(`dash.cmp.${c}`) }))} onChange={(v) => setPicked((x) => ({ ...x, compare: v as Compare }))} />
      {filterDefs.map((f) => (
        <MultiSelect key={f.id} label={label(f.label)} options={options[f.dimension] ?? NO_MONTHS} value={chosen[f.id] ?? NO_MONTHS} onChange={(v) => setChosen((c) => ({ ...c, [f.id]: v }))} />
      ))}
      <Button variant="ghost" disabled={Object.keys(picked).length === 0 && Object.values(chosen).every((v) => v.length === 0)} onClick={() => { setPicked({}); setChosen({}) }}>
        {t('dash.reset')}
      </Button>
      {onExport && (
        <>
          <Button disabled={exporting !== null} onClick={() => void exportTo('xlsx')}>
            {t('dash.exportXlsx')}
          </Button>
          <Button disabled={exporting !== null} onClick={() => void exportTo('csv')}>
            {t('dash.exportCsv')}
          </Button>
        </>
      )}
    </div>
  ) : null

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
      <div className={`dash${stale ? ' stale' : ''}`} aria-busy={stale}>
        {(page.cards ?? []).map((c) => (
          <CardView key={c.id} card={c} semantic={semantic} result={state.result} queries={state.queries} time={time} active={filters} />
        ))}
      </div>
    )
  }
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('dash.title')}</h1>
          <p className="small muted sub">{subtitle || (page ? label(page.title) : '')}</p>
        </div>
      </div>
      {controls}
      {exportError && (
        <Banner tone="err">
          <b>{t('dash.exportError')}</b>: {exportError}
        </Banner>
      )}
      {onExport && filters.length > 0 && <p className="small muted">{t('dash.exportNoFilter')}</p>}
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

function CardView({ card, semantic, result, queries, time, active }: { card: DashboardCard; semantic: SemanticConfig; result: SessionResult; queries: Query[]; time: TimeState; active: FilterValue[] }) {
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
  // Dimensions that are filtered but do not reach this card's datasets (say so rather than imply a filtered number)
  const skipped = unfilteredBy(card, semantic, active)
  const note = skipped.length > 0 ? <p className="caption muted">{t('dash.notFiltered')} {skipped.map((id) => label(semantic.dimensions?.find((x) => x.id === id)?.label ?? { vi: id, en: id })).join(', ')}</p> : null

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
    const caption = c ? captionOf(c, d.metric.format, d.priorMonths ?? [], fmt) : ''
    return (
      <div className="kpi" style={style}>
        <span className="small muted">{title || d.metric.label}</span>
        <span className="val">{formatValue(d.value, d.metric.format, fmt)}</span>
        <span className={`cap ${tone}`}>{caption || (d.value === null ? t('dash.noData') : '')}</span>
        {d.spark.some((v) => v !== null) ? <Spark values={d.spark} /> : null}
        {note}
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
      {note}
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
