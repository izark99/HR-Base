import { describe, expect, it } from 'vitest'
import { validateConfigBundle } from '../config/validate'
import { STEP_REGISTRY, STEP_TYPES, isStepType } from './registry'

const L = (s: string) => ({ vi: s, en: s })

/** A minimal valid source using only generic names. */
const source = () => ({
  id: 'people',
  label: L('People'),
  steps: [
    { type: 'detect', headers_all: ['Employee ID'] },
    { type: 'header', id_aliases: ['Employee ID'] },
    { type: 'period', try: [{ from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' }] },
    { type: 'columns', columns: [{ id: 'employee_id', from: ['Employee ID'], type: 'text', required: true }] },
    { type: 'clean', trim: true, skip_rows_without: 'employee_id' },
    { type: 'target', table: 'people', dedupe_key: ['period', 'employee_id'], replace_by: ['period'] },
  ],
})
const bundle = (src: unknown = source(), lookups: unknown[] = []) => ({
  schema_version: 1,
  pipeline: { sources: [src] },
  semantic: { lookups },
})
const errors = (b: unknown) => validateConfigBundle(b).join('\n')
type Src = ReturnType<typeof source>
const withSteps = (f: (steps: Record<string, unknown>[]) => void) => {
  const s = source()
  f(s.steps as Record<string, unknown>[])
  return bundle(s as Src)
}

describe('step registry', () => {
  it('lists the 11 step types of the spec in pipeline order', () => {
    expect(STEP_TYPES).toEqual(['detect', 'header', 'period', 'columns', 'clean', 'lookup', 'derive', 'filter', 'unpivot', 'pii', 'target'])
    expect(Object.keys(STEP_REGISTRY).sort()).toEqual([...STEP_TYPES].sort())
  })
  it('knows which names are step types', () => {
    expect(isStepType('lookup')).toBe(true)
    expect(isStepType('teleport')).toBe(false)
    expect(isStepType('constructor')).toBe(false)
  })
})

describe('pipeline config validation', () => {
  it('accepts a minimal valid source', () => {
    expect(errors(bundle())).toBe('')
  })
  it('fails an unknown step type', () => {
    expect(errors(withSteps((s) => s.splice(4, 0, { type: 'teleport' })))).toMatch(/type/)
  })
  it('fails a known step with a parameter it does not have', () => {
    expect(errors(withSteps((s) => (s[1] = { type: 'header', id_aliases: ['x'], bogus: true })))).toMatch(/bogus/)
  })
  it('fails a step with a missing required parameter', () => {
    expect(errors(withSteps((s) => (s[1] = { type: 'header' })))).toMatch(/id_aliases/)
  })
  it('fails a detect step that has no detection rule', () => {
    expect(errors(withSteps((s) => (s[0] = { type: 'detect' })))).toMatch(/headers|file_name_regex|detect/i)
  })
  it('fails a source without a target step', () => {
    expect(errors(withSteps((s) => s.pop()))).toMatch(/target/)
  })
  it('fails steps that are out of order', () => {
    expect(errors(withSteps((s) => s.reverse()))).toMatch(/order|before/i)
  })
  it('fails a repeated single-use step', () => {
    expect(errors(withSteps((s) => s.splice(2, 0, { type: 'header', id_aliases: ['Employee ID'] })))).toMatch(/header.*once|once.*header/i)
  })
  it('allows several lookup, derive and filter steps in any order between clean and target', () => {
    const b = withSteps((s) =>
      s.splice(
        5,
        0,
        { type: 'derive', column: 'a', sql: "'x'" },
        { type: 'lookup', table: 'map', key: 'employee_id', outputs: [{ column: 'v', from: 'value' }], on_missing: 'default' },
        { type: 'filter', sql: 'a IS NOT NULL' },
        { type: 'derive', column: 'b', sql: 'a' },
      ),
    )
    expect(errors({ ...b, semantic: { lookups: [{ id: 'map', rows: [] }] } })).toBe('')
  })
  it('fails a lookup that points at a missing lookup table', () => {
    const b = withSteps((s) => s.splice(5, 0, { type: 'lookup', table: 'ghost', key: 'employee_id', outputs: [{ column: 'v', from: 'value' }], on_missing: 'reject' }))
    expect(errors(b)).toMatch(/unknown lookup table "ghost"/)
  })
  it('fails an unknown on_missing mode', () => {
    const b = withSteps((s) => s.splice(5, 0, { type: 'lookup', table: 'map', key: 'employee_id', outputs: [{ column: 'v', from: 'value' }], on_missing: 'shrug' }))
    expect(errors({ ...b, semantic: { lookups: [{ id: 'map', rows: [] }] } })).toMatch(/on_missing/)
  })
  it('fails a regex that does not compile', () => {
    expect(errors(withSteps((s) => (s[0] = { type: 'detect', file_name_regex: '(' })))).toMatch(/regular expression/i)
    expect(errors(withSteps((s) => (s[2] = { type: 'period', try: [{ from: 'file_name', pattern: '[' }] })))).toMatch(/regular expression/i)
  })
  it('fails a period pattern without year and month groups', () => {
    expect(errors(withSteps((s) => (s[2] = { type: 'period', try: [{ from: 'file_name', pattern: '(\\d{6})' }] })))).toMatch(/year.*month/i)
  })
  it('fails a period source of kind column without a column', () => {
    expect(errors(withSteps((s) => (s[2] = { type: 'period', try: [{ from: 'column' }] })))).toMatch(/column/)
  })
  it('fails two columns with the same id and a target that uses an unknown column', () => {
    const dup = withSteps((s) => (s[3] = { type: 'columns', columns: [{ id: 'employee_id', from: ['A'], type: 'text' }, { id: 'employee_id', from: ['B'], type: 'text' }] }))
    expect(errors(dup)).toMatch(/duplicate column "employee_id"/)
    const bad = withSteps((s) => (s[5] = { type: 'target', table: 'people', dedupe_key: ['ghost_col'], replace_by: ['period'] }))
    expect(errors(bad)).toMatch(/unknown column "ghost_col"/)
  })
  it('fails duplicate source ids', () => {
    const b = bundle()
    ;(b.pipeline.sources as unknown[]).push(source())
    expect(errors(b)).toMatch(/duplicate id "people"/)
  })
})
