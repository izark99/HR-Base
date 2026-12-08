/** TypeScript view of the config bundle. The JSON Schemas in public/schema/*.json are the source of truth. */
export interface Label {
  vi: string
  en: string
}

export type StepType = 'detect' | 'header' | 'columns' | 'clean' | 'lookup' | 'derive' | 'filter' | 'unpivot' | 'period' | 'pii' | 'target'

export interface PipelineSource {
  id: string
  label: Label
  detect?: { file_name_regex?: string; header_aliases?: string[] }
  period?: { from?: 'file_name' | 'title_cell' | 'column'; pattern?: string; cell?: string; column?: string }
  header?: { id_aliases?: string[]; max_scan_rows?: number; merge_rows?: 'last_non_empty' }
  columns?: { id: string; from: string[]; type: 'text' | 'integer' | 'number' | 'date' | 'boolean'; required?: boolean }[]
  steps?: ({ type: StepType } & Record<string, unknown>)[]
  pii?: { drop?: boolean; columns?: string[] }
  target?: { table: string; dedupe_key?: string[] }
}
export interface PipelineConfig {
  note?: string
  sources?: PipelineSource[]
}

export type TimeBehaviour = 'flow' | 'stock' | 'rate' | 'average'
export interface Metric {
  id: string
  label: Label
  tier: 1 | 2
  time_behaviour: TimeBehaviour
  higher_is_better: boolean
  format: { kind: 'number' | 'percent' | 'money'; decimals?: number }
  form?: { dataset: string; aggregation: string; column?: string; filters?: Record<string, unknown>[]; numerator?: string; denominator?: string }
  expression?: string
  thresholds?: { warn?: number; alert?: number }
}
export interface SemanticConfig {
  note?: string
  datasets?: ({ id: string; label: Label } & ({ table: string; sql?: never } | { sql: string; table?: never }))[]
  dimensions?: { id: string; label: Label; dataset: string; column?: string; expression?: string; sort?: string[]; bins?: { label: Label; min?: number; max?: number }[] }[]
  metrics?: Metric[]
  data_quality?: { id: string; label: Label; sql: string; severity: 'error' | 'warning' | 'info'; message?: Label }[]
  lookups?: { id: string; rows: Record<string, unknown>[] }[]
  settings?: { min_group_size?: number; months_guaranteed?: number; pii_switch?: boolean; turnover_alert?: number; money_unit?: 'dong' | 'thousand' | 'million' | 'billion' }
}

export interface ReportConfig {
  note?: string
  confidential_label?: Label
  sheets?: { id: string; title: Label; blocks?: { id: string; type: 'title' | 'summary_table' | 'kpi' | 'notes'; metrics?: string[]; dimension?: string; text?: Label }[] }[]
}

export interface DashboardCard {
  id: string
  type: 'kpi' | 'chart' | 'table' | 'text'
  title?: Label
  grid: { x: number; y: number; w: number; h: number }
  metric?: string
  metrics?: string[]
  dimension?: string
  series?: string
  chart?: 'bar' | 'stacked' | 'horizontal' | 'line' | 'area' | 'combo' | 'donut' | 'heatmap'
  top_n?: number
  comparison?: 'sply' | 'previous' | 'none'
  sparkline?: boolean
  text?: Label
}
export interface DashboardConfig {
  note?: string
  time_defaults?: { window?: 'as_of' | 'month' | 'qtd' | 'ytd' | '12m' | 'year'; compare?: 'sply' | 'previous' | 'none' }
  filters?: { id: string; dimension: string; label: Label }[]
  pages?: { id: string; title: Label; cards?: DashboardCard[] }[]
}

export interface I18nConfig {
  note?: string
  overrides?: Record<string, Label>
}

export interface ConfigBundle {
  schema_version: number
  pipeline?: PipelineConfig
  semantic?: SemanticConfig
  report?: ReportConfig
  dashboard?: DashboardConfig
  i18n?: I18nConfig
}
