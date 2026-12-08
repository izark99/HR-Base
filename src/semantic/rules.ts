// Pure rules for metrics (T2.3): references, shape of the form, time behaviour and cycles. No DuckDB here, so the
// same checks run in the Functions that publish a config and in the browser.
import type { Metric } from '../config/types'

export interface MetricRef {
  metric: string
  /** `{{id:prev}}`: the value in the month before (NULL when that month is not loaded). */
  prev: boolean
}

const METRIC_REF = /\{\{\s*([a-z0-9_-]+)\s*(:prev)?\s*\}\}/g
const DIM_REF = /\[\[\s*([a-z0-9_-]+)\s*\]\]/g

export function expressionRefs(expression: string): { metrics: MetricRef[]; dims: string[] } {
  return {
    metrics: [...expression.matchAll(METRIC_REF)].map((m) => ({ metric: m[1] ?? '', prev: m[2] !== undefined })),
    dims: [...expression.matchAll(DIM_REF)].map((m) => m[1] ?? ''),
  }
}

/** The metrics this metric needs. A ratio needs its numerator and denominator. */
export function metricRefs(m: Metric): MetricRef[] {
  if (m.form?.aggregation === 'ratio') {
    return [m.form.numerator, m.form.denominator].filter((x): x is string => x !== undefined).map((metric) => ({ metric, prev: false }))
  }
  return expressionRefs(m.expression ?? '').metrics
}

const NEEDS_COLUMN = new Set(['count_distinct', 'sum', 'avg', 'min', 'max', 'median'])

function shapeErrors(m: Metric, where: string): string[] {
  const errors: string[] = []
  if (m.form !== undefined && m.expression !== undefined) errors.push(`${where}: use only one of form and expression`)
  else if (m.tier === 1 && m.form === undefined) errors.push(`${where}: a tier 1 metric needs a form`)
  else if (m.tier === 2 && m.expression === undefined) errors.push(`${where}: a tier 2 metric needs an expression`)
  const form = m.form
  if (form) {
    if (form.aggregation === 'ratio') {
      if (form.numerator === undefined || form.denominator === undefined) errors.push(`${where}: a ratio needs a numerator and a denominator`)
    } else {
      if (form.dataset === undefined) errors.push(`${where}: the form needs a dataset`)
      if (NEEDS_COLUMN.has(form.aggregation) && form.column === undefined) errors.push(`${where}: ${form.aggregation} needs a column`)
    }
    for (const f of form.filters ?? []) {
      const list = f.op === 'in' || f.op === 'not_in'
      const none = f.op === 'is_null' || f.op === 'not_null'
      if (list && !Array.isArray(f.value)) errors.push(`${where}: filter on "${f.column}" with ${f.op} needs a list of values`)
      else if (none && f.value !== undefined) errors.push(`${where}: filter on "${f.column}" with ${f.op} takes no value`)
      else if (!list && !none && (f.value === undefined || Array.isArray(f.value))) errors.push(`${where}: filter on "${f.column}" with ${f.op} needs a single value`)
    }
  }
  if ((m.time_behaviour === 'rate' || m.time_behaviour === 'average') && !(m.tier === 1 && form?.aggregation === 'ratio')) {
    errors.push(`${where}: time behaviour ${m.time_behaviour} needs a tier 1 ratio of two metrics`)
  }
  return errors
}

/** Finds every cycle once. A previous-month reference counts as a dependency. */
function cycleErrors(metrics: readonly Metric[]): string[] {
  const deps = new Map(metrics.map((m) => [m.id, [...new Set(metricRefs(m).map((r) => r.metric))].filter((id) => metrics.some((x) => x.id === id))]))
  const errors: string[] = []
  const done = new Set<string>()
  const reported = new Set<string>()
  const visit = (id: string, path: string[]) => {
    const at = path.indexOf(id)
    if (at >= 0) {
      const cycle = path.slice(at)
      const key = [...cycle].sort().join('|')
      if (!reported.has(key)) {
        reported.add(key)
        errors.push(`semantic.metrics.${cycle[0] ?? id}: cycle: ${[...cycle, id].join(' -> ')}`)
      }
      return
    }
    if (done.has(id)) return
    for (const next of deps.get(id) ?? []) visit(next, [...path, id])
    done.add(id)
  }
  for (const m of metrics) visit(m.id, [])
  return errors
}

export function metricRuleErrors(metrics: readonly Metric[] | undefined): string[] {
  const list = metrics ?? []
  return [...list.flatMap((m) => shapeErrors(m, `semantic.metrics.${m.id}`)), ...cycleErrors(list)]
}
