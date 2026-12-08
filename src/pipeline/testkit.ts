// Shared by tests and gates (Node only): runs a sample dataset through the default preset exactly like the acceptance
// run does, with the lookup tables imported from testcase/config/*.csv the way the owner imports them.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { readWorkbook } from '../workers/data-core'
import { parseCsv } from './csv'
import { hashBytes } from './hash'
import { runFile, type RunContext } from './run'
import type { SqlEngine } from './sql'
import { CleanStore } from './store'

export const TESTCASE_ROOT = join(import.meta.dirname, '../../testcase')
export const readText = (p: string) => readFileSync(p, 'utf8')
export const csvRows = (name: string) => parseCsv(readText(join(TESTCASE_ROOT, 'config', name)))

/** Pay item map per dataset (B and C have the housing column). */
export const PAY_MAP: Record<string, string> = { A: 'pay_item_map.csv', B: 'pay_item_map_B.csv', C: 'pay_item_map_B.csv' }

export function lookupRows(payMap: string): RunContext['lookups'] {
  return {
    status_map: csvRows('status_map.csv'),
    gender_map: csvRows('gender_map.csv'),
    recruit_reason_map: csvRows('recruit_reason_map.csv'),
    resign_reason_map: csvRows('resign_reason_map.csv'),
    pay_item_map: csvRows(payMap),
  }
}

export async function loadDataset(sql: SqlEngine, ds: string, payMap: string): Promise<CleanStore> {
  const ctx: RunContext = { sources: DEFAULT_PIPELINE.sources ?? [], lookups: lookupRows(payMap), sql }
  const store = new CleanStore()
  const dir = join(TESTCASE_ROOT, 'data', ds, 'raw')
  for (const f of readdirSync(dir).sort()) {
    const buf = readFileSync(join(dir, f))
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    const rows = readWorkbook(ab, f).sheets[0]?.rows ?? []
    const r = await runFile(ctx, { fileName: f, rows, hash: await hashBytes(ab) })
    if (!r.ok) throw new Error(`${f}: ${r.errors.join('; ')}`)
    store.apply(r)
  }
  return store
}
