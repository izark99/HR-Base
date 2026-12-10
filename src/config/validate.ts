// Shared by the browser and Cloudflare Functions: no DOM, no Node APIs, no runtime code generation.
import * as v from './validators.gen.js'
import type { SchemaError } from './validators.gen.js'
import type { ConfigBundle } from './types'
import { pipelineErrors } from '../pipeline/registry'
import { expressionRefs, metricRuleErrors } from '../semantic/rules'

export const CURRENT_SCHEMA_VERSION = 1

const fmt = (e: SchemaError) => `${e.instancePath || '/'}: ${e.message ?? e.keyword}${e.keyword === 'additionalProperties' ? ` (${String(e.params.additionalProperty)})` : ''}`

function dupIds(list: { id: string }[] | undefined, where: string, errors: string[]) {
  const seen = new Set<string>()
  for (const x of list ?? []) {
    if (seen.has(x.id)) errors.push(`${where}: duplicate id "${x.id}"`)
    seen.add(x.id)
  }
}

/** Rule 2 cross references (SQL dry-run comes later, with the SQL sandbox). */
export function crossReferenceErrors(b: ConfigBundle): string[] {
  const errors: string[] = []
  const sem = b.semantic ?? {}
  dupIds(b.pipeline?.sources, 'pipeline.sources', errors)
  errors.push(...pipelineErrors(b.pipeline?.sources, new Set((sem.lookups ?? []).map((l) => l.id))))
  dupIds(sem.datasets, 'semantic.datasets', errors)
  dupIds(sem.dimensions, 'semantic.dimensions', errors)
  dupIds(sem.metrics, 'semantic.metrics', errors)
  dupIds(sem.data_quality, 'semantic.data_quality', errors)
  dupIds(sem.lookups, 'semantic.lookups', errors)
  dupIds(b.report?.sheets, 'report.sheets', errors)
  dupIds(b.dashboard?.pages, 'dashboard.pages', errors)
  dupIds(b.dashboard?.filters, 'dashboard.filters', errors)
  for (const s of b.report?.sheets ?? []) dupIds(s.blocks, `report.sheets.${s.id}.blocks`, errors)
  for (const p of b.dashboard?.pages ?? []) dupIds(p.cards, `dashboard.pages.${p.id}.cards`, errors)

  const datasets = new Set((sem.datasets ?? []).map((d) => d.id))
  const dims = new Set((sem.dimensions ?? []).map((d) => d.id))
  const metrics = new Set((sem.metrics ?? []).map((m) => m.id))
  const need = (set: Set<string>, id: string | undefined, kind: string, where: string) => {
    if (id !== undefined && !set.has(id)) errors.push(`${where}: unknown ${kind} "${id}"`)
  }

  for (const d of sem.dimensions ?? []) need(datasets, d.dataset, 'dataset', `semantic.dimensions.${d.id}`)
  for (const m of sem.metrics ?? []) {
    const where = `semantic.metrics.${m.id}`
    need(datasets, m.form?.dataset, 'dataset', where)
    need(metrics, m.form?.numerator, 'metric', where)
    need(metrics, m.form?.denominator, 'metric', where)
    const refs = expressionRefs(m.expression ?? '')
    for (const r of refs.metrics) need(metrics, r.metric, 'metric', where)
    for (const ref of refs.dims) need(dims, ref, 'dimension', where)
  }
  errors.push(...metricRuleErrors(sem.metrics))
  const checkSheets = (sheets: NonNullable<ConfigBundle['report']>['sheets'], path: string) => {
    for (const s of sheets ?? [])
      for (const blk of s.blocks ?? []) {
        const where = `${path}.${s.id}.blocks.${blk.id}`
        for (const m of blk.metrics ?? []) need(metrics, m, 'metric', where)
        need(dims, blk.dimension, 'dimension', where)
        need(metrics, blk.period_metric, 'metric', where)
        for (const d of blk.dimensions ?? []) need(dims, d.id, 'dimension', where)
        for (const c of blk.columns ?? []) need(metrics, c.metric, 'metric', where)
        for (const i of blk.items ?? []) need(metrics, i.metric, 'metric', where)
      }
  }
  checkSheets(b.report?.sheets, 'report.sheets')
  // compare and trend need the dashboard's as-of month; a yearly report has none, so every Tool run would fail on them
  for (const s of b.report?.sheets ?? [])
    for (const blk of s.blocks ?? [])
      if (blk.layout === 'compare' || blk.layout === 'trend') errors.push(`report.sheets.${s.id}.blocks.${blk.id}: a ${blk.layout} table is only for dashboard.export (the yearly report has no as-of month)`)
  checkSheets(b.dashboard?.export?.sheets, 'dashboard.export.sheets')
  dupIds(b.dashboard?.export?.sheets, 'dashboard.export.sheets', errors)
  for (const s of b.dashboard?.export?.sheets ?? []) dupIds(s.blocks, `dashboard.export.sheets.${s.id}.blocks`, errors)
  for (const f of b.dashboard?.filters ?? []) need(dims, f.dimension, 'dimension', `dashboard.filters.${f.id}`)
  for (const p of b.dashboard?.pages ?? [])
    for (const c of p.cards ?? []) {
      const where = `dashboard.pages.${p.id}.cards.${c.id}`
      need(metrics, c.metric, 'metric', where)
      for (const m of c.metrics ?? []) need(metrics, m, 'metric', where)
      need(dims, c.dimension, 'dimension', where)
      need(dims, c.series, 'dimension', where)
      for (const m of c.secondary ?? []) need(metrics, m, 'metric', where)
      cardRules(c, where, b, errors)
    }
  return errors
}

/** Rules a card must meet to draw anything (DESIGN "Chart card", SPEC "Feature catalog"). */
function cardRules(c: NonNullable<NonNullable<ConfigBundle['dashboard']>['pages']>[number]['cards'] extends (infer C)[] | undefined ? C : never, where: string, b: ConfigBundle, errors: string[]): void {
  const primary = c.metrics && c.metrics.length > 0 ? c.metrics : c.metric ? [c.metric] : []
  if (c.type !== 'text' && primary.length === 0) errors.push(`${where}: a ${c.type} card needs a metric`)
  if (c.chart === 'combo') {
    if ((c.secondary ?? []).length === 0) errors.push(`${where}: a combo chart needs secondary metrics for the right axis`)
  }
  if (c.chart === 'donut') {
    if (primary.length !== 1) errors.push(`${where}: a donut chart needs exactly one metric`)
    if (!c.dimension) errors.push(`${where}: a donut chart needs a dimension`)
  }
  // A dimension is a column of one dataset, so it can only split metrics that read that dataset
  const datasetOf = (id: string) => b.semantic?.metrics?.find((m) => m.id === id)?.form?.dataset
  for (const dimId of [c.dimension, c.series]) {
    const dim = b.semantic?.dimensions?.find((d) => d.id === dimId)
    if (!dim) continue
    for (const m of [...primary, ...(c.secondary ?? [])]) {
      const ds = datasetOf(m)
      if (ds && ds !== dim.dataset) errors.push(`${where}: dimension "${dim.id}" belongs to dataset "${dim.dataset}" but metric "${m}" reads dataset "${ds}"`)
    }
  }
}

/** Schema check plus cross references. Returns a list of readable errors; empty means valid. */
export function validateConfigBundle(input: unknown): string[] {
  if (!v.bundle(input)) return (v.bundle.errors ?? []).map(fmt)
  return crossReferenceErrors(input as ConfigBundle)
}
