import { describe, expect, it } from 'vitest'
import type { Metric, SemanticConfig } from '../config/types'
import { aiContext, fill, freeMetricId, metricProblems, newMetric, withAggregation, withTier } from './editor'

const L = (s: string) => ({ vi: s, en: s })
const semantic: SemanticConfig = {
  datasets: [{ id: 'people', label: L('People'), table: 'hc' }],
  dimensions: [{ id: 'dept', label: L('Dept'), dataset: 'people', column: 'dept' }],
  metrics: [
    { ...newMetric('headcount', 'Headcount', 1, 'people'), time_behaviour: 'stock' },
    { ...newMetric('leavers', 'Leavers', 1, 'people') },
  ],
}
const all = semantic.metrics as Metric[]

describe('editor model', () => {
  it('picks a free id and builds both tiers', () => {
    expect(freeMetricId(all)).toBe('metric_3')
    expect(newMetric('x', 'X', 2, 'people')).toMatchObject({ tier: 2, expression: '' })
    expect(newMetric('x', 'X', 1, 'people').form).toEqual({ dataset: 'people', aggregation: 'count' })
  })
  it('switching tier drops what the other tier owns; same tier is a no-op', () => {
    const m = withTier(all[0] as Metric, 2, 'people')
    expect(m.form).toBeUndefined()
    expect(m.expression).toBe('')
    expect(withTier(m, 1, 'people').expression).toBeUndefined()
    expect(withTier(all[0] as Metric, 1, 'people')).toBe(all[0])
  })
  it('ratio drops dataset and column; leaving ratio drops numerator and denominator', () => {
    const r = withAggregation({ ...(all[0] as Metric), form: { dataset: 'people', aggregation: 'sum', column: 'c' } }, 'ratio', 'people')
    expect(r.form).toEqual({ aggregation: 'ratio', numerator: '', denominator: '' })
    expect(withAggregation({ ...r, form: { aggregation: 'ratio', numerator: 'a', denominator: 'b' } }, 'count', 'people').form).toEqual({ aggregation: 'count', dataset: 'people' })
  })
  it('reports problems without running SQL, as keys with values', () => {
    const keys = (m: Metric, list: Metric[] = all) => metricProblems(m, list, semantic).map((p) => [p.key, ...p.args])
    expect(keys(all[0] as Metric)).toEqual([])
    expect(keys({ ...(all[0] as Metric), id: 'Bad Id' })).toContainEqual(['problem.slug', 'Bad Id'])
    expect(keys({ ...(all[0] as Metric), form: { aggregation: 'sum', dataset: 'people' } })).toContainEqual(['problem.column', 'sum'])
    expect(keys({ ...(all[0] as Metric), form: { aggregation: 'count', dataset: 'nope' } })).toContainEqual(['problem.dataset', 'nope'])
    expect(keys({ ...newMetric('r', 'R', 1, 'people'), form: { aggregation: 'ratio', numerator: 'leavers', denominator: 'ghost' } })).toContainEqual(['problem.notMetric', 'denominator', 'ghost'])
    expect(keys(newMetric('e', 'E', 2, 'people'))).toContainEqual(['problem.expression'])
    expect(keys({ ...(all[0] as Metric), label: { vi: '', en: 'x' } })).toContainEqual(['problem.label'])
  })
  it('fill puts values into a translated text', () => {
    expect(fill('{1} of {0}', ['a', 'b'])).toBe('b of a')
  })
  it('AI context names the syntax, the datasets, the dimensions, every metric and the metric being edited', () => {
    const text = aiContext(semantic, all[0])
    for (const part of ['{{metric_id:prev}}', '[[dimension_id]]', 'people', 'dept', 'leavers', 'Metric being edited', 'tier 1 ratios']) expect(text).toContain(part)
    expect(aiContext(semantic)).not.toContain('Metric being edited')
  })
})
