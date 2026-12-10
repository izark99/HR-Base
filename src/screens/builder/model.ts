import type { DashboardCard, DashboardConfig, Label } from '../../config/types'

export const COLUMNS = 12
type Grid = DashboardCard['grid']
type Page = NonNullable<DashboardConfig['pages']>[number]
export type CardType = DashboardCard['type']
export const CARD_TYPES: CardType[] = ['kpi', 'chart', 'table', 'text']
export const CHART_TYPES: NonNullable<DashboardCard['chart']>[] = ['bar', 'stacked', 'horizontal', 'line', 'area', 'combo', 'donut', 'heatmap']
/** What a new card of each type starts with: the grid size (columns x rows) and nothing else a user would not expect. */
const SIZE: Record<CardType, { w: number; h: number }> = { kpi: { w: 3, h: 3 }, chart: { w: 6, h: 5 }, table: { w: 6, h: 5 }, text: { w: 12, h: 2 } }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const touches = (a: Grid, b: Grid) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Moves and/or resizes one card, then settles the rest: a card the moved one lands on goes down just below it, and
 * whatever that pushes into goes down too. Cards never overlap afterwards. Unknown id or no change returns the input.
 */
export function placeCard(cards: DashboardCard[], id: string, to: Partial<Grid>): DashboardCard[] {
  const at = cards.find((c) => c.id === id)
  if (!at) return cards
  const w = clamp(Math.round(to.w ?? at.grid.w), 1, COLUMNS)
  const h = Math.max(1, Math.round(to.h ?? at.grid.h))
  const grid = { x: clamp(Math.round(to.x ?? at.grid.x), 0, COLUMNS - w), y: Math.max(0, Math.round(to.y ?? at.grid.y)), w, h }
  if (grid.x === at.grid.x && grid.y === at.grid.y && grid.w === at.grid.w && grid.h === at.grid.h) return cards
  const placed: DashboardCard[] = [{ ...at, grid }]
  // Others in reading order, so a card that is pushed pushes the ones below it in turn
  const rest = cards.filter((c) => c.id !== id).sort((a, b) => a.grid.y - b.grid.y || a.grid.x - b.grid.x)
  const settled = new Map<string, Grid>()
  for (const c of rest) {
    let g = c.grid
    for (let moved = true; moved; ) {
      moved = false
      for (const p of placed) if (touches(g, p.grid)) { g = { ...g, y: p.grid.y + p.grid.h }; moved = true }
    }
    settled.set(c.id, g)
    placed.push({ ...c, grid: g })
  }
  // Keep the original order of the list so the config diff stays small
  return cards.map((c) => (c.id === id ? { ...c, grid } : { ...c, grid: settled.get(c.id) ?? c.grid }))
}

/** The grid cell under a pointer. `rect` is the canvas box; the gap is the same on both axes. */
export function cellAt(p: { x: number; y: number }, rect: { left: number; top: number; width: number }, rowHeight: number, gap: number): { x: number; y: number } {
  const col = (rect.width - gap * (COLUMNS - 1)) / COLUMNS
  return { x: clamp(Math.floor((p.x - rect.left) / (col + gap)), 0, COLUMNS - 1), y: Math.max(0, Math.floor((p.y - rect.top) / (rowHeight + gap))) }
}

export function slugFor(text: string, taken: readonly string[]): string {
  const base = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

/** `text` is what a new note card says: the schema refuses an empty one, so a new card must start valid. */
type Defaults = { metric: string; dimension: string; text: Label }
/** Fields a type needs to be valid, taken from a card that may have had another type. */
function shape(type: CardType, from: DashboardCard | null, d: Defaults): Partial<DashboardCard> {
  const metric = from?.metric ?? from?.metrics?.[0] ?? d.metric
  const dimension = from?.dimension ?? d.dimension
  if (type === 'kpi') return { metric, comparison: from?.comparison ?? 'sply', sparkline: from?.sparkline ?? true }
  if (type === 'chart') return { chart: from?.chart ?? 'bar', metrics: from?.metrics ?? [metric], ...(dimension ? { dimension } : {}) }
  if (type === 'table') return { metrics: from?.metrics ?? [metric], ...(dimension ? { dimension } : {}) }
  return { text: from?.text && (from.text.vi || from.text.en) ? from.text : d.text }
}

export function newCard(type: CardType, existing: readonly DashboardCard[], d: Defaults): DashboardCard {
  const ids = existing.map((c) => c.id)
  let n = existing.length + 1
  while (ids.includes(`card-${n}`)) n++
  const y = existing.reduce((m, c) => Math.max(m, c.grid.y + c.grid.h), 0)
  return { id: `card-${n}`, type, ...shape(type, null, d), grid: { x: 0, y, ...SIZE[type] } }
}

/** Changes the type of a card and keeps what carries over: place, title, metric, dimension. */
export function setType(card: DashboardCard, type: CardType, d: Defaults): DashboardCard {
  const { id, title, grid } = card
  return { id, type, ...(title ? { title } : {}), ...shape(type, card, d), grid }
}

export const removeCard = (cards: DashboardCard[], id: string) => cards.filter((c) => c.id !== id)

export function addPage(pages: Page[], title: Label): Page[] {
  return [...pages, { id: slugFor(title.en || title.vi, pages.map((p) => p.id)), title, cards: [] }]
}
/** The last page stays: a dashboard with no page has nothing to show. */
export const removePage = (pages: Page[], id: string): Page[] => (pages.length <= 1 ? pages : pages.filter((p) => p.id !== id))
