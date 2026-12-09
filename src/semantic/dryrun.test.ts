// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { DEFAULT_SEMANTIC } from '../config/presets/semantic'
import type { Metric, SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { dryRunBundle, stoppable } from './dryrun'

let sql: SqlEngine
beforeEach(async () => {
  sql = await createNodeSql()
}, 60_000)

const run = (semantic: SemanticConfig) => dryRunBundle(sql, { pipeline: DEFAULT_PIPELINE, semantic })
const withMetric = (m: Metric): SemanticConfig => ({ ...DEFAULT_SEMANTIC, metrics: [...(DEFAULT_SEMANTIC.metrics ?? []), m] })
const L = (s: string) => ({ vi: s, en: s })
const base = { label: L('x'), higher_is_better: true, format: { kind: 'number' as const } }

describe('dryRunBundle', () => {
  it('the default preset (pipeline + semantic) has no errors on empty tables', async () => {
    expect(await run(DEFAULT_SEMANTIC)).toEqual([])
  })
  it('a metric that sums a column that does not exist is an error naming the metric', async () => {
    const errs = await run(withMetric({ id: 'oops', tier: 1, time_behaviour: 'flow', ...base, form: { dataset: 'pay', aggregation: 'sum', column: 'no_such_column' } }))
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatchObject({ kind: 'metric', id: 'oops', where: 'semantic.metrics.oops' })
    expect(errs[0]?.message).toMatch(/no_such_column/)
  })
  it('a bad tier 2 expression is an error', async () => {
    const errs = await run(withMetric({ id: 'bad', tier: 2, time_behaviour: 'flow', ...base, expression: '{{headcount}} +' }))
    expect(errs.map((e) => e.id)).toEqual(['bad'])
  })
  it('a metric that uses a forbidden function is refused', async () => {
    const errs = await run(withMetric({ id: 'fs', tier: 2, time_behaviour: 'flow', ...base, expression: "{{headcount}} + length(read_text('/etc/passwd'))" }))
    expect(errs.map((e) => e.id)).toEqual(['fs'])
  })
  it('a data-quality rule that cannot run is an error; a dataset on a missing table is an error', async () => {
    const errs = await run({
      ...DEFAULT_SEMANTIC,
      datasets: [...(DEFAULT_SEMANTIC.datasets ?? []), { id: 'ghost', label: L('G'), table: 'nope' }],
      data_quality: [...(DEFAULT_SEMANTIC.data_quality ?? []), { id: 'broken', label: L('B'), sql: 'SELECT * FROM hc WHERE no_col = 1', severity: 'warn' }],
    })
    expect(errs.map((e) => `${e.kind}:${e.id}`).sort()).toEqual(['data_quality:broken', 'dataset:ghost'])
  })
  it('a dimension with bad SQL is an error', async () => {
    const dims = [...(DEFAULT_SEMANTIC.dimensions ?? []), { id: 'baddim', label: L('D'), dataset: 'people', expression: 'no_col + 1' }]
    const errs = await run({ ...DEFAULT_SEMANTIC, dimensions: dims })
    expect(errs.map((e) => `${e.kind}:${e.id}`)).toEqual(['dimension:baddim'])
  })
})

describe('stoppable', () => {
  it('after interrupt every call is rejected at once, before it reaches the engine', async () => {
    const calls: string[] = []
    const g = stoppable({ exec: async (s) => void calls.push(s), query: async (s) => (calls.push(s), []), interrupt: async () => undefined })
    await g.engine.exec('a')
    await g.engine.interrupt?.()
    expect(g.stopped()).toBe(true)
    await expect(g.engine.query('b')).rejects.toThrow(/stopped/)
    await expect(g.engine.exec('c')).rejects.toThrow(/stopped/)
    expect(calls).toEqual(['a'])
  })
})
