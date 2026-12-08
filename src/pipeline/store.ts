import type { Scalar } from '../config/types'
import type { FileRunOk } from './run'

export interface LoadRecord {
  sourceId: string
  period: string
  table: string
  fileName: string
  hash: string
  rows: number
}
export interface LoadNotice {
  kind: 'added' | 'replaced' | 'unchanged'
  sourceId: string
  period: string
  table: string
  fileName: string
  /** The file whose rows were replaced (kind replaced). */
  replacedFile?: string
  rowsBefore: number
  rowsAfter: number
}

interface StoredRow {
  sourceId: string
  period: string
  values: Record<string, Scalar>
}
interface TableMeta {
  columns: string[]
  dedupeKey: string[]
}

const cell = (v: Scalar | undefined) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

/**
 * The clean tables of one workspace. Rows remember which source and period loaded them (lineage, never exported), so
 * a re-upload replaces exactly that source and period (R12) and never touches another source's rows in the same table.
 * A byte-identical file for the current load of a source and period is a no-op (R13).
 */
export class CleanStore {
  private data = new Map<string, StoredRow[]>()
  private meta = new Map<string, TableMeta>()
  private records = new Map<string, LoadRecord>()

  apply(run: FileRunOk): LoadNotice {
    const key = `${run.table}|${run.sourceId}|${run.period}`
    const current = this.records.get(key)
    const base = { sourceId: run.sourceId, period: run.period, table: run.table, fileName: run.fileName }
    if (current && current.hash === run.hash) return { kind: 'unchanged', ...base, rowsBefore: current.rows, rowsAfter: current.rows }

    const existing = this.data.get(run.table) ?? []
    const extras = (run.replaceBy ?? []).filter((c) => c !== 'period')
    const tuple = (v: Record<string, Scalar>) => JSON.stringify(extras.map((c) => v[c] ?? null))
    const newTuples = new Set(run.rows.map((r) => tuple(r)))
    const removes = (r: StoredRow) =>
      r.sourceId === run.sourceId && r.period === run.period && (extras.length === 0 || run.rows.length === 0 || newTuples.has(tuple(r.values)))
    const kept = existing.filter((r) => !removes(r))
    const removed = existing.length - kept.length
    this.data.set(run.table, [...kept, ...run.rows.map((values) => ({ sourceId: run.sourceId, period: run.period, values }))])
    this.meta.set(run.table, { columns: run.columns, dedupeKey: run.dedupeKey })
    this.records.set(key, { ...base, hash: run.hash, rows: run.rows.length })
    return current
      ? { kind: 'replaced', ...base, replacedFile: current.fileName, rowsBefore: removed, rowsAfter: run.rows.length }
      : { kind: 'added', ...base, rowsBefore: removed, rowsAfter: run.rows.length }
  }

  rows(table: string): Record<string, Scalar>[] {
    return (this.data.get(table) ?? []).map((r) => r.values)
  }

  loads(): LoadRecord[] {
    return [...this.records.values()].sort((a, b) => a.table.localeCompare(b.table) || a.sourceId.localeCompare(b.sourceId) || a.period.localeCompare(b.period))
  }

  /** CSV of a table in the target's column order, sorted by its dedupe key. LF line ends, header first. */
  exportCsv(table: string): string {
    const meta = this.meta.get(table)
    if (!meta) throw new Error(`Unknown table "${table}"`)
    const text = (v: Scalar | undefined) => (v === null || v === undefined ? '' : String(v))
    const sorted = [...this.rows(table)].sort((a, b) => {
      for (const k of meta.dedupeKey) {
        const x = text(a[k])
        const y = text(b[k])
        if (x !== y) return x < y ? -1 : 1
      }
      return 0
    })
    const lines = [meta.columns.map(cell).join(','), ...sorted.map((r) => meta.columns.map((c) => cell(r[c])).join(','))]
    return lines.join('\n') + '\n'
  }

  clear(): void {
    this.data.clear()
    this.meta.clear()
    this.records.clear()
  }
}
