import { describe, expect, it } from 'vitest'
import type { ConfigParts } from './bundle'
import { fromBundle, lookupsFromSemantic, lookupsToSemantic, sameBundle, toBundle } from './bundle'
import { diffBundles, sectionOf } from './diff'

const L = (s: string) => ({ vi: s, en: s })
const defaults: ConfigParts = { pipeline: { sources: [] }, semantic: { metrics: [] }, report: { sheets: [] }, dashboard: { pages: [] }, i18n: {} }

describe('bundle mapping', () => {
  it('round trips, and an untouched server draft ({} per section) falls back to the defaults', () => {
    const mine: ConfigParts = { ...defaults, report: { sheets: [{ id: 's', title: L('S') }] } }
    expect(fromBundle(toBundle(mine), defaults)).toEqual(mine)
    expect(fromBundle({ schema_version: 1, pipeline: {}, semantic: {}, report: {}, dashboard: {}, i18n: {} }, defaults)).toEqual(defaults)
    expect(fromBundle(null, defaults)).toEqual(defaults)
    expect(toBundle(mine).schema_version).toBeGreaterThanOrEqual(1)
  })

  it('sameBundle ignores key order only', () => {
    expect(sameBundle({ a: 1, b: { c: [1, 2], d: 'x' } }, { b: { d: 'x', c: [1, 2] }, a: 1 })).toBe(true)
    expect(sameBundle({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
    expect(sameBundle({ a: 1 }, { a: 1, b: undefined })).toBe(true)
  })

  it('lookups: imported rows go into semantic.lookups (all ids), empty ones leave the config as it was', () => {
    const semantic = { lookups: [{ id: 'job_map', columns: ['a', 'b'], rows: [] }] }
    const out = lookupsToSemantic(semantic, { job_map: [{ a: 1, b: 2 }], status_map: [{ code: 'x', status: 'y' }], gender_map: [] })
    expect(out.lookups).toEqual([{ id: 'job_map', columns: ['a', 'b'], rows: [{ a: 1, b: 2 }] }, { id: 'status_map', columns: ['code', 'status'], rows: [{ code: 'x', status: 'y' }] }])
    expect(lookupsFromSemantic(out, ['job_map', 'status_map', 'gender_map'])).toEqual({ job_map: [{ a: 1, b: 2 }], status_map: [{ code: 'x', status: 'y' }], gender_map: [] })
  })
})

describe('diffBundles', () => {
  const v1 = { semantic: { metrics: [{ id: 'turnover', label: L('T'), form: { denominator: 'avg' } }, { id: 'headcount', label: L('H') }] }, dashboard: { pages: [{ id: 'p', cards: [{ id: 'a', grid: { x: 0 } }, { id: 'b', grid: { x: 3 } }] }] } }
  it('nothing changed: empty', () => expect(diffBundles(v1, JSON.parse(JSON.stringify(v1)))).toEqual([]))

  it('matches list items by id: a changed field, an added item, a removed item', () => {
    const v2 = JSON.parse(JSON.stringify(v1))
    v2.semantic.metrics[0].form.denominator = 'end'
    v2.semantic.metrics.push({ id: 'hires', label: L('Hires') })
    v2.dashboard.pages[0].cards = [v2.dashboard.pages[0].cards[0]]
    const d = diffBundles(v1, v2)
    expect(d).toContainEqual({ kind: 'changed', path: 'semantic.metrics[turnover].form.denominator', before: '"avg"', after: '"end"' })
    expect(d.find((c) => c.kind === 'added')?.path).toBe('semantic.metrics[hires]')
    expect(d.find((c) => c.kind === 'removed')?.path).toBe('dashboard.pages[p].cards[b]')
    expect(d).toHaveLength(3)
    expect(d.map(sectionOf)).toEqual(['dashboard', 'semantic', 'semantic'])
  })

  it('moving an item is an order change, not a remove plus an add', () => {
    const v2 = JSON.parse(JSON.stringify(v1))
    v2.semantic.metrics.reverse()
    expect(diffBundles(v1, v2)).toEqual([{ kind: 'changed', path: 'semantic.metrics (order)', before: 'turnover, headcount', after: 'headcount, turnover' }])
  })

  it('keys added or removed on an object, and long values are shortened', () => {
    const d = diffBundles({ a: { x: 1 }, text: 'y'.repeat(200) }, { a: { y: 2 }, text: 'z' })
    expect(d.map((c) => c.kind + ':' + c.path)).toEqual(['removed:a.x', 'added:a.y', 'changed:text'])
    expect(diffBundles({ t: 'y'.repeat(200) }, { t: 'z' })[0]?.before?.length).toBe(80)
  })
})
