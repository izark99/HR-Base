// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import type { SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { runMetricTest } from './test-run'

const L = (s: string) => ({ vi: s, en: s })
const base = { label: L('x'), higher_is_better: true, format: { kind: 'number' as const } }
const semantic: SemanticConfig = {
  datasets: [{ id: 'people', label: L('P'), table: 'hc' }],
  metrics: [
    { id: 'n', tier: 1, time_behaviour: 'flow', ...base, form: { dataset: 'people', aggregation: 'count' } },
    { id: 'bad', tier: 2, time_behaviour: 'flow', ...base, expression: '{{n}} +' },
  ],
}
const tables = { hc: { columns: ['period', 'id'], rows: [{ period: '2025-01', id: 'a' }, { period: '2025-01', id: 'b' }, { period: '2025-02', id: 'a' }] } }

describe('runMetricTest', () => {
  let sql: SqlEngine
  beforeAll(async () => {
    sql = await createNodeSql()
  }, 60_000)
  it('returns the monthly series of the metric', async () => {
    const r = await runMetricTest(sql, semantic, { metric: 'n', tables })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.rows.map((x) => [x['period'], x['m_n']])).toEqual([['2025-01', 2], ['2025-02', 1]])
  })
  it('returns the error text instead of throwing', async () => {
    const r = await runMetricTest(sql, semantic, { metric: 'bad', tables })
    expect(r.ok).toBe(false)
    const u = await runMetricTest(sql, semantic, { metric: 'ghost', tables })
    expect(u).toEqual({ ok: false, error: expect.stringContaining('ghost') })
  })
  it('reports a dataset whose table is missing', async () => {
    const r = await runMetricTest(sql, semantic, { metric: 'n', tables: {} })
    expect(r.ok).toBe(false)
  })
})
