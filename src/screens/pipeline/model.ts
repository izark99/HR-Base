// Pure helpers behind the pipeline screen: step templates, ordering, summaries, field specs. No React here.
import type { Label, PipelineConfig, PipelineSource, PipelineStep, StepType } from '../../config/types'
import { STEP_REGISTRY, STEP_TYPES } from '../../pipeline/registry'

export type Json = Record<string, unknown>
export type Field =
  | { kind: 'text' | 'sql' | 'int' | 'bool' | 'list'; key: string; label: string; mono?: boolean }
  | { kind: 'enum'; key: string; label: string; options: { value: string; label: string }[] }
  | { kind: 'rows'; key: string; label: string; item: Field[]; blank: Json }

const opts = (group: string, values: string[]) => values.map((value) => ({ value, label: `pipeline.opt.${group}.${value}` }))
const COLUMN_TYPES = ['text', 'integer', 'number', 'amount', 'date', 'boolean']

/** What the settings panel shows for each step type. Labels are message keys. */
export const STEP_FIELDS: Record<StepType, Field[]> = {
  detect: [
    { kind: 'text', key: 'file_name_regex', label: 'pipeline.field.file_name_regex', mono: true },
    { kind: 'list', key: 'headers_all', label: 'pipeline.field.headers_all' },
    { kind: 'list', key: 'headers_any', label: 'pipeline.field.headers_any' },
    { kind: 'list', key: 'headers_none', label: 'pipeline.field.headers_none' },
    { kind: 'int', key: 'max_scan_rows', label: 'pipeline.field.max_scan_rows' },
  ],
  header: [
    { kind: 'list', key: 'id_aliases', label: 'pipeline.field.id_aliases' },
    { kind: 'int', key: 'rows', label: 'pipeline.field.rows' },
    { kind: 'int', key: 'max_scan_rows', label: 'pipeline.field.max_scan_rows' },
  ],
  period: [
    {
      kind: 'rows',
      key: 'try',
      label: 'pipeline.field.try',
      blank: { from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' },
      item: [
        { kind: 'enum', key: 'from', label: 'pipeline.field.from', options: opts('from', ['file_name', 'title_cell', 'column']) },
        { kind: 'text', key: 'pattern', label: 'pipeline.field.pattern', mono: true },
        { kind: 'int', key: 'max_rows', label: 'pipeline.field.max_rows' },
        { kind: 'text', key: 'column', label: 'pipeline.field.column' },
      ],
    },
  ],
  columns: [
    {
      kind: 'rows',
      key: 'columns',
      label: 'pipeline.field.columns',
      blank: { id: 'new_column', from: ['Column name'], type: 'text' },
      item: [
        { kind: 'text', key: 'id', label: 'pipeline.field.id' },
        { kind: 'list', key: 'from', label: 'pipeline.field.aliases' },
        { kind: 'enum', key: 'type', label: 'pipeline.field.type', options: opts('type', COLUMN_TYPES) },
        { kind: 'bool', key: 'required', label: 'pipeline.field.required' },
        { kind: 'text', key: 'default', label: 'pipeline.field.default' },
      ],
    },
  ],
  clean: [
    { kind: 'bool', key: 'trim', label: 'pipeline.field.trim' },
    { kind: 'bool', key: 'empty_as_null', label: 'pipeline.field.empty_as_null' },
    { kind: 'text', key: 'skip_rows_without', label: 'pipeline.field.skip_rows_without' },
  ],
  lookup: [
    { kind: 'text', key: 'table', label: 'pipeline.field.table' },
    { kind: 'text', key: 'key', label: 'pipeline.field.key' },
    { kind: 'text', key: 'match', label: 'pipeline.field.match' },
    { kind: 'enum', key: 'on_missing', label: 'pipeline.field.on_missing', options: opts('on_missing', ['default', 'reject']) },
    {
      kind: 'rows',
      key: 'outputs',
      label: 'pipeline.field.outputs',
      blank: { column: 'new_column', from: 'value' },
      item: [
        { kind: 'text', key: 'column', label: 'pipeline.field.out_column' },
        { kind: 'text', key: 'from', label: 'pipeline.field.out_from' },
        { kind: 'text', key: 'default', label: 'pipeline.field.default' },
      ],
    },
  ],
  derive: [
    { kind: 'text', key: 'column', label: 'pipeline.field.out_column' },
    { kind: 'sql', key: 'sql', label: 'pipeline.field.sql' },
  ],
  filter: [{ kind: 'sql', key: 'sql', label: 'pipeline.field.sql' }],
  unpivot: [
    { kind: 'text', key: 'name_column', label: 'pipeline.field.name_column' },
    { kind: 'text', key: 'value_column', label: 'pipeline.field.value_column' },
    { kind: 'enum', key: 'value_type', label: 'pipeline.field.value_type', options: opts('value_type', ['amount', 'number', 'text']) },
    { kind: 'bool', key: 'skip_zero', label: 'pipeline.field.skip_zero' },
    { kind: 'bool', key: 'skip_empty', label: 'pipeline.field.skip_empty' },
    { kind: 'list', key: 'exclude', label: 'pipeline.field.exclude' },
  ],
  pii: [
    { kind: 'list', key: 'columns', label: 'pipeline.field.pii_columns' },
    { kind: 'bool', key: 'drop', label: 'pipeline.field.drop' },
  ],
  target: [
    { kind: 'text', key: 'table', label: 'pipeline.field.table' },
    { kind: 'list', key: 'columns', label: 'pipeline.field.target_columns' },
    { kind: 'list', key: 'dedupe_key', label: 'pipeline.field.dedupe_key' },
    { kind: 'list', key: 'replace_by', label: 'pipeline.field.replace_by' },
  ],
}

/** A valid starting point for each step type. */
export function stepTemplate(type: StepType, lookupIds: string[] = []): PipelineStep {
  switch (type) {
    case 'detect':
      return { type, headers_all: ['Header'] }
    case 'header':
      return { type, id_aliases: ['ID'] }
    case 'period':
      return { type, try: [{ from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' }] }
    case 'columns':
      return { type, columns: [{ id: 'employee_id', from: ['ID'], type: 'text', required: true }] }
    case 'clean':
      return { type, trim: true }
    case 'lookup':
      return { type, table: lookupIds[0] ?? 'lookup', key: 'employee_id', outputs: [{ column: 'value', from: 'value' }], on_missing: 'default' }
    case 'derive':
      return { type, column: 'new_column', sql: '1' }
    case 'filter':
      return { type, sql: 'TRUE' }
    case 'unpivot':
      return { type, name_column: 'raw_item', value_column: 'amount', value_type: 'amount' }
    case 'pii':
      return { type, columns: [], drop: false }
    case 'target':
      return { type, table: 'clean_table', dedupe_key: ['period', 'employee_id'], replace_by: ['period'] }
  }
}

export function newSource(id: string, label: Label): PipelineSource {
  return { id, label, steps: (['detect', 'header', 'period', 'columns', 'target'] as const).map((t) => stepTemplate(t)) }
}

/** Slug that is not used by another source. */
export function freeSourceId(sources: PipelineSource[], base = 'new_source'): string {
  const used = new Set(sources.map((s) => s.id))
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}_${n}`)) return `${base}_${n}`
}

/** Step types that can still be added: single-use steps that are already there are left out. */
export function addableTypes(source: PipelineSource): StepType[] {
  const have = new Set(source.steps.map((s) => s.type))
  return STEP_TYPES.filter((t) => !(STEP_REGISTRY[t].once && have.has(t)))
}

/** Inserts a new step where the registry order wants it: after the last step of an earlier or equal phase. */
export function insertStep(source: PipelineSource, step: PipelineStep): { source: PipelineSource; index: number } {
  const phase = STEP_REGISTRY[step.type].phase
  let index = 0
  source.steps.forEach((s, i) => {
    if (STEP_REGISTRY[s.type].phase <= phase) index = i + 1
  })
  const steps = [...source.steps.slice(0, index), step, ...source.steps.slice(index)]
  return { source: { ...source, steps }, index }
}

export function removeStep(source: PipelineSource, index: number): PipelineSource {
  return { ...source, steps: source.steps.filter((_, i) => i !== index) }
}

/** Moves a step by one place. Returns the same source when the move would break the order of phases. */
export function moveStep(source: PipelineSource, index: number, by: -1 | 1): { source: PipelineSource; index: number } {
  const to = index + by
  const a = source.steps[index]
  const b = source.steps[to]
  if (!a || !b || STEP_REGISTRY[a.type].phase !== STEP_REGISTRY[b.type].phase) return { source, index }
  const steps = [...source.steps]
  steps[index] = b
  steps[to] = a
  return { source: { ...source, steps }, index: to }
}

/** One short line describing a step, built from its settings. */
export function stepSummary(step: PipelineStep): string {
  const join = (v: string[] | undefined) => (v ?? []).join(', ')
  switch (step.type) {
    case 'detect':
      return join(step.headers_all) || join(step.headers_any) || step.file_name_regex || ''
    case 'header':
      return `${step.rows ?? 1} × ${join(step.id_aliases)}`
    case 'period':
      return step.try.map((c) => c.from).join(' → ')
    case 'columns':
      return step.columns.map((c) => c.id).join(', ')
    case 'clean':
      return [step.trim ? 'trim' : '', step.empty_as_null ? 'empty → null' : '', step.skip_rows_without ? `skip rows without ${step.skip_rows_without}` : ''].filter(Boolean).join(', ')
    case 'lookup':
      return `${step.key} → ${step.table} → ${step.outputs.map((o) => o.column).join(', ')}`
    case 'derive':
      return step.column
    case 'filter':
      return step.sql
    case 'unpivot':
      return `${step.name_column}, ${step.value_column}`
    case 'pii':
      return `${join(step.columns)}${step.drop ? ' (dropped)' : ''}`
    case 'target':
      return step.table
  }
}

/** Errors of validateConfigBundle that belong to one source (by id in registry errors, by index in schema errors). */
export function errorsForSource(errors: string[], config: PipelineConfig, index: number): string[] {
  const id = config.sources?.[index]?.id
  return errors.filter((e) => (id !== undefined && e.includes(`pipeline.sources.${id}`)) || e.startsWith(`/pipeline/sources/${index}/`) || e.startsWith(`/pipeline/sources/${index}:`))
}

/** List text: one item per line. */
export const listToText = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : '')
export const textToList = (s: string): string[] => s.split('\n').map((x) => x.trim()).filter((x) => x !== '')

/** Sets or clears one key of a step. Empty text, empty lists and undefined remove the key. */
export function setKey<T extends Json>(obj: T, key: string, value: unknown): T {
  const next: Json = Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key))
  if (!(value === undefined || value === '' || (Array.isArray(value) && value.length === 0))) next[key] = value
  return next as T
}
