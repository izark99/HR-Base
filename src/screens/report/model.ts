// Pure editing helpers of the report layout screen (T3.4): the screen only wires them to controls.
import type { Label, ReportBlock, ReportConfig, ReportValue, SemanticConfig } from '../../config/types'
import { validateConfigBundle } from '../../config/validate'
import type { Lang } from '../../i18n/i18n'
import { reportProblems } from '../../report/tables'

export type Sheet = NonNullable<ReportConfig['sheets']>[number]
export type BlockType = ReportBlock['type']
export type Layout = NonNullable<ReportBlock['layout']>

export const BLOCK_TYPES: readonly BlockType[] = ['summary_table', 'data_quality', 'kpi', 'title', 'notes']
export const LAYOUTS: readonly Layout[] = ['monthly', 'groups', 'items']

export function move<T>(list: readonly T[], at: number, dir: -1 | 1): T[] {
  const to = at + dir
  if (at < 0 || at >= list.length || to < 0 || to >= list.length) return [...list]
  const out = [...list]
  const [x] = out.splice(at, 1)
  out.splice(to, 0, x as T)
  return out
}

/** A lowercase slug (config object id) not used yet: prefix, prefix_2, prefix_3, ... */
export function freeId(prefix: string, used: readonly string[]): string {
  if (!used.includes(prefix)) return prefix
  for (let n = 2; ; n++) if (!used.includes(`${prefix}_${n}`)) return `${prefix}_${n}`
}

export const blockIds = (report: ReportConfig): string[] => (report.sheets ?? []).flatMap((s) => (s.blocks ?? []).map((b) => b.id))
export const tableNames = (report: ReportConfig): string[] => (report.sheets ?? []).flatMap((s) => (s.blocks ?? []).flatMap((b) => (b.table ? [b.table] : [])))

export function newSheet(report: ReportConfig, title: Label): Sheet {
  return { id: freeId('sheet', (report.sheets ?? []).map((s) => s.id)), title, blocks: [] }
}

export interface Defaults {
  metric: string
  dimension: string
}

const COLUMN: Label = { vi: 'Cột', en: 'Column' }

export function newBlock(report: ReportConfig, type: BlockType, labels: { title: Label; column: Label; period: Label }, d: Defaults): ReportBlock {
  const id = freeId(type === 'summary_table' ? 'table' : type, blockIds(report))
  const table = freeId(type === 'data_quality' ? 'tbl_data_quality' : 'tbl_new', tableNames(report))
  if (type === 'data_quality') return { id, type, table }
  if (type === 'title' || type === 'notes') return { id, type, text: labels.title }
  if (type === 'kpi') return { id, type, items: [{ label: labels.column, metric: d.metric, value: 'last' }] }
  return { id, type, table, layout: 'monthly', period_metric: d.metric, first_label: labels.period, columns: [{ label: labels.column, metric: d.metric, value: 'month' }] }
}

/** Switches the layout of a summary table, carrying its metrics over and filling what the new layout requires. */
export function withLayout(b: ReportBlock, layout: Layout, d: Defaults, labels: { period: Label; value: Label }): ReportBlock {
  const { columns, items, dimensions, period_metric, first_label, value_label, ...rest } = b
  const metrics = (columns?.map((c) => ({ label: c.label, metric: c.metric })) ?? items?.map((i) => ({ label: i.label, metric: i.metric })) ?? []).slice()
  const list = metrics.length > 0 ? metrics : [{ label: COLUMN, metric: d.metric }]
  const first = list[0]?.metric ?? d.metric
  const out: ReportBlock = { ...rest, layout }
  if (layout === 'items') return { ...out, first_label: first_label ?? labels.period, value_label: value_label ?? labels.value, items: list.map((m) => ({ ...m, value: 'last' as const })) }
  if (layout === 'monthly') return { ...out, period_metric: period_metric ?? first, first_label: first_label ?? labels.period, columns: list.map((m) => ({ ...m, value: 'month' as const })) }
  return {
    ...out,
    period_metric: period_metric ?? first,
    dimensions: dimensions?.length ? dimensions : [{ id: d.dimension, label: { vi: 'Nhóm', en: 'Group' } }],
    columns: list.map((m) => ({ ...m, value: 'last' as const })),
  }
}

/** Values a column may take in a layout. */
export const valuesFor = (layout: Layout | undefined): ReportValue[] => (layout === 'monthly' ? ['month'] : layout === 'groups' ? ['last', 'window'] : ['last', 'window'])

export function sheetSummary(sheet: Sheet): { tables: number; other: number } {
  const blocks = sheet.blocks ?? []
  const tables = blocks.filter((b) => b.type === 'summary_table' || b.type === 'data_quality').length
  return { tables, other: blocks.length - tables }
}

/** Every problem that stops the report from being used: the schema and references, plus the sheet and table rules. */
export function allProblems(report: ReportConfig, semantic: SemanticConfig, lang: Lang): string[] {
  const shape = validateConfigBundle({ schema_version: 1, semantic, report })
  return [...new Set([...shape, ...reportProblems(report, lang)])]
}
