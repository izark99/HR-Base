import type { DashboardConfig, I18nConfig, PipelineConfig, ReportConfig, SemanticConfig } from '../config/types'
import { CURRENT_SCHEMA_VERSION } from '../config/validate'
import type { Bundle } from './api'

/** The four editable sections plus i18n overrides: what the screens hold in state. */
export interface ConfigParts {
  pipeline: PipelineConfig
  semantic: SemanticConfig
  report: ReportConfig
  dashboard: DashboardConfig
  i18n: I18nConfig
}
export type Lookups = Record<string, Record<string, unknown>[]>

export const toBundle = (p: ConfigParts): Bundle => ({ schema_version: CURRENT_SCHEMA_VERSION, pipeline: p.pipeline, semantic: p.semantic, report: p.report, dashboard: p.dashboard, i18n: p.i18n })

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'object' && Object.keys(v).length === 0)

/** A section the server has never seen (a new draft is `{}` per section) falls back to the app's own default. */
export function fromBundle(bundle: Bundle | null, defaults: ConfigParts): ConfigParts {
  const pick = <K extends keyof ConfigParts>(k: K): ConfigParts[K] => (bundle && !isEmpty(bundle[k]) ? (bundle[k] as ConfigParts[K]) : defaults[k])
  return { pipeline: pick('pipeline'), semantic: pick('semantic'), report: pick('report'), dashboard: pick('dashboard'), i18n: pick('i18n') }
}

/** Same content, whatever the key order (a draft that came back from the server must not look edited). */
export function sameBundle(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b)
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'null'
}

/** Lookup tables the user imported live in the config (semantic.lookups) so they publish and survive a reload. */
export function lookupsFromSemantic(semantic: SemanticConfig, ids: readonly string[]): Lookups {
  const out: Lookups = Object.fromEntries(ids.map((id) => [id, []]))
  for (const l of semantic.lookups ?? []) out[l.id] = l.rows
  return out
}
/** Writes imported rows into semantic.lookups. A lookup with no rows is left as it is (an empty table has no columns to check). */
export function lookupsToSemantic(semantic: SemanticConfig, lookups: Lookups): SemanticConfig {
  const list = [...(semantic.lookups ?? [])]
  for (const [id, rows] of Object.entries(lookups)) {
    if (rows.length === 0) continue
    const at = list.findIndex((l) => l.id === id)
    const columns = list[at]?.columns ?? Object.keys(rows[0] ?? {})
    const next = { id, columns, rows }
    if (at >= 0) list[at] = next
    else list.push(next)
  }
  return { ...semantic, lookups: list }
}
