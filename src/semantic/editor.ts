// Pure helpers behind the metric editor (T2.7): new metrics, edits, problems and the "Copy context for AI" text.
import type { Aggregation, Metric, SemanticConfig } from '../config/types'
import { metricRuleErrors } from './rules'

const SLUG = /^[a-z0-9][a-z0-9_-]*$/

export const AGGREGATIONS: readonly Aggregation[] = ['count', 'count_distinct', 'sum', 'avg', 'min', 'max', 'median', 'ratio']

export function freeMetricId(metrics: readonly Metric[]): string {
  const taken = new Set(metrics.map((m) => m.id))
  let n = metrics.length + 1
  while (taken.has(`metric_${n}`)) n += 1
  return `metric_${n}`
}

export function newMetric(id: string, label: string, tier: 1 | 2, datasetId: string): Metric {
  const base = { id, label: { vi: label, en: label }, time_behaviour: 'flow' as const, higher_is_better: true, format: { kind: 'number' as const } }
  return tier === 1 ? { ...base, tier, form: { dataset: datasetId, aggregation: 'count' } } : { ...base, tier, expression: '' }
}

/** Switching tier keeps the id, label and format and drops what the other tier owns. */
export function withTier(m: Metric, tier: 1 | 2, datasetId: string): Metric {
  if (m.tier === tier) return m
  const rest = { id: m.id, label: m.label, time_behaviour: m.time_behaviour, higher_is_better: m.higher_is_better, format: m.format, ...(m.thresholds === undefined ? {} : { thresholds: m.thresholds }) }
  return tier === 1 ? { ...rest, tier, form: { dataset: datasetId, aggregation: 'count' } } : { ...rest, tier, expression: '' }
}

/** Switching to ratio drops dataset and column; switching away drops numerator and denominator. */
export function withAggregation(m: Metric, aggregation: Aggregation, datasetId: string): Metric {
  const form = m.form ?? { aggregation }
  if (aggregation === 'ratio') return { ...m, form: { aggregation, numerator: form.numerator ?? '', denominator: form.denominator ?? '' } }
  return { ...m, form: { aggregation, dataset: form.dataset ?? datasetId, ...(form.column === undefined ? {} : { column: form.column }), ...(form.filters === undefined ? {} : { filters: form.filters }) } }
}

/** A problem as a message key plus values for `{0}`, `{1}`; the screen translates it. */
export interface Problem {
  key: string
  args: string[]
}
const prob = (key: string, ...args: string[]): Problem => ({ key, args })

/** Everything wrong with one metric that can be seen without running SQL. */
export function metricProblems(m: Metric, all: readonly Metric[], semantic: SemanticConfig): Problem[] {
  const out: Problem[] = []
  if (!SLUG.test(m.id)) out.push(prob('problem.slug', m.id))
  if (m.label.vi.trim() === '' || m.label.en.trim() === '') out.push(prob('problem.label'))
  const datasets = new Set((semantic.datasets ?? []).map((d) => d.id))
  const known = new Set(all.map((x) => x.id))
  if (m.tier === 1) {
    const f = m.form
    if (!f) out.push(prob('problem.noForm'))
    else if (f.aggregation === 'ratio') {
      for (const [k, v] of [['numerator', f.numerator], ['denominator', f.denominator]] as const) {
        if (!v) out.push(prob('problem.required', k))
        else if (!known.has(v)) out.push(prob('problem.notMetric', k, v))
        else if (v === m.id) out.push(prob('problem.self', k))
      }
    } else {
      if (!f.dataset || !datasets.has(f.dataset)) out.push(prob('problem.dataset', f.dataset ?? ''))
      if (f.aggregation !== 'count' && !f.column) out.push(prob('problem.column', f.aggregation))
    }
  } else if ((m.expression ?? '').trim() === '') out.push(prob('problem.expression'))
  for (const e of metricRuleErrors(all)) if (e.includes(`.${m.id}:`) || e.includes(`"${m.id}"`)) out.push(prob('problem.raw', e))
  return out
}

/** Replaces `{0}`, `{1}` in a translated text. */
export const fill = (text: string, args: readonly string[]) => text.replace(/\{(\d+)\}/g, (_, i: string) => args[Number(i)] ?? '')

const lbl = (l: { vi: string; en: string }) => `${l.en} / ${l.vi}`

/** Plain text for pasting into an AI chat: what the config contains and the rules a formula must follow. */
export function aiContext(semantic: SemanticConfig, metric?: Metric): string {
  const lines: string[] = [
    'You help edit one metric of an HR analytics tool. Reply with SQL or a JSON metric object only.',
    '',
    'Rules for tier 2 (SQL expression):',
    '- One scalar expression, evaluated per month (and per group when dimensions are in the query).',
    '- Another metric is {{metric_id}}; the same metric one calendar month earlier is {{metric_id:prev}} (NULL when that month is not loaded).',
    '- A dimension value is [[dimension_id]].',
    '- No statements, no subqueries over tables, no file or network functions. Division: guard with NULLIF.',
    '- NULL means "month not loaded". Count and sum give 0 inside a loaded month. A zero denominator gives 0 in ratios.',
    '- time_behaviour: flow (sum over the window), stock (last month with data), rate (annualised ratio of two metrics), average (sum of numerator / sum of denominator).',
    '- rate and average must be tier 1 ratios (aggregation "ratio" with numerator and denominator).',
    '',
    'Datasets (name: columns are in the data, ask the user if you need them):',
    ...(semantic.datasets ?? []).map((d) => `- ${d.id} (${lbl(d.label)})${d.period_column === null ? ' timeless' : ` period column: ${d.period_column ?? 'period'}`}`),
    '',
    'Dimensions:',
    ...(semantic.dimensions ?? []).map((d) => `- ${d.id} (${lbl(d.label)}) on dataset ${d.dataset}`),
    '',
    'Metrics:',
    ...(semantic.metrics ?? []).map((m) => `- ${m.id} [tier ${m.tier}, ${m.time_behaviour}] ${lbl(m.label)}${m.expression ? `: ${m.expression}` : m.form ? `: ${JSON.stringify(m.form)}` : ''}`),
  ]
  if (metric) lines.push('', 'Metric being edited:', JSON.stringify(metric, null, 2))
  return lines.join('\n')
}
