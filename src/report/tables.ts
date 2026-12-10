// Evaluates the report config (summary sheets) into plain tables. It uses the same monthly series and windows as the
// dashboard (src/semantic), so the Tool's report and the dashboard cannot disagree about a number.
import type { Metric, ReportBlock, ReportConfig, SemanticConfig } from '../config/types'
import { resolveLabel, type Lang } from '../i18n/i18n'
import type { SqlEngine } from '../pipeline/sql'
import { dimColumn, metricColumn, runMonthly } from '../semantic/metrics'
import { runDataQuality } from '../semantic/quality'
import { compareValues, compareWindow, groupSeries, monthsOfWindow, trendWindows, windowValue, type ByPeriod, type Compare, type View } from '../semantic/windows'

export type Cell = string | number | null
export type CellFormat = Metric['format'] | { kind: 'text' }
export interface RenderedTable {
  kind: 'table'
  /** Excel table name. */
  name: string
  headers: string[]
  rows: Cell[][]
  /** One format per cell, same shape as `rows`. */
  formats: CellFormat[][]
}
export type RenderedBlock =
  | RenderedTable
  | { kind: 'title'; text: string }
  | { kind: 'notes'; text: string }
  | { kind: 'kpi'; items: { label: string; value: Cell; format: CellFormat }[] }
export interface RenderedSheet {
  id: string
  name: string
  blocks: RenderedBlock[]
}

export class ReportConfigError extends Error {}

const TEXT: CellFormat = { kind: 'text' }
const asCell = (v: unknown): Cell => (typeof v === 'number' || typeof v === 'string' ? v : null)
const DQ_HEADERS: Record<Lang, string[]> = { en: ['Check', 'Status', 'Count'], vi: ['Kiểm tra', 'Trạng thái', 'Số lượng'] }

// Excel refuses a table named like a cell (A1, XFD1048576) or an R1C1 reference (R, C, R1C1, RC, R12)
const looksLikeReference = (name: string): boolean => /^[a-z]{1,3}\d+$/i.test(name) || /^[rc]$/i.test(name) || /^r\d*c\d*$/i.test(name) || /^[rc]\d+$/i.test(name)

/** The header row of a summary table in a language: what the sheet will carry as column names. */
function headersOf(b: ReportBlock, lang: Lang): string[] {
  const text = (l: { vi: string; en: string } | undefined) => (l ? resolveLabel(l, lang).trim() : '')
  if (b.layout === 'items') return [text(b.first_label), text(b.value_label)]
  if (b.layout === 'compare') return [text(b.first_label), ...[0, 1, 2, 3].map((i) => text(b.labels?.[i]))]
  if (b.layout === 'trend') return [text(b.first_label), text(b.labels?.[0]), text(b.labels?.[1]), ...(b.columns ?? []).map((c) => text(c.label))]
  if (b.layout === 'groups') return [...(b.dimensions ?? []).map((d) => text(d.label)), ...(b.columns ?? []).map((c) => text(c.label))]
  return [text(b.first_label), ...(b.columns ?? []).map((c) => text(c.label))]
}

/** An Excel table needs a name in every header cell and no two names equal when case is ignored. */
function headerProblems(b: ReportBlock, lang: Lang): string[] {
  if (!b.layout) return []
  const headers = headersOf(b, lang)
  const out: string[] = []
  headers.forEach((h, i) => h === '' && out.push(`Block ${b.id}: header ${i + 1} is empty in the report language "${lang}"`))
  const seen = new Set<string>()
  for (const h of headers) {
    if (h === '') continue
    if (seen.has(h.toLowerCase())) out.push(`Block ${b.id}: the header "${h}" appears twice (Excel ignores case)`)
    seen.add(h.toLowerCase())
  }
  return out
}

/** Problems of the report config that need the semantic config (the sheet name rules of Excel, missing parts). */
export function reportProblems(report: ReportConfig, lang: Lang): string[] {
  const out: string[] = []
  const names = new Set<string>()
  const tables = new Set<string>()
  for (const s of report.sheets ?? []) {
    const name = resolveLabel(s.title, lang)
    if (name.length > 31 || /[[\]:*?/\\]/.test(name)) out.push(`Sheet "${name}": a sheet name has at most 31 characters and none of [ ] : * ? / \\`)
    if (names.has(name.toLowerCase())) out.push(`Sheet name "${name}" is used twice`)
    names.add(name.toLowerCase())
    if (['data_hc', 'data_pay', 'meta', 'readme'].includes(name.toLowerCase())) out.push(`Sheet name "${name}" is reserved`)
    for (const b of s.blocks ?? []) {
      if (b.type === 'summary_table' || b.type === 'data_quality') {
        if (!b.table) out.push(`Block ${b.id}: a table needs a table name`)
        else if (tables.has(b.table.toLowerCase()) || /^tbl_(data_hc|data_pay|meta)$/i.test(b.table)) out.push(`Block ${b.id}: table name "${b.table}" is used twice or reserved`)
        else if (looksLikeReference(b.table)) out.push(`Block ${b.id}: table name "${b.table}" reads as a cell reference in Excel; use a name like tbl_${b.table.toLowerCase()}`)
        else tables.add(b.table.toLowerCase())
      }
      if (b.type === 'summary_table') {
        if (!b.layout) out.push(`Block ${b.id}: a summary table needs a layout`)
        if (b.layout === 'monthly' && (!b.period_metric || !(b.columns?.length ?? 0))) out.push(`Block ${b.id}: a monthly table needs period_metric and columns`)
        if (b.layout === 'groups' && (!(b.dimensions?.length ?? 0) || !(b.columns?.length ?? 0))) out.push(`Block ${b.id}: a groups table needs dimensions and columns`)
        if ((b.layout === 'items' || b.layout === 'compare') && !(b.items?.length ?? 0)) out.push(`Block ${b.id}: an ${b.layout} table needs items`)
        if (b.layout === 'trend' && !(b.columns?.length ?? 0)) out.push(`Block ${b.id}: a trend table needs columns`)
        if (b.layout === 'trend' && (!b.window_labels || (b.labels?.length ?? 0) < 2)) out.push(`Block ${b.id}: a trend table needs labels (Months, Window) and window_labels`)
        if (b.layout === 'compare' && (b.labels?.length ?? 0) < 4) out.push(`Block ${b.id}: a compare table needs four labels`)
        out.push(...headerProblems(b, lang))
      }
    }
  }
  return out
}

export interface RenderOptions {
  lang: Lang
  /** Base tables the data-quality rules may read (the datasets of the semantic layer). */
  tables: readonly string[]
  /** The time controls of the dashboard export; compare and trend blocks need them. */
  time?: { asOf: string; view: View; compare: Compare }
}

function metricIds(report: ReportConfig): string[] {
  const ids = new Set<string>()
  for (const s of report.sheets ?? [])
    for (const b of s.blocks ?? []) {
      if (b.layout === 'groups') continue
      if (b.period_metric) ids.add(b.period_metric)
      for (const c of b.columns ?? []) ids.add(c.metric)
      for (const i of b.items ?? []) ids.add(i.metric)
    }
  return [...ids]
}

/** The summary sheets of one year, from the semantic layer over that year's data only (R26). */
export async function renderReport(sql: SqlEngine, semantic: SemanticConfig, report: ReportConfig, opts: RenderOptions): Promise<RenderedSheet[]> {
  const { lang } = opts
  const problems = reportProblems(report, lang)
  if (problems.length > 0) throw new ReportConfigError(problems.join('\n'))
  if (!opts.time)
    for (const s of report.sheets ?? [])
      for (const b of s.blocks ?? []) if (b.layout === 'compare' || b.layout === 'trend') throw new ReportConfigError(`Block ${b.id}: a ${b.layout} table needs the time controls (dashboard export only)`)
  const all = new Map((semantic.metrics ?? []).map((m) => [m.id, m]))
  const metric = (id: string): Metric => {
    const m = all.get(id)
    if (!m) throw new ReportConfigError(`Metric "${id}" is not in the config`)
    return m
  }
  const label = (l: { vi: string; en: string }) => resolveLabel(l, lang)

  // The monthly series of every metric the report uses, computed once (R28/R29: compute first, window afterwards)
  const ids = metricIds(report)
  const monthly = ids.length > 0 ? await runMonthly(sql, semantic, { metrics: ids, lang }) : { rows: [] }
  const byPeriod: ByPeriod = groupSeries(monthly.rows, [])[0]?.byPeriod ?? new Map()
  const periods = [...byPeriod.keys()].sort()
  const val = (p: string, id: string) => byPeriod.get(p)?.[id] ?? null
  const withData = (id: string) => periods.filter((p) => val(p, id) !== null)
  const last = (id: string) => withData(id).at(-1) ?? ''
  const fmt = (id: string): CellFormat => metric(id).format

  const sheets: RenderedSheet[] = []
  for (const s of report.sheets ?? []) {
    const blocks: RenderedBlock[] = []
    for (const b of s.blocks ?? []) {
      const r = await renderBlock(b)
      if (r) blocks.push(r)
    }
    sheets.push({ id: s.id, name: label(s.title), blocks })
  }
  return sheets

  async function renderBlock(b: ReportBlock): Promise<RenderedBlock | null> {
    if (b.type === 'title') return { kind: 'title', text: b.text ? label(b.text).replaceAll('{as_of}', opts.time?.asOf ?? '') : '' }
    if (b.type === 'notes') return { kind: 'notes', text: b.text ? label(b.text) : '' }
    if (b.type === 'kpi') {
      const items = (b.items ?? []).map((i) => ({ label: label(i.label), value: itemValue(i.metric, i.value ?? 'last'), format: fmt(i.metric) }))
      return { kind: 'kpi', items }
    }
    if (b.type === 'data_quality') {
      const dq = await runDataQuality(sql, semantic, opts.tables, { sampleRows: 0 })
      const rows = dq.map((r): Cell[] => [r.id, r.status, r.count])
      return { kind: 'table', name: b.table ?? 'tbl_data_quality', headers: DQ_HEADERS[lang], rows, formats: rows.map(() => [TEXT, TEXT, { kind: 'number' }]) }
    }
    if (b.layout === 'compare' || b.layout === 'trend') return timeTable(b)
    if (b.layout === 'items') {
      const rows = (b.items ?? []).map((i): Cell[] => [label(i.label), itemValue(i.metric, i.value ?? 'last')])
      const formats = (b.items ?? []).map((i): CellFormat[] => [TEXT, fmt(i.metric)])
      return { kind: 'table', name: b.table ?? '', headers: [b.first_label ? label(b.first_label) : '', b.value_label ? label(b.value_label) : ''], rows, formats }
    }
    if (b.layout === 'monthly') {
      const cols = b.columns ?? []
      const rows = withData(b.period_metric ?? '').map((p): Cell[] => [p, ...cols.map((c) => val(p, c.metric))])
      return { kind: 'table', name: b.table ?? '', headers: [b.first_label ? label(b.first_label) : '', ...cols.map((c) => label(c.label))], rows, formats: rows.map(() => [TEXT, ...cols.map((c) => fmt(c.metric))]) }
    }
    return groups(b)
  }

  function timeTable(b: ReportBlock): RenderedTable {
    const time = opts.time
    if (!time) throw new ReportConfigError(`Block ${b.id}: a ${b.layout} table needs the time controls (dashboard export only)`)
    const headers = headersOf(b, lang)
    if (b.layout === 'compare') {
      // The block's own window and comparison win: the sheet is named after them (YTD vs same period last year)
      const view = b.view ?? time.view
      const mode = b.compare_to ?? time.compare
      const prior = compareWindow(view, time.asOf, mode === 'none' ? 'sply' : mode) ?? []
      const rows: Cell[][] = []
      const formats: CellFormat[][] = []
      for (const i of b.items ?? []) {
        const m = metric(i.metric)
        const cur = windowValue(m, all, byPeriod, monthsOfWindow(view, time.asOf))
        const c = compareValues(cur, windowValue(m, all, byPeriod, prior), m)
        rows.push([label(i.label), c.current, c.prior, c.change, c.changePct])
        formats.push([TEXT, m.format, m.format, m.format, { kind: 'percent', decimals: 2 }])
      }
      return { kind: 'table', name: b.table ?? '', headers, rows, formats }
    }
    const cols = b.columns ?? []
    const years = [...new Set(periods.map((p) => p.slice(0, 4)))]
    const none = { vi: '', en: '' }
    const rows: Cell[][] = []
    const formats: CellFormat[][] = []
    for (const w of trendWindows(b.view ?? time.view, time.asOf, years)) {
      const results = cols.map((c) => windowValue(metric(c.metric), all, byPeriod, w.periods))
      // The first column decides the months and whether the window is complete; a year without its data is not listed
      const lead = results[0]
      if (!lead || lead.months === 0) continue
      rows.push([w.year, lead.months, label(lead.complete ? (b.window_labels?.complete ?? none) : (b.window_labels?.partial ?? none)), ...results.map((r) => r.value)])
      formats.push([TEXT, { kind: 'number' }, TEXT, ...cols.map((c) => fmt(c.metric))])
    }
    return { kind: 'table', name: b.table ?? '', headers, rows, formats }
  }

  function itemValue(id: string, kind: 'last' | 'window'): Cell {
    return kind === 'last' ? val(last(id), id) : windowValue(metric(id), all, byPeriod, periods).value
  }

  async function groups(b: ReportBlock): Promise<RenderedTable> {
    const dims = b.dimensions ?? []
    const cols = b.columns ?? []
    const out = await runMonthly(sql, semantic, { metrics: cols.map((c) => c.metric), dims: dims.map((d) => d.id), lang })
    const atLast = cols.some((c) => c.value === 'last')
    if (atLast && cols.some((c) => c.value !== 'last')) throw new ReportConfigError(`Block ${b.id}: columns of one groups table must all be "last" or all "window"`)
    const dimCols = dims.map((d) => dimColumn(d.id))
    const dimCells = (r: Record<string, unknown>) => dimCols.map((c) => asCell(r[c]))
    const dated = out.rows.filter((r) => typeof r['period'] === 'string')
    const has = (r: Record<string, unknown>, id: string) => r[metricColumn(id)] !== null && r[metricColumn(id)] !== undefined
    let rows: Record<string, unknown>[]
    if (atLast) {
      // The last month of the period metric among this block's own rows, so the block needs no other block's series
      const pm = b.period_metric ?? cols[0]?.metric ?? ''
      const lastPeriod = dated.filter((r) => has(r, pm)).map((r) => String(r['period'])).sort().at(-1)
      rows = lastPeriod === undefined ? out.rows : out.rows.filter((r) => r['period'] === lastPeriod)
    } else {
      // Window: a metric that has months is windowed per group; a timeless metric (annual) has one row per group already
      const months = [...new Set(dated.map((r) => String(r['period'])))].sort()
      const timeless = new Map(out.rows.filter((r) => typeof r['period'] !== 'string').map((r) => [JSON.stringify(dimCols.map((c) => r[c] ?? null)), r]))
      rows = groupSeries(out.rows, dimCols).map((g) => {
        const row: Record<string, unknown> = { ...g.key }
        const flat = timeless.get(JSON.stringify(dimCols.map((c) => g.key[c] ?? null)))
        for (const c of cols) {
          const m = metric(c.metric)
          const dateds = dated.some((r) => has(r, c.metric))
          row[metricColumn(c.metric)] = dateds ? windowValue(m, all, g.byPeriod, months).value : (flat?.[metricColumn(c.metric)] ?? null)
        }
        return row
      })
    }
    const valCells = (r: Record<string, unknown> | undefined, zero: boolean) => cols.map((c) => (r ? asCell(r[metricColumn(c.metric)]) : zero ? 0 : null))
    let table: Cell[][]
    if (b.all_bins) {
      const first = dims[0]
      const bins = semantic.dimensions?.find((d) => d.id === first?.id)?.bins ?? []
      const got = new Map(rows.map((r) => [String(dimCells(r)[0]), r]))
      table = bins.map((bin) => [label(bin.label), ...valCells(got.get(label(bin.label)), true)])
    } else {
      table = rows.map((r) => [...dimCells(r), ...valCells(r, false)])
      if (b.skip_empty) table = table.filter((r) => r[0] !== null && Number(r[dims.length] ?? 0) > 0)
    }
    const formats = table.map((): CellFormat[] => [...dims.map(() => TEXT), ...cols.map((c) => fmt(c.metric))])
    return { kind: 'table', name: b.table ?? '', headers: [...dims.map((d) => label(d.label)), ...cols.map((c) => label(c.label))], rows: table, formats }
  }
}
