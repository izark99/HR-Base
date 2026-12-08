// Step registry: the one place that knows the pipeline step types, their order rules and the checks that a JSON Schema
// cannot express. Runtime handlers for each type are added by later tasks (T1.2 onwards) and registered by type.
import type { PipelineSource, PipelineStep, StepType } from '../config/types'

export interface StepSpec {
  type: StepType
  /** Steps run in non-decreasing phase order. */
  phase: number
  /** At most one per source. */
  once: boolean
  /** Every source needs one. */
  required: boolean
}

const spec = (type: StepType, phase: number, once: boolean, required: boolean): StepSpec => ({ type, phase, once, required })

/** Listed in canonical pipeline order. */
export const STEP_REGISTRY: Record<StepType, StepSpec> = {
  detect: spec('detect', 1, true, true),
  header: spec('header', 2, true, true),
  period: spec('period', 3, true, true),
  columns: spec('columns', 4, true, true),
  clean: spec('clean', 5, true, false),
  lookup: spec('lookup', 6, false, false),
  derive: spec('derive', 6, false, false),
  filter: spec('filter', 6, false, false),
  unpivot: spec('unpivot', 6, true, false),
  pii: spec('pii', 6, true, false),
  target: spec('target', 7, true, true),
}
export const STEP_TYPES = Object.keys(STEP_REGISTRY) as StepType[]
export const isStepType = (s: string): s is StepType => Object.hasOwn(STEP_REGISTRY, s)

/** Columns every row has without being declared. `source` is the source id. */
export const IMPLICIT_COLUMNS = ['period', 'source'] as const

function regexError(pattern: string | undefined): string | null {
  if (pattern === undefined) return null
  try {
    new RegExp(pattern, 'u')
    return null
  } catch (e) {
    return `invalid regular expression "${pattern}" (${e instanceof Error ? e.message : 'error'})`
  }
}

/** Columns a source has after each step, used to check that later steps only name columns that exist. */
function sourceErrors(src: PipelineSource, lookupIds: Set<string>): string[] {
  const out: string[] = []
  const at = (i: number, step: PipelineStep) => `pipeline.sources.${src.id}.steps.${i} (${step.type})`
  const seen = new Set<StepType>()
  let phase = 0
  const known = new Set<string>(IMPLICIT_COLUMNS)

  src.steps.forEach((step, i) => {
    const s = STEP_REGISTRY[step.type]
    if (s.once && seen.has(step.type)) out.push(`${at(i, step)}: step "${step.type}" is allowed once per source`)
    seen.add(step.type)
    if (s.phase < phase) out.push(`${at(i, step)}: out of order, "${step.type}" must come before the steps that precede it`)
    phase = Math.max(phase, s.phase)
    const need = (col: string | undefined, what: string) => {
      if (col !== undefined && !known.has(col)) out.push(`${at(i, step)}: ${what} uses unknown column "${col}"`)
    }

    switch (step.type) {
      case 'detect': {
        const e = regexError(step.file_name_regex)
        if (e) out.push(`${at(i, step)}: ${e}`)
        break
      }
      case 'period':
        for (const c of step.try) {
          const e = regexError(c.pattern)
          if (e) out.push(`${at(i, step)}: ${e}`)
          else if (c.from !== 'column') {
            if (c.pattern === undefined) out.push(`${at(i, step)}: "${c.from}" needs a pattern`)
            else if (!/\(\?<year>/.test(c.pattern) || !/\(\?<month>/.test(c.pattern)) out.push(`${at(i, step)}: pattern needs named groups year and month`)
          } else if (c.column === undefined) out.push(`${at(i, step)}: "column" needs a column name`)
        }
        break
      case 'columns':
        for (const c of step.columns) {
          if (known.has(c.id)) out.push(`${at(i, step)}: duplicate column "${c.id}"`)
          known.add(c.id)
        }
        break
      case 'clean':
        need(step.skip_rows_without, 'skip_rows_without')
        break
      case 'lookup': {
        if (!lookupIds.has(step.table)) out.push(`${at(i, step)}: unknown lookup table "${step.table}"`)
        need(step.key, 'key')
        for (const o of step.outputs) known.add(o.column)
        break
      }
      case 'derive':
        known.add(step.column)
        break
      case 'unpivot':
        known.add(step.name_column)
        known.add(step.value_column)
        break
      case 'pii':
        for (const c of step.columns) need(c, 'columns')
        break
      case 'target':
        for (const c of step.columns ?? []) need(c, 'columns')
        for (const c of step.dedupe_key ?? []) need(c, 'dedupe_key')
        for (const c of step.replace_by ?? []) need(c, 'replace_by')
        break
      case 'header':
      case 'filter':
        break
    }
  })

  for (const t of STEP_TYPES) {
    if (STEP_REGISTRY[t].required && !seen.has(t)) out.push(`pipeline.sources.${src.id}: missing required step "${t}"`)
  }
  if (src.steps.at(-1)?.type !== 'target' && seen.has('target')) out.push(`pipeline.sources.${src.id}: "target" must be the last step`)
  return out
}

/** Checks of the pipeline section that go beyond the JSON Schema. */
export function pipelineErrors(sources: PipelineSource[] | undefined, lookupIds: Set<string>): string[] {
  return (sources ?? []).flatMap((s) => sourceErrors(s, lookupIds))
}
