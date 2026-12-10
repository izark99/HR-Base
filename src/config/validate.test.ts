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
  describe('dashboard card rules', () => {
    const withCard = (card: Record<string, unknown>) => {
      const b = good()
      set(b, 'dashboard.pages.0.cards', [{ id: 'x', grid: { x: 0, y: 0, w: 4, h: 4 }, ...card }])
      return validateConfigBundle(b).join('\n')
    }
    it('accepts a combo with metrics and secondary, a donut with one metric and a dimension, a text card without a metric', () => {
      expect(withCard({ type: 'chart', chart: 'combo', metrics: ['headcount'], secondary: ['turnover'] })).toBe('')
      expect(withCard({ type: 'chart', chart: 'donut', metrics: ['headcount'], dimension: 'dept' })).toBe('')
      expect(withCard({ type: 'text', text: L('Notes') })).toBe('')
    })
    it('a secondary metric must exist, and a combo needs metrics and secondary', () => {
      expect(withCard({ type: 'chart', chart: 'combo', metrics: ['headcount'], secondary: ['ghost2'] })).toMatch(/ghost2/)
      expect(withCard({ type: 'chart', chart: 'combo', metrics: ['headcount'] })).toMatch(/combo.*secondary/)
      expect(withCard({ type: 'chart', chart: 'combo', secondary: ['turnover'] })).toMatch(/combo.*metrics|needs a metric/)
    })
    it('a donut needs exactly one metric and a dimension', () => {
      expect(withCard({ type: 'chart', chart: 'donut', metrics: ['headcount', 'leavers'], dimension: 'dept' })).toMatch(/donut.*one metric/)
      expect(withCard({ type: 'chart', chart: 'donut', metrics: ['headcount'] })).toMatch(/donut.*dimension/)
    })
    it('kpi, chart and table cards need a metric', () => {
      for (const type of ['kpi', 'chart', 'table']) expect(withCard({ type })).toMatch(/needs a metric/)
    })
    it('a dimension and a series must belong to the dataset of the metrics', () => {
      const b = good()
      set(b, 'semantic.datasets', [{ id: 'hc', label: L('Headcount'), table: 'hc' }, { id: 'pay', label: L('Pay'), table: 'pay' }])
      set(b, 'semantic.dimensions', [{ id: 'dept', label: L('Department'), dataset: 'hc', column: 'dept' }, { id: 'item', label: L('Item'), dataset: 'pay', column: 'item' }])
      set(b, 'dashboard.pages.0.cards', [{ id: 'x', type: 'chart', chart: 'bar', grid: { x: 0, y: 0, w: 4, h: 4 }, metrics: ['headcount'], dimension: 'item' }])
      expect(validateConfigBundle(b).join('\n')).toMatch(/dimension "item".*dataset "pay".*"hc"/)
    })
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

describe('the default dashboard preset', () => {
  it('is valid against the default semantic preset (schema, cross references, card rules)', async () => {
    const { DEFAULT_DASHBOARD } = await import('./presets/dashboard')
    const { DEFAULT_SEMANTIC, SEMANTIC_LOOKUP_IDS } = await import('./presets/semantic')
    const semantic = { ...DEFAULT_SEMANTIC, lookups: SEMANTIC_LOOKUP_IDS.map((id) => ({ id, rows: [] })) }
    expect(validateConfigBundle({ schema_version: 1, semantic, dashboard: DEFAULT_DASHBOARD })).toEqual([])
  })

  it('checks the metrics of the export sheets like those of the report', async () => {
    const { DEFAULT_DASHBOARD } = await import('./presets/dashboard')
    const { DEFAULT_SEMANTIC, SEMANTIC_LOOKUP_IDS } = await import('./presets/semantic')
    const semantic = { ...DEFAULT_SEMANTIC, lookups: SEMANTIC_LOOKUP_IDS.map((id) => ({ id, rows: [] })) }
    const sheets = (DEFAULT_DASHBOARD.export?.sheets ?? []).map((s) => ({
      ...s,
      blocks: (s.blocks ?? []).map((b) => (b.id === 'time_compare' ? { ...b, items: [{ label: { vi: 'x', en: 'x' }, metric: 'no_such_metric' }] } : b)),
    }))
    const errors = validateConfigBundle({ schema_version: 1, semantic, dashboard: { ...DEFAULT_DASHBOARD, export: { sheets } } })
    expect(errors.join('\n')).toMatch(/dashboard\.export\.sheets\.time_comparison\.blocks\.time_compare: unknown metric "no_such_metric"/)
  })

  it('refuses compare and trend tables in the yearly report (only the dashboard export has an as-of month)', async () => {
    const { DEFAULT_DASHBOARD } = await import('./presets/dashboard')
    const { DEFAULT_SEMANTIC, SEMANTIC_LOOKUP_IDS } = await import('./presets/semantic')
    const semantic = { ...DEFAULT_SEMANTIC, lookups: SEMANTIC_LOOKUP_IDS.map((id) => ({ id, rows: [] })) }
    const time = (DEFAULT_DASHBOARD.export?.sheets ?? []).find((x) => x.id === 'time_comparison')
    const errors = validateConfigBundle({ schema_version: 1, semantic, report: { sheets: time ? [time] : [] } })
    expect(errors.join('\n')).toMatch(/report\.sheets\.time_comparison\.blocks\.time_compare: a compare table is only for dashboard\.export/)
  })
})
