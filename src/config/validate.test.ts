import { describe, expect, it } from 'vitest'
import { validateConfigBundle } from './validate'

const L = (s: string) => ({ vi: s, en: s })

const good = () => ({
  schema_version: 1,
  pipeline: {
    sources: [
      {
        id: 'headcount',
        label: L('Headcount'),
        steps: [
          { type: 'detect', headers_all: ['employee id'] },
          { type: 'header', id_aliases: ['employee id'] },
          { type: 'period', try: [{ from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' }] },
          { type: 'columns', columns: [{ id: 'employee_id', from: ['employee id'], type: 'text' }] },
          { type: 'target', table: 'hc', dedupe_key: ['period', 'employee_id'], replace_by: ['period'] },
        ],
      },
    ],
  },
  semantic: {
    datasets: [{ id: 'hc', label: L('Headcount'), table: 'hc' }],
    dimensions: [{ id: 'dept', label: L('Department'), dataset: 'hc', column: 'dept' }],
    metrics: [
      { id: 'headcount', label: L('Headcount'), tier: 1, time_behaviour: 'stock', higher_is_better: true, format: { kind: 'number', decimals: 0 }, form: { dataset: 'hc', aggregation: 'count' } },
      { id: 'leavers', label: L('Leavers'), tier: 1, time_behaviour: 'flow', higher_is_better: false, format: { kind: 'number', decimals: 0 }, form: { dataset: 'hc', aggregation: 'count' } },
      { id: 'turnover', label: L('Turnover'), tier: 1, time_behaviour: 'rate', higher_is_better: false, format: { kind: 'percent', decimals: 1 }, form: { aggregation: 'ratio', numerator: 'leavers', denominator: 'headcount' } },
      { id: 'hc_begin', label: L('Begin headcount'), tier: 2, time_behaviour: 'stock', higher_is_better: true, format: { kind: 'number', decimals: 0 }, expression: '{{headcount:prev}}' },
    ],
  },
  report: { sheets: [{ id: 'summary', title: L('Summary'), blocks: [{ id: 'kpis', type: 'kpi', metrics: ['headcount'] }] }] },
  dashboard: {
    pages: [{ id: 'overview', title: L('Overview'), cards: [{ id: 'c1', type: 'kpi', grid: { x: 0, y: 0, w: 3, h: 2 }, metric: 'headcount' }] }],
    filters: [{ id: 'f1', dimension: 'dept', label: L('Department') }],
  },
  i18n: { overrides: { 'nav.data': L('Data') } },
})

/** Set a value at a dotted path, creating nothing: the path must exist except for the last key. */
function set(root: unknown, path: string, value: unknown) {
  const keys = path.split('.')
  let cur = root as Record<string, unknown>
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>
  cur[keys[keys.length - 1] ?? ''] = value
}

describe('config bundle validation', () => {
  it('accepts a complete valid bundle', () => {
    expect(validateConfigBundle(good())).toEqual([])
  })
  it('accepts empty sections', () => {
    expect(validateConfigBundle({ schema_version: 1, pipeline: {}, semantic: {}, report: {}, dashboard: {}, i18n: {} })).toEqual([])
  })
  it('rejects an unknown pipeline step type', () => {
    const b = good()
    set(b, 'pipeline.sources.0.steps.2', { type: 'teleport' })
    expect(validateConfigBundle(b).join('\n')).toMatch(/steps/)
  })
  it('rejects a label that is missing a language', () => {
    const b = good()
    set(b, 'semantic.metrics.0.label', { vi: 'x' })
    expect(validateConfigBundle(b).join('\n')).toMatch(/label/)
  })
  it('rejects ids that are not lowercase slugs', () => {
    const b = good()
    set(b, 'semantic.datasets.0.id', 'Bad Id')
    expect(validateConfigBundle(b).join('\n')).toMatch(/id/)
  })
  it('rejects a bad time behaviour', () => {
    const b = good()
    set(b, 'semantic.metrics.0.time_behaviour', 'sometimes')
    expect(validateConfigBundle(b).join('\n')).toMatch(/time_behaviour/)
  })
  it('rejects a card grid outside 12 columns', () => {
    const b = good()
    set(b, 'dashboard.pages.0.cards.0.grid.w', 13)
    expect(validateConfigBundle(b).join('\n')).toMatch(/grid/)
  })
  it('reports duplicate ids', () => {
    const b = good()
    set(b, 'semantic.datasets.1', { id: 'hc', label: L('Dup'), table: 'hc' })
    expect(validateConfigBundle(b).join('\n')).toMatch(/duplicate id "hc"/)
  })
  it('reports cross references to missing metrics, dimensions and datasets', () => {
    const b = good()
    set(b, 'dashboard.pages.0.cards.0.metric', 'ghost')
    set(b, 'dashboard.filters.0.dimension', 'ghost_dim')
    set(b, 'report.sheets.0.blocks.0.metrics', ['ghost_report'])
    set(b, 'semantic.dimensions.0.dataset', 'ghost_ds')
    const msg = validateConfigBundle(b).join('\n')
    expect(msg).toMatch(/ghost"/)
    expect(msg).toMatch(/ghost_dim/)
    expect(msg).toMatch(/ghost_report/)
    expect(msg).toMatch(/ghost_ds/)
  })
  it('reports expression references to unknown metrics and dimensions', () => {
    const b = good()
    set(b, 'semantic.metrics.3.expression', '{{nope}} / {{ghost:prev}} / [[nodim]]')
    const msg = validateConfigBundle(b).join('\n')
    expect(msg).toMatch(/nope/)
    expect(msg).toMatch(/ghost/)
    expect(msg).toMatch(/nodim/)
  })
  it('accepts previous-month references and ratio forms without a dataset', () => {
    expect(validateConfigBundle(good())).toEqual([])
  })
  it('reports metric cycles and shape errors at publish', () => {
    const b = good()
    set(b, 'semantic.metrics.3.expression', '{{hc_begin}}')
    expect(validateConfigBundle(b).join('\n')).toMatch(/cycle: hc_begin -> hc_begin/)
    const c = good()
    set(c, 'semantic.metrics.0.time_behaviour', 'average')
    expect(validateConfigBundle(c).join('\n')).toMatch(/headcount.*average.*ratio/)
  })
  it('requires schema_version', () => {
    const { schema_version: _drop, ...rest } = good()
    void _drop
    expect(validateConfigBundle(rest).join('\n')).toMatch(/schema_version/)
  })
})
