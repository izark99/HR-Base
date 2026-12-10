import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { crossReferenceErrors } from '../../config/validate'
import type { ConfigBundle, DashboardCard, DashboardConfig, SemanticConfig } from '../../config/types'
import { useI18n } from '../../i18n/context'
import { translate } from '../../i18n/i18n'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Checkbox } from '../../ui/Checkbox'
import { Dialog } from '../../ui/Dialog'
import { Dropdown, type Option } from '../../ui/Dropdown'
import { MultiSelect } from '../../ui/MultiSelect'
import { AreaField, TextField } from '../../ui/TextField'
import { addPage, cellAt, CARD_TYPES, CHART_TYPES, newCard, placeCard, removeCard, removePage, setType, type CardType } from './model'

export interface BuilderScreenProps {
  value: DashboardConfig
  onChange: (v: DashboardConfig) => void
  semantic: SemanticConfig
}

type Page = NonNullable<DashboardConfig['pages']>[number]
type Grid = DashboardCard['grid']
type Drag = { id: string; mode: 'move' | 'resize'; to: Partial<Grid> }
const NO_CARDS: DashboardCard[] = []
const NO_PAGES: Page[] = []
const gridOf = (g: Grid) => ({ gridColumn: `${g.x + 1} / span ${g.w}`, gridRow: `${g.y + 1} / span ${g.h}` })
const px = (v: string) => Number.parseFloat(v) || 0
/** A label in both languages from one message key (config labels are always {vi, en}). */
const both = (key: string) => ({ vi: translate(key, 'vi'), en: translate(key, 'en') })
const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : null)

export function BuilderScreen({ value, onChange, semantic }: BuilderScreenProps) {
  const { t, label } = useI18n()
  const pages = value.pages ?? NO_PAGES
  const [pageId, setPageId] = useState(pages[0]?.id ?? '')
  const [selected, setSelected] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)

  const page = pages.find((p) => p.id === pageId) ?? pages[0]
  const cards = page?.cards ?? NO_CARDS
  const metrics = useMemo(() => semantic.metrics ?? [], [semantic.metrics])
  const dimensions = useMemo(() => semantic.dimensions ?? [], [semantic.dimensions])
  const defaults = { metric: metrics[0]?.id ?? '', dimension: '', text: both('builder.newText') }
  const shown = drag ? placeCard(cards, drag.id, drag.to) : cards
  const card = cards.find((c) => c.id === selected)
  const problems = useMemo(() => crossReferenceErrors({ schema_version: 1, semantic, dashboard: value } as ConfigBundle).filter((e) => e.startsWith('dashboard.')), [semantic, value])

  const setPages = (next: Page[]) => onChange({ ...value, pages: next })
  const setCards = (next: DashboardCard[]) => page && setPages(pages.map((p) => (p.id === page.id ? { ...p, cards: next } : p)))
  const patch = (id: string, change: Partial<DashboardCard>, clear: (keyof DashboardCard)[] = []) =>
    setCards(cards.map((c) => (c.id === id ? Object.fromEntries(Object.entries({ ...c, ...change }).filter(([k]) => !clear.includes(k as keyof DashboardCard))) as unknown as DashboardCard : c)))
  const replace = (next: DashboardCard) => setCards(cards.map((c) => (c.id === next.id ? next : c)))

  // The drag lives in a ref so window listeners always see the latest cell; state only drives the preview
  const begin = (e: ReactPointerEvent, c: DashboardCard, mode: Drag['mode']) => {
    if (e.button !== 0 || !canvas.current) return
    e.preventDefault()
    e.stopPropagation()
    setSelected(c.id)
    const box = canvas.current
    const style = getComputedStyle(box)
    const row = px(style.gridAutoRows) || 1
    const gap = px(style.columnGap)
    const start = cellAt({ x: e.clientX, y: e.clientY }, box.getBoundingClientRect(), row, gap)
    const move = (ev: MouseEvent) => {
      const cell = cellAt({ x: ev.clientX, y: ev.clientY }, box.getBoundingClientRect(), row, gap)
      const to: Partial<Grid> = mode === 'move' ? { x: c.grid.x + cell.x - start.x, y: c.grid.y + cell.y - start.y } : { w: cell.x - c.grid.x + 1, h: cell.y - c.grid.y + 1 }
      dragRef.current = { id: c.id, mode, to }
      setDrag(dragRef.current)
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', cancel)
      const d = dragRef.current
      dragRef.current = null
      setDrag(null)
      if (d) setCards(placeCard(cards, d.id, d.to))
    }
    const cancel = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', cancel)
      dragRef.current = null
      setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', cancel)
  }
  // A drag in progress must not outlive the screen
  useEffect(() => () => { dragRef.current = null }, [])

  const key = (e: ReactKeyboardEvent, c: DashboardCard) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!step) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setSelected(c.id)
      }
      return
    }
    e.preventDefault()
    setSelected(c.id)
    const [dx = 0, dy = 0] = step
    setCards(placeCard(cards, c.id, e.shiftKey ? { w: c.grid.w + dx, h: c.grid.h + dy } : { x: c.grid.x + dx, y: c.grid.y + dy }))
  }

  const add = (type: CardType) => {
    const fresh = newCard(type, cards, defaults)
    setCards([...cards, fresh])
    setSelected(fresh.id)
    setAdding(false)
  }
  const dropPage = () => {
    if (!page) return
    const next = removePage(pages, page.id)
    setPages(next)
    setPageId(next[0]?.id ?? '')
    setSelected(null)
    setRemoving(false)
  }
  const addNewPage = () => {
    const n = pages.length + 1
    const next = addPage(pages, { vi: `${both('builder.newPage').vi} ${n}`, en: `${both('builder.newPage').en} ${n}` })
    setPages(next)
    setPageId(next.at(-1)?.id ?? '')
    setSelected(null)
  }

  const metricOptions: Option[] = metrics.map((m) => ({ value: m.id, label: label(m.label) }))
  const dimOptions: Option[] = [{ value: '', label: t('builder.none') }, ...dimensions.map((d) => ({ value: d.id, label: label(d.label) }))]
  const metricName = (id: string) => label(metrics.find((m) => m.id === id)?.label ?? { vi: id, en: id })

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('builder.title')}</h1>
          <p className="small muted sub">{t('builder.subtitle')}</p>
        </div>
        <div className="row">
          <Button onClick={() => { window.location.hash = '#dashboard' }}>{t('builder.preview')}</Button>
          <Button onClick={addNewPage}>{t('builder.addPage')}</Button>
          <Button variant="primary" disabled={!page} onClick={() => setAdding(true)}>{t('builder.addCard')}</Button>
        </div>
      </div>
      {problems.length > 0 ? (
        <Banner tone="warn">
          <b>{t('builder.problems')}</b>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Banner>
      ) : null}
      <div className="dash-tabs" role="tablist" aria-label={t('builder.pages')}>
        {pages.map((p) => (
          <Button key={p.id} size="sm" variant={p.id === page?.id ? 'default' : 'ghost'} role="tab" aria-selected={p.id === page?.id} onClick={() => { setPageId(p.id); setSelected(null) }}>
            {label(p.title)}
          </Button>
        ))}
      </div>
      <div className="split2">
        <div className="dash builder" ref={canvas} aria-label={t('builder.canvas')} onPointerDown={() => setSelected(null)}>
          {shown.length === 0 ? (
            <div className="empty" style={{ gridColumn: '1 / span 12', gridRow: '1 / span 4' }}>
              <b>{t('builder.noCards')}</b>
              <span className="small muted">{t('builder.noCardsHint')}</span>
            </div>
          ) : null}
          {shown.map((c) => {
            const names = [...(c.metrics ?? (c.metric ? [c.metric] : []))].map(metricName).join(', ')
            const title = c.title ? label(c.title) : names || t(`builder.type.${c.type}`)
            const on = c.id === selected
            return (
              <div
                key={c.id}
                role="group"
                tabIndex={0}
                aria-label={`${title} · ${t(`builder.type.${c.type}`)}`}
                aria-roledescription={t('builder.draggable')}
                aria-selected={on}
                className={`builder-card ${c.type === 'kpi' ? 'kpi' : 'card'}${on ? ' sel' : ''}${drag?.id === c.id ? ' moving' : ''}`}
                style={gridOf(c.grid)}
                onPointerDown={(e) => begin(e, c, 'move')}
                onKeyDown={(e) => key(e, c)}
                onFocus={() => setSelected(c.id)}
              >
                <span className="small muted">{t(`builder.type.${c.type}`)}{c.chart ? ` · ${t(`builder.chart.${c.chart}`)}` : ''}</span>
                <b className="h3">{title}</b>
                {c.type !== 'text' && names ? <span className="caption muted">{names}</span> : null}
                <span className="handle" role="presentation" data-resize onPointerDown={(e) => begin(e, c, 'resize')} />
              </div>
            )
          })}
        </div>
        <aside aria-label={t('builder.panel')} className="stack">
          {card ? (
            <CardPanel key={card.id} card={card} defaults={defaults} metrics={metricOptions} dims={dimOptions} onPatch={(p, clear) => patch(card.id, p, clear)} onPlace={(to) => setCards(placeCard(cards, card.id, to))} onReplace={replace} onRemove={() => { setCards(removeCard(cards, card.id)); setSelected(null) }} />
          ) : page ? (
            <Card title={t('builder.page')} subtitle={t('builder.pageHint')}>
              <div className="stack">
                {(['vi', 'en'] as const).map((l) => (
                  <TextField
                    key={l}
                    label={`${t('builder.name')} (${l.toUpperCase()})`}
                    value={page.title[l]}
                    error={page.title[l] === '' ? t('builder.required') : undefined}
                    onChange={(v) => setPages(pages.map((p) => (p.id === page.id ? { ...p, title: { ...p.title, [l]: v } } : p)))}
                  />
                ))}
                <Button variant="danger" disabled={pages.length <= 1} onClick={() => setRemoving(true)}>{t('builder.removePage')}</Button>
                {pages.length <= 1 ? <p className="caption muted">{t('builder.lastPage')}</p> : null}
              </div>
            </Card>
          ) : (
            <Banner tone="warn">{t('dash.noPages')}</Banner>
          )}
        </aside>
      </div>
      {adding ? (
        <Dialog title={t('builder.addCard')} onClose={() => setAdding(false)}>
          <div className="stack">
            {CARD_TYPES.map((type) => (
              <Button key={type} onClick={() => add(type)}>{t(`builder.type.${type}`)}</Button>
            ))}
            <Button variant="ghost" onClick={() => setAdding(false)}>{t('builder.cancel')}</Button>
          </div>
        </Dialog>
      ) : null}
      {removing && page ? (
        <Dialog title={t('builder.removePage')} onClose={() => setRemoving(false)}>
          <p className="small">{t('builder.removePageBody').replace('{name}', label(page.title)).replace('{n}', String(cards.length))}</p>
          <div className="row">
            <Button variant="danger" onClick={dropPage}>{t('builder.removePage')}</Button>
            <Button variant="ghost" onClick={() => setRemoving(false)}>{t('builder.cancel')}</Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}

function CardPanel({ card, defaults, metrics, dims, onPatch, onPlace, onReplace, onRemove }: { card: DashboardCard; defaults: { metric: string; dimension: string; text: { vi: string; en: string } }; metrics: Option[]; dims: Option[]; onPatch: (p: Partial<DashboardCard>, clear?: (keyof DashboardCard)[]) => void; onPlace: (to: Partial<Grid>) => void; onReplace: (c: DashboardCard) => void; onRemove: () => void }) {
  const { t } = useI18n()
  const ids = card.metrics ?? (card.metric ? [card.metric] : [])
  const nameOf = (id: string) => metrics.find((m) => m.value === id)?.label ?? id
  const byName = (names: string[]) => names.map((n) => metrics.find((m) => m.label === n)?.value ?? n)
  const metricMulti = (lbl: string, current: string[], set: (v: string[]) => void) => <MultiSelect label={lbl} options={metrics.map((m) => m.label)} value={current.map(nameOf)} onChange={(v) => set(byName(v))} />
  const typeOptions: Option[] = CARD_TYPES.map((x) => ({ value: x, label: t(`builder.type.${x}`) }))
  const grid: [keyof Grid, string][] = [['x', 'builder.col'], ['y', 'builder.row'], ['w', 'builder.width'], ['h', 'builder.height']]
  return (
    <Card title={t('builder.card')} subtitle={t(`builder.type.${card.type}`)} actions={<Button size="sm" variant="ghost" onClick={onRemove}>{t('builder.remove')}</Button>}>
      <div className="stack">
        {(['vi', 'en'] as const).map((l) => {
          const cur = card.title ?? { vi: '', en: '' }
          // One language filled and the other empty cannot be saved (labels are always both): say which one is missing
          const half = (cur.vi === '') !== (cur.en === '') && cur[l] === ''
          return (
            <TextField
              key={l}
              label={`${t('builder.name')} (${l.toUpperCase()})`}
              value={cur[l]}
              error={half ? t('builder.bothLanguages') : undefined}
              onChange={(v) => {
                const next = { ...cur, [l]: v }
                if (next.vi === '' && next.en === '') onPatch({}, ['title'])
                else onPatch({ title: next })
              }}
            />
          )
        })}
        <Dropdown label={t('builder.cardType')} value={card.type} options={typeOptions} onChange={(v) => onReplace(setType(card, v as CardType, defaults))} />
        {card.type === 'kpi' ? (
          <>
            <Dropdown label={t('builder.metric')} value={card.metric ?? ''} options={metrics} onChange={(v) => onPatch({ metric: v })} />
            <Dropdown
              label={t('dash.compare')}
              value={card.comparison ?? 'sply'}
              options={(['sply', 'previous', 'none'] as const).map((c) => ({ value: c, label: t(`dash.cmp.${c}`) }))}
              onChange={(v) => onPatch({ comparison: v as NonNullable<DashboardCard['comparison']> })}
            />
            <Checkbox checked={card.sparkline ?? true} onChange={(v) => onPatch({ sparkline: v })}>{t('builder.sparkline')}</Checkbox>
          </>
        ) : null}
        {card.type === 'chart' ? (
          <Dropdown label={t('builder.chartType')} value={card.chart ?? 'bar'} options={CHART_TYPES.map((c) => ({ value: c, label: t(`builder.chart.${c}`) }))} onChange={(v) => onPatch({ chart: v as NonNullable<DashboardCard['chart']> })} />
        ) : null}
        {card.type === 'chart' || card.type === 'table' ? (
          <>
            {metricMulti(t('builder.metrics'), ids, (v) => onPatch({ metrics: v }))}
            {card.chart === 'combo' ? metricMulti(t('builder.secondary'), card.secondary ?? [], (v) => onPatch({ secondary: v })) : null}
            <Dropdown label={t('builder.dimension')} value={card.dimension ?? ''} options={dims} onChange={(v) => (v ? onPatch({ dimension: v }) : onPatch({}, ['dimension']))} />
            {card.type === 'chart' && card.chart !== 'donut' ? <Dropdown label={t('builder.series')} value={card.series ?? ''} options={dims} onChange={(v) => (v ? onPatch({ series: v }) : onPatch({}, ['series']))} /> : null}
            {!card.dimension ? (
              <Dropdown label={t('builder.grain')} value={card.grain ?? 'month'} options={(['month', 'quarter', 'year'] as const).map((g) => ({ value: g, label: t(`builder.grain.${g}`) }))} onChange={(v) => onPatch({ grain: v as NonNullable<DashboardCard['grain']> })} />
            ) : (
              <>
                <Dropdown label={t('builder.sort')} value={card.sort ?? 'dimension'} options={(['dimension', 'value_desc', 'value_asc'] as const).map((s) => ({ value: s, label: t(`builder.sort.${s}`) }))} onChange={(v) => onPatch({ sort: v as NonNullable<DashboardCard['sort']> })} />
                <TextField label={t('builder.topN')} value={card.top_n ? String(card.top_n) : ''} placeholder={t('builder.all')} onChange={(v) => (whole(v) ? onPatch({ top_n: Number(v) }) : onPatch({}, ['top_n']))} />
              </>
            )}
          </>
        ) : null}
        {card.type === 'text' ? (
          <>
            <AreaField label={`${t('builder.text')} (VI)`} value={card.text?.vi ?? ''} onChange={(v) => onPatch({ text: { vi: v, en: card.text?.en ?? '' } })} />
            <AreaField label={`${t('builder.text')} (EN)`} value={card.text?.en ?? ''} onChange={(v) => onPatch({ text: { vi: card.text?.vi ?? '', en: v } })} />
          </>
        ) : null}
        <div className="grid-2">
          {grid.map(([k, name]) => {
            // Column and row are shown from 1 like the CSS grid and the legacy screens
            const off = k === 'x' || k === 'y' ? 1 : 0
            return <TextField key={k} label={t(name)} value={String(card.grid[k] + off)} onChange={(v) => { const n = whole(v); if (n !== null) onPlace({ [k]: Math.max(k === 'w' || k === 'h' ? 1 : 0, n - off) }) }} />
          })}
        </div>
        <p className="caption muted">{t('builder.keys')}</p>
      </div>
    </Card>
  )
}
