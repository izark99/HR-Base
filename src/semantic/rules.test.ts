import { describe, expect, it } from 'vitest'
import type { Metric, MetricFilter } from '../config/types'
import { expressionRefs, metricRefs, metricRuleErrors } from './rules'

const L = { vi: 'x', en: 'x' }
const base = { label: L, higher_is_better: true, format: { kind: 'number' as const } }
const leaf = (id: string, extra: Partial<Metric> = {}): Metric => ({ id, tier: 1, time_behaviour: 'flow', ...base, form: { dataset: 'hc', aggregation: 'count' }, ...extra })
const expr = (id: string, expression: string, extra: Partial<Metric> = {}): Metric => ({ id, tier: 2, time_behaviour: 'stock', ...base, expression, ...extra })
const ratio = (id: string, numerator: string, denominator: string, tb: Metric['time_behaviour'] = 'rate'): Metric => ({
  id, tier: 1, time_behaviour: tb, ...base, form: { aggregation: 'ratio', numerator, denominator },
})

const without = (m: Metric, key: 'form' | 'expression'): Metric => {
  const { form, expression, ...rest } = m
  return key === 'form' ? { ...rest, ...(expression === undefined ? {} : { expression }) } : { ...rest, ...(form === undefined ? {} : { form }) }
}

describe('expressionRefs', () => {
  it('finds metric, previous-month and dimension references', () => {
    expect(expressionRefs('{{a}} / NULLIF({{ b:prev }} + {{b}}, 0) + [[ sector ]]')).toEqual({
      metrics: [{ metric: 'a', prev: false }, { metric: 'b', prev: true }, { metric: 'b', prev: false }],
      dims: ['sector'],
    })
  })
  it('ignores braces that are not references', () => {
    expect(expressionRefs("'{{'  || x")).toEqual({ metrics: [], dims: [] })
  })
})

describe('metricRefs', () => {
  it('a ratio refers to its numerator and denominator, an expression to its refs', () => {
    expect(metricRefs(ratio('r', 'a', 'b'))).toEqual([{ metric: 'a', prev: false }, { metric: 'b', prev: false }])
    expect(metricRefs(expr('e', '{{a:prev}}'))).toEqual([{ metric: 'a', prev: true }])
    expect(metricRefs(leaf('l'))).toEqual([])
  })
})

describe('metricRuleErrors', () => {
  it('accepts a valid set', () => {
    const ms = [leaf('lv'), leaf('hc'), expr('den', '({{hc:prev}} + {{hc}}) / 2'), ratio('turnover', 'lv', 'den')]
    expect(metricRuleErrors(ms)).toEqual([])
  })
  it('reports a direct cycle, a longer cycle and a self reference with the path', () => {
    expect(metricRuleErrors([expr('a', '{{b}}'), expr('b', '{{a}}')]).join('\n')).toMatch(/cycle: a -> b -> a|cycle: b -> a -> b/)
    expect(metricRuleErrors([expr('a', '{{b}}'), expr('b', '{{c}}'), ratio('c', 'a', 'b')]).join('\n')).toMatch(/cycle/)
    expect(metricRuleErrors([expr('a', '{{a}}')]).join('\n')).toMatch(/cycle: a -> a/)
  })
  it('a previous-month reference to itself is a cycle too', () => {
    expect(metricRuleErrors([expr('a', '{{a:prev}} + 1')]).join('\n')).toMatch(/cycle/)
  })
  it('reports each cycle once, not once per member', () => {
    const errors = metricRuleErrors([expr('a', '{{b}}'), expr('b', '{{a}}')]).filter((e) => /cycle/.test(e))
    expect(errors).toHaveLength(1)
  })
  it('tier and body must agree', () => {
    expect(metricRuleErrors([without(leaf('a'), 'form')]).join()).toMatch(/semantic\.metrics\.a.*form/)
    expect(metricRuleErrors([without(expr('a', '1'), 'expression')]).join()).toMatch(/semantic\.metrics\.a.*expression/)
    expect(metricRuleErrors([leaf('a', { expression: '1' })]).join()).toMatch(/semantic\.metrics\.a.*only one/)
    expect(metricRuleErrors([expr('a', '1', { form: { dataset: 'hc', aggregation: 'count' } })]).join()).toMatch(/semantic\.metrics\.a.*only one/)
  })
  it('form shape: dataset and column requirements per aggregation', () => {
    expect(metricRuleErrors([leaf('a', { form: { aggregation: 'count' } })]).join()).toMatch(/a.*dataset/)
    expect(metricRuleErrors([leaf('a', { form: { dataset: 'hc', aggregation: 'sum' } })]).join()).toMatch(/a.*column/)
    expect(metricRuleErrors([leaf('a', { form: { dataset: 'hc', aggregation: 'count_distinct' } })]).join()).toMatch(/a.*column/)
    expect(metricRuleErrors([leaf('a', { form: { dataset: 'hc', aggregation: 'median' } })]).join()).toMatch(/a.*column/)
    expect(metricRuleErrors([leaf('a', { form: { dataset: 'hc', aggregation: 'count' } })])).toEqual([])
    expect(metricRuleErrors([{ ...ratio('r', 'a', 'b'), form: { aggregation: 'ratio', numerator: 'a' } }, leaf('a'), leaf('b')]).join()).toMatch(/r.*numerator and a denominator/)
  })
  it('filters: in and not_in need a list, is_null and not_null need no value, the rest need one value', () => {
    const f = (filters: MetricFilter[]) => metricRuleErrors([leaf('a', { form: { dataset: 'hc', aggregation: 'count', filters } })]).join()
    expect(f([{ column: 's', op: 'in', value: 'x' }])).toMatch(/list/)
    expect(f([{ column: 's', op: '=', value: ['x'] }])).toMatch(/single value/)
    expect(f([{ column: 's', op: '=' }])).toMatch(/single value/)
    expect(f([{ column: 's', op: 'is_null', value: 1 }])).toMatch(/no value/)
    expect(f([{ column: 's', op: 'in', value: ['x'] }, { column: 's', op: 'not_null' }, { column: 's', op: '>=', value: 3 }])).toBe('')
  })
  it('rate and average behaviour need a tier 1 ratio; stock and flow do not', () => {
    expect(metricRuleErrors([leaf('a'), leaf('b'), ratio('r', 'a', 'b', 'rate')])).toEqual([])
    expect(metricRuleErrors([leaf('a'), leaf('b'), ratio('r', 'a', 'b', 'average')])).toEqual([])
    expect(metricRuleErrors([leaf('a', { time_behaviour: 'rate' })]).join()).toMatch(/a.*rate.*ratio/)
    expect(metricRuleErrors([expr('e', '1', { time_behaviour: 'average' })]).join()).toMatch(/e.*average.*ratio/)
    expect(metricRuleErrors([leaf('a'), leaf('b'), ratio('r', 'a', 'b', 'flow')])).toEqual([])
  })
  it('a ratio of unknown metrics is left to the cross-reference check, not reported twice', () => {
    expect(metricRuleErrors([ratio('r', 'ghost', 'phantom')])).toEqual([])
  })
})
