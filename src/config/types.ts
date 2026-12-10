/** TypeScript view of the config bundle. The JSON Schemas in public/schema/*.json are the source of truth. */
export interface Label {
  vi: string
  en: string
}

export type StepType = 'detect' | 'header' | 'period' | 'columns' | 'clean' | 'lookup' | 'derive' | 'filter' | 'unpivot' | 'pii' | 'target'
export type ColumnType = 'text' | 'integer' | 'number' | 'amount' | 'date' | 'boolean'
export type Scalar = string | number | boolean | null

export interface DetectStep { type: 'detect'; file_name_regex?: string; headers_all?: string[]; headers_any?: string[]; headers_none?: string[]; max_scan_rows?: number }
export interface HeaderStep { type: 'header'; id_aliases: string[]; rows?: number; max_scan_rows?: number; merge?: 'last_non_empty' }
export interface PeriodCandidate { from: 'file_name' | 'title_cell' | 'column'; pattern?: string; max_rows?: number; column?: string }
export interface PeriodStep { type: 'period'; try: PeriodCandidate[] }
export interface ColumnSpec { id: string; from: string[]; type: ColumnType; required?: boolean; default?: Scalar }
export interface ColumnsStep { type: 'columns'; columns: ColumnSpec[] }
export interface CleanStep { type: 'clean'; trim?: boolean; empty_as_null?: boolean; skip_rows_without?: string }
export interface LookupOutput { column: string; from: string; default?: Scalar }
export interface LookupStep { type: 'lookup'; table: string; key: string; match?: string; outputs: LookupOutput[]; on_missing: 'default' | 'reject' }
export interface DeriveStep { type: 'derive'; column: string; sql: string }
export interface FilterStep { type: 'filter'; sql: string; reason?: Label }
export interface UnpivotStep { type: 'unpivot'; name_column: string; value_column: string; exclude?: string[]; value_type?: 'amount' | 'number' | 'text'; skip_zero?: boolean; skip_empty?: boolean }
export interface PiiStep { type: 'pii'; columns: string[]; drop?: boolean }
export interface TargetStep { type: 'target'; table: string; columns?: string[]; dedupe_key?: string[]; replace_by?: string[] }
export type PipelineStep =
  | DetectStep | HeaderStep | PeriodStep | ColumnsStep | CleanStep | LookupStep | DeriveStep | FilterStep | UnpivotStep | PiiStep | TargetStep

export interface PipelineSource {
  id: string
  label: Label
  steps: PipelineStep[]
}
export interface PipelineConfig {
  note?: string
  sources?: PipelineSource[]
}

export type TimeBehaviour = 'flow' | 'stock' | 'rate' | 'average'
export type FilterOp = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not_in' | 'is_null' | 'not_null'
export interface MetricFilter {
  column: string
  op: FilterOp
  value?: Scalar | Scalar[]
}
export type Aggregation = 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max' | 'median' | 'ratio'
export interface Metric {
  id: string
  label: Label
  tier: 1 | 2
  time_behaviour: TimeBehaviour
  higher_is_better: boolean
  format: { kind: 'number' | 'percent' | 'money'; decimals?: number }
  /** Tier 1. `ratio` divides two other metrics (numerator and denominator) and needs no dataset. */
  form?: { dataset?: string; aggregation: Aggregation; column?: string; filters?: MetricFilter[]; numerator?: string; denominator?: string }
  expression?: string
  thresholds?: { warn?: number; alert?: number }
}
export interface SemanticConfig {
  note?: string
  datasets?: ({ id: string; label: Label; /** Column holding YYYY-MM; default 'period'; null = timeless (windows ignore it). */ period_column?: string | null } & ({ table: string; sql?: never } | { sql: string; table?: never }))[]
  dimensions?: { id: string; label: Label; dataset: string; column?: string; expression?: string; sort?: string[]; bins?: { label: Label; min?: number; max?: number }[] }[]
  metrics?: Metric[]
  data_quality?: { id: string; label: Label; sql: string; severity: 'fail' | 'warn' | 'info'; message?: Label }[]
  lookups?: { id: string; /** Column names; lets an empty lookup be checked. */ columns?: string[]; rows: Record<string, unknown>[] }[]
  settings?: { min_group_size?: number; months_guaranteed?: number; pii_switch?: boolean; turnover_alert?: number; money_unit?: 'dong' | 'thousand' | 'million' | 'billion' }
}

export type ReportValue = 'month' | 'last' | 'window'
export interface ReportBlock {
  id: string
  type: 'title' | 'summary_table' | 'kpi' | 'notes' | 'data_quality'
  metrics?: string[]
  dimension?: string
  text?: Label
  /** Excel table name (summary_table, data_quality). */
  table?: string
  /** monthly: a row per month; groups: a row per dimension group; items: a row per listed metric. */
  layout?: 'monthly' | 'groups' | 'items' | 'compare' | 'trend'
  /** compare: headers of Current, Prior, Change, Change %; trend: headers of Months and Window. */
  labels?: Label[]
  /** compare and trend: the window and the comparison this table always uses (the sheet's name says which); the screen supplies only the month. Without them the on-screen controls apply. */
  view?: 'month' | 'qtd' | 'ytd' | '12m' | 'year'
  compare_to?: 'sply' | 'previous' | 'none'
  /** trend: the words of the Window column. */
  window_labels?: { complete: Label; partial: Label }
  /** Months with a value for this metric are the rows (monthly); its last month is what `last` means. */
  period_metric?: string
  first_label?: Label
  value_label?: Label
  dimensions?: { id: string; label: Label }[]
  skip_empty?: boolean
  all_bins?: boolean
  columns?: { label: Label; metric: string; value?: ReportValue }[]
  items?: { label: Label; metric: string; value?: 'last' | 'window' }[]
}
export interface ReportConfig {
  note?: string
  confidential_label?: Label
  sheets?: { id: string; title: Label; blocks?: ReportBlock[] }[]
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
  /** Metrics on the right axis of a combo chart. */
  secondary?: string[]
  /** Time step when there is no category dimension (default month). */
  grain?: 'month' | 'quarter' | 'year'
  sort?: 'dimension' | 'value_desc' | 'value_asc'
  text?: Label
}
export interface DashboardConfig {
  note?: string
  /** How many yearly reports the dashboard keeps loaded (default 5). */
  report_limit?: number
  time_defaults?: { window?: 'as_of' | 'month' | 'qtd' | 'ytd' | '12m' | 'year'; compare?: 'sply' | 'previous' | 'none' }
  /** Excel/CSV export: report-shaped sheets over every loaded year at the time controls. */
  export?: { title?: Label; confidential_label?: Label; sheets?: ReportConfig['sheets'] }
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
