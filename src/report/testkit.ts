// Shared by report tests and the gate (Node only): reads the oracle's xlsx files and prepares a semantic context from
// base tables, the same way the dashboard will.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SEMANTIC, SEMANTIC_BASE_TABLES } from '../config/presets/semantic'
import type { Scalar, SemanticConfig } from '../config/types'
import { createNodeSql } from '../pipeline/duckdb-node'
import type { SqlEngine } from '../pipeline/sql'
import { PAY_MAP, TESTCASE_ROOT, csvRows } from '../pipeline/testkit'
import { checkDimension, createDatasets } from '../semantic/datasets'
import { loadLookups, loadSettings, loadTable } from '../semantic/load'
import { readWorkbook, type SheetData } from '../workers/data-core'

export const expectedFile = (ds: string, name: string): string => join(TESTCASE_ROOT, 'expected', ds, name)

export function readSheets(path: string): SheetData[] {
  const buf = readFileSync(path)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  return readWorkbook(ab, path.split('/').pop() ?? 'file.xlsx').sheets
}

export interface BaseTables {
  hc: Record<string, Scalar>[]
  pay_items: Record<string, Scalar>[]
  grade: Record<string, Scalar>[]
}

/** The semantic context of a dataset: base tables loaded, lookups and settings imported from testcase/config. */
export async function prepareSemantic(ds: string, base: BaseTables): Promise<{ sql: SqlEngine; semantic: SemanticConfig; tables: string[] }> {
  const sql = await createNodeSql()
  for (const t of ['hc', 'pay_items', 'grade'] as const) {
    const rows = base[t]
    await loadTable(sql, t, Object.keys(rows[0] ?? {}), rows)
  }
  const semantic = datasetSemantic(ds)
  await loadLookups(sql, semantic.lookups ?? [])
  await loadSettings(sql, semantic.settings)
  const made = await createDatasets(sql, semantic.datasets ?? [], SEMANTIC_BASE_TABLES)
  if (made.errors.length > 0) throw new Error(JSON.stringify(made.errors))
  for (const d of semantic.dimensions ?? []) await checkDimension(sql, d, made.tables)
  return { sql, semantic, tables: made.tables }
}

/** The default semantic preset with the lookups and settings of a dataset imported from testcase/config, as the owner imports them. */
export function datasetSemantic(ds: string): SemanticConfig {
  const settings = Object.fromEntries(csvRows('settings.csv').map((r) => [r['setting'], Number(r['value'])]))
  return {
    ...DEFAULT_SEMANTIC,
    lookups: [{ id: 'pay_item_map', rows: csvRows(PAY_MAP[ds] ?? '') }, { id: 'job_map', rows: csvRows('job_map.csv') }],
    settings: { ...DEFAULT_SEMANTIC.settings, months_guaranteed: settings['months_guaranteed'] ?? 12, min_group_size: settings['min_group_size'] ?? 1, turnover_alert: settings['turnover_alert'] ?? 0.2 },
  }
}
