// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_SEMANTIC } from '../config/presets/semantic'
import { addReport, memoryStore } from '../library/core'
import { createNodeSql } from '../pipeline/duckdb-node'
import { readYearlyReport } from '../report/read'
import { datasetSemantic, expectedFile, readSheets } from '../report/testkit'
import { DashboardSession } from './session'

const year = (ds: string, f: string) => readYearlyReport(readSheets(expectedFile(ds, f)))
async function setup() {
  const store = memoryStore()
  const sess = new DashboardSession(async () => ({ ...(await createNodeSql()), interrupt: () => undefined, close: () => Promise.resolve() }), store)
  return { store, sess }
}
const q = [{ metrics: ['headcount'], dims: [] }]

describe('DashboardSession', () => {
  it('with no report loaded it has no months and empty series', async () => {
    const { sess } = await setup()
    const r = await sess.run(datasetSemantic('B'), q, 'en')
    expect(r.months).toEqual([])
    expect(r.results[0]).toEqual([])
  })

  it('computes over every loaded year together (December of 2024 is the begin headcount of January 2025)', async () => {
    const { store, sess } = await setup()
    await addReport(store, { fileName: 'a', hash: 'h24', data: year('B', 'report_2024.xlsx') }, { limit: 5 })
    await addReport(store, { fileName: 'b', hash: 'h25', data: year('B', 'report_2025.xlsx') }, { limit: 5 })
    const r = await sess.run(datasetSemantic('B'), [{ metrics: ['headcount_begin', 'headcount'], dims: [] }], 'en')
    expect(r.months[0]).toBe('2024-07')
    expect(r.months.at(-1)).toBe('2025-06')
    const jan = r.results[0]?.find((x) => x['period'] === '2025-01')
    const dec = r.results[0]?.find((x) => x['period'] === '2024-12')
    expect(jan?.['m_headcount_begin']).toBe(dec?.['m_headcount'])
  }, 120_000)

  it('does not rebuild for another query, rebuilds when a year is added, replaced or removed, or the config changes', async () => {
    const { store, sess } = await setup()
    const sem = datasetSemantic('B')
    await addReport(store, { fileName: 'a', hash: 'h24', data: year('B', 'report_2024.xlsx') }, { limit: 5 })
    await sess.run(sem, q, 'en')
    await sess.run(sem, [{ metrics: ['hires'], dims: ['sector'] }], 'vi')
    expect(sess.builds).toBe(1)
    await addReport(store, { fileName: 'b', hash: 'h25', data: year('B', 'report_2025.xlsx') }, { limit: 5 })
    await sess.run(sem, q, 'en')
    expect(sess.builds).toBe(2)
    await sess.run({ ...sem, settings: { ...sem.settings, months_guaranteed: 11 } }, q, 'en')
    expect(sess.builds).toBe(3)
    await sess.run({ ...sem, settings: { ...sem.settings, months_guaranteed: 11 } }, q, 'en')
    expect(sess.builds).toBe(3)
    await addReport(store, { fileName: 'b2', hash: 'h25b', data: year('B', 'report_2025.xlsx') }, { limit: 5 })
    await sess.run({ ...sem, settings: { ...sem.settings, months_guaranteed: 11 } }, q, 'en')
    expect(sess.builds).toBe(4)
  }, 180_000)

  it('a broken config is an error, and the next call with a good one works', async () => {
    const { store, sess } = await setup()
    await addReport(store, { fileName: 'a', hash: 'h', data: year('B', 'report_2024.xlsx') }, { limit: 5 })
    const bad = { ...datasetSemantic('B'), datasets: [{ id: 'people', label: { vi: 'x', en: 'x' }, sql: 'SELECT * FROM nothing' }] }
    await expect(sess.run(bad, q, 'en')).rejects.toThrow()
    await expect(sess.run(datasetSemantic('B'), q, 'en')).resolves.toBeDefined()
    void DEFAULT_SEMANTIC
  }, 120_000)
})

describe('DashboardSession filters', () => {
  it('a filter changes the answer without rebuilding, and the offered values come with it', async () => {
    const { store, sess } = await setup()
    await addReport(store, { fileName: 'a', hash: 'h24', data: year('B', 'report_2024.xlsx') }, { limit: 5 })
    const sem = datasetSemantic('B')
    const base = await sess.run(sem, q, 'en', [], ['sector'])
    const sectors = base.values['sector'] ?? []
    expect(sectors.length).toBeGreaterThan(1)
    const one = await sess.run(sem, q, 'en', [{ dim: 'sector', values: [sectors[0] ?? ''] }], ['sector'])
    const last = (r: typeof base) => Number(r.results[0]?.filter((x) => x['period'] === '2024-12')[0]?.['m_headcount'])
    expect(last(one)).toBeLessThan(last(base))
    expect(one.values['sector']).toEqual(sectors)
    expect(sess.builds).toBe(1)
  }, 120_000)
  it('with nothing loaded the offered values are empty lists', async () => {
    const { sess } = await setup()
    expect((await sess.run(datasetSemantic('B'), q, 'en', [], ['sector'])).values).toEqual({ sector: [] })
  })
})
