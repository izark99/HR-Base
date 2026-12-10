// From one year's data to a report model: load the year into a fresh engine, evaluate the report config on it (R26:
// the summary sheets come from that year alone) and add the document facts. The same function serves the one-run
// build and every monthly run.
import { SEMANTIC_BASE_TABLES } from '../config/presets/semantic'
import type { ReportConfig, SemanticConfig } from '../config/types'
import type { Lang } from '../i18n/i18n'
import type { SqlEngine } from '../pipeline/sql'
import { checkDimension, createDatasets } from '../semantic/datasets'
import { loadLookups, loadSettings, loadTable } from '../semantic/load'
import type { YearData } from './contract'
import { renderReport } from './tables'
import { toBaseTables } from './year-data'
import type { ReportModel } from './write'

export class YearLoadError extends Error {}

/** Loads the year's base tables, lookups and settings and creates the semantic views. Returns the dataset tables. */
export async function loadYear(sql: SqlEngine, semantic: SemanticConfig, year: YearData): Promise<string[]> {
  return loadYears(sql, semantic, [year])
}

/** The same for several years at once: the dashboard computes over every loaded year (R28). */
export async function loadYears(sql: SqlEngine, semantic: SemanticConfig, years: readonly YearData[]): Promise<string[]> {
  const base = toBaseTables(years)
  for (const t of ['hc', 'pay_items', 'grade'] as const) {
    const rows = base[t]
    // A table without rows still needs its columns for the views
    const columns = rows[0] ? Object.keys(rows[0]) : t === 'hc' ? ['period', 'employee_id', 'status'] : t === 'grade' ? ['period', 'employee_id', 'grade'] : ['period', 'employee_id', 'source', 'raw_item', 'amount']
    await loadTable(sql, t, columns, rows)
  }
  await loadLookups(sql, semantic.lookups ?? [])
  await loadSettings(sql, semantic.settings)
  const made = await createDatasets(sql, semantic.datasets ?? [], SEMANTIC_BASE_TABLES)
  if (made.errors.length > 0) throw new YearLoadError(made.errors.map((e) => JSON.stringify(e)).join('; '))
  for (const d of semantic.dimensions ?? []) await checkDimension(sql, d, made.tables)
  return made.tables
}

export interface BuildOptions {
  lang: Lang
  configVersion: number | null
  generatedAt: string
  /** README lines after the standard ones (run notices). */
  notes?: string[]
}

export async function buildReportModel(sql: SqlEngine, semantic: SemanticConfig, report: ReportConfig, year: YearData, opts: BuildOptions): Promise<ReportModel> {
  const tables = await loadYear(sql, semantic, year)
  const sheets = await renderReport(sql, semantic, report, { lang: opts.lang, tables })
  const confidential = report.confidential_label ? (opts.lang === 'vi' ? report.confidential_label.vi : report.confidential_label.en) : 'Confidential'
  return {
    lang: opts.lang,
    title: `${opts.lang === 'vi' ? 'Báo cáo nhân sự năm' : 'HR-Base yearly report'} ${year.year}`,
    confidential,
    generatedAt: opts.generatedAt,
    configVersion: opts.configVersion,
    year,
    sheets,
    notes: [...(report.note ? [report.note] : []), ...(opts.notes ?? [])],
  }
}
