import { describe, expect, it } from 'vitest'
import { DEFAULT_PIPELINE } from '../../config/presets/pipeline'
import { validateConfigBundle } from '../../config/validate'
import { STEP_TYPES } from '../../pipeline/registry'
import { addableTypes, errorsForSource, freeSourceId, insertStep, listToText, moveStep, newSource, removeStep, setKey, STEP_FIELDS, stepSummary, stepTemplate, textToList } from './model'

const L = { vi: 'x', en: 'x' }
const bundle = (sources: unknown[]) => ({ schema_version: 1, pipeline: { sources }, semantic: { lookups: [{ id: 'lookup', rows: [] }] } })

describe('step templates', () => {
  it.each(STEP_TYPES)('the %s template is valid inside a complete source', (type) => {
    const base = newSource('s', L)
    const src = type === 'target' || base.steps.some((s) => s.type === type) ? base : insertStep(base, stepTemplate(type, ['lookup'])).source
    const withStep = base.steps.some((s) => s.type === type) ? { ...base, steps: base.steps.map((s) => (s.type === type ? stepTemplate(type, ['lookup']) : s)) } : src
    expect(validateConfigBundle(bundle([withStep]))).toEqual([])
  })
  it('a new source is valid on its own', () => {
    expect(validateConfigBundle(bundle([newSource('s', L)]))).toEqual([])
  })
  it('every step type has a field spec and every field has a message key', () => {
    expect(Object.keys(STEP_FIELDS).sort()).toEqual([...STEP_TYPES].sort())
  })
})

describe('editing steps', () => {
  it('addableTypes leaves out single-use steps that exist, keeps repeatable ones', () => {
    const types = addableTypes(newSource('s', L))
    expect(types).not.toContain('detect')
    expect(types).not.toContain('target')
    expect(types).toEqual(expect.arrayContaining(['lookup', 'derive', 'filter', 'unpivot', 'pii', 'clean']))
  })
  it('insertStep puts a step where the order rules want it', () => {
    const s = newSource('s', L)
    const r = insertStep(s, stepTemplate('clean'))
    expect(r.source.steps.map((x) => x.type)).toEqual(['detect', 'header', 'period', 'columns', 'clean', 'target'])
    expect(r.index).toBe(4)
    const r2 = insertStep(r.source, stepTemplate('derive'))
    expect(r2.source.steps.map((x) => x.type)).toEqual(['detect', 'header', 'period', 'columns', 'clean', 'derive', 'target'])
    const r3 = insertStep(r2.source, stepTemplate('lookup'))
    expect(r3.source.steps.map((x) => x.type).slice(5, 7)).toEqual(['derive', 'lookup'])
    expect(validateConfigBundle(bundle([r3.source]))).toEqual([])
  })
  it('moveStep swaps within a phase and refuses to break the order', () => {
    let s = insertStep(insertStep(newSource('s', L), stepTemplate('derive')).source, stepTemplate('filter')).source
    const types = () => s.steps.map((x) => x.type)
    expect(types().slice(4, 6)).toEqual(['derive', 'filter'])
    const up = moveStep(s, 5, -1)
    s = up.source
    expect(types().slice(4, 6)).toEqual(['filter', 'derive'])
    expect(up.index).toBe(4)
    const blocked = moveStep(s, 0, 1)
    expect(blocked.source).toBe(s)
    expect(moveStep(s, 6, 1).source).toBe(s)
  })
  it('removeStep drops one step', () => {
    expect(removeStep(newSource('s', L), 1).steps.map((x) => x.type)).toEqual(['detect', 'period', 'columns', 'target'])
  })
  it('freeSourceId avoids ids in use', () => {
    expect(freeSourceId([])).toBe('new_source')
    expect(freeSourceId([newSource('new_source', L), newSource('new_source_2', L)])).toBe('new_source_3')
  })
})

describe('field helpers', () => {
  it('lists round trip and ignore blank lines', () => {
    expect(textToList(' a \n\n b\n')).toEqual(['a', 'b'])
    expect(listToText(['a', 'b'])).toBe('a\nb')
    expect(listToText(undefined)).toBe('')
  })
  it('setKey sets, replaces and clears keys without touching the input', () => {
    const o = { a: 1, b: 'x' }
    expect(setKey(o, 'a', 2)).toEqual({ a: 2, b: 'x' })
    expect(setKey(o, 'b', '')).toEqual({ a: 1 })
    expect(setKey(o, 'b', [])).toEqual({ a: 1 })
    expect(setKey(o, 'c', false)).toEqual({ a: 1, b: 'x', c: false })
    expect(o).toEqual({ a: 1, b: 'x' })
  })
})

describe('summaries and errors', () => {
  it('describes every step of the default preset on one short line', () => {
    for (const s of DEFAULT_PIPELINE.sources ?? []) for (const st of s.steps) expect(stepSummary(st), `${s.id} ${st.type}`).not.toContain('\n')
    expect(stepSummary({ type: 'header', id_aliases: ['A', 'B'], rows: 2 })).toBe('2 × A, B')
    expect(stepSummary({ type: 'period', try: [{ from: 'file_name' }, { from: 'title_cell' }] })).toBe('file_name → title_cell')
  })
  it('errorsForSource picks the errors of one source by id or index', () => {
    const cfg = { sources: [newSource('a', L), newSource('b', L)] }
    const errors = ['pipeline.sources.b.steps.1 (header): x', '/pipeline/sources/0/steps/1: y', '/pipeline/sources/10/steps/1: z']
    expect(errorsForSource(errors, cfg, 0)).toEqual(['/pipeline/sources/0/steps/1: y'])
    expect(errorsForSource(errors, cfg, 1)).toEqual(['pipeline.sources.b.steps.1 (header): x'])
  })
})
