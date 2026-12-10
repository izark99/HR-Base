import { describe, expect, it } from 'vitest'
import { DEFAULT_REPORT } from '../../config/presets/report'
import { DEFAULT_SEMANTIC } from '../../config/presets/semantic'
import type { ReportBlock, ReportConfig } from '../../config/types'
import { allProblems, blockIds, freeId, move, newBlock, newSheet, sheetSummary, tableNames, withLayout } from './model'

const L = (s: string) => ({ vi: s, en: s })
const labels = { title: L('Title'), column: L('Column'), period: L('Period') }
const d = { metric: 'headcount', dimension: 'sector' }
const sem = { ...DEFAULT_SEMANTIC }

describe('list helpers', () => {
  it('move swaps with the neighbour and ignores the ends', () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3])
    expect(move([1, 2, 3], 2, -1)).toEqual([1, 3, 2])
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3])
    expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3])
  })
  it('freeId gives the first unused slug', () => {
    expect(freeId('sheet', [])).toBe('sheet')
    expect(freeId('sheet', ['sheet', 'sheet_2'])).toBe('sheet_3')
  })
})

describe('adding things keeps the config valid', () => {
  it('a new sheet has a free id and no blocks', () => {
    const s = newSheet(DEFAULT_REPORT, L('New'))
    expect(DEFAULT_REPORT.sheets?.map((x) => x.id)).not.toContain(s.id)
    expect(s.blocks).toEqual([])
  })
  it.each(['summary_table', 'data_quality', 'kpi', 'title', 'notes'] as const)('a new %s block passes the schema and the problem rules', (type) => {
    const b = newBlock(DEFAULT_REPORT, type, labels, d)
    const report: ReportConfig = { ...DEFAULT_REPORT, sheets: [...(DEFAULT_REPORT.sheets ?? []), { id: 'extra', title: L('Extra'), blocks: [b] }] }
    expect(allProblems(report, sem, 'en')).toEqual([])
    expect(blockIds(DEFAULT_REPORT)).not.toContain(b.id)
    if (b.table) expect(tableNames(DEFAULT_REPORT)).not.toContain(b.table)
  })
  it('two new blocks of one type do not collide on id or table name', () => {
    const a = newBlock(DEFAULT_REPORT, 'summary_table', labels, d)
    const withA: ReportConfig = { sheets: [{ id: 's', title: L('S'), blocks: [a] }] }
    const b = newBlock(withA, 'summary_table', labels, d)
    expect(b.id).not.toBe(a.id)
    expect(b.table).not.toBe(a.table)
  })
})

describe('switching the layout of a table', () => {
  const monthly: ReportBlock = { id: 'x', type: 'summary_table', table: 'tbl_x', layout: 'monthly', period_metric: 'headcount', first_label: L('Period'), columns: [{ label: L('A'), metric: 'headcount', value: 'month' }, { label: L('B'), metric: 'hires', value: 'month' }] }
  const wrap = (b: ReportBlock): ReportConfig => ({ sheets: [{ id: 's', title: L('S'), blocks: [b] }] })
  const ctx = { period: L('Period'), value: L('Value') }
  it.each(['monthly', 'groups', 'items'] as const)('monthly to %s stays valid and keeps the metrics', (layout) => {
    const b = withLayout(monthly, layout, d, ctx)
    expect(b.layout).toBe(layout)
    expect(allProblems(wrap(b), sem, 'en')).toEqual([])
    const kept = (b.columns ?? b.items ?? []).map((c) => c.metric)
    expect(kept).toEqual(['headcount', 'hires'])
  })
  it('groups gets a dimension, items has no period metric requirement', () => {
    expect(withLayout(monthly, 'groups', d, ctx).dimensions?.[0]?.id).toBe('sector')
    const items = withLayout(monthly, 'items', d, ctx)
    expect(items.columns).toBeUndefined()
    expect(items.items?.every((i) => i.value === 'last')).toBe(true)
  })
  it('round trip monthly to items to monthly keeps the same metrics and labels', () => {
    const back = withLayout(withLayout(monthly, 'items', d, ctx), 'monthly', d, ctx)
    expect(back.columns).toEqual(monthly.columns)
  })
})

describe('problems', () => {
  it('the default report has none', () => {
    expect(allProblems(DEFAULT_REPORT, sem, 'en')).toEqual([])
    expect(allProblems(DEFAULT_REPORT, sem, 'vi')).toEqual([])
  })
  it('an unknown metric, a reused table name and a bad sheet name are reported', () => {
    const t = (id: string, metric: string): ReportBlock => ({ id, type: 'summary_table', table: 'tbl_same', layout: 'items', items: [{ label: L('a'), metric, value: 'last' }] })
    const report: ReportConfig = { sheets: [{ id: 's', title: L('a/b'), blocks: [t('one', 'ghost_metric'), t('two', 'headcount')] }] }
    const text = allProblems(report, sem, 'en').join('\n')
    expect(text).toMatch(/ghost_metric/)
    expect(text).toMatch(/used twice/)
    expect(text).toMatch(/sheet name/)
  })
  it('sheetSummary counts tables apart from other blocks', () => {
    const overview = DEFAULT_REPORT.sheets?.[1]
    expect(overview && sheetSummary(overview)).toEqual({ tables: 4, other: 0 })
  })
})
