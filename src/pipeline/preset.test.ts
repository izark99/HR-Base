// @vitest-environment node
// Gate G1 core: the default preset plus the imported lookup CSVs turns the raw sample files into the expected clean tables.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LOOKUP_IDS, DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { validateConfigBundle } from '../config/validate'
import { readWorkbook } from '../workers/data-core'
import { compareCsv } from './compare'
import { parseCsv } from './csv'
import { createNodeSql } from './duckdb-node'
import { hashBytes } from './hash'
import { runFile, type RunContext } from './run'
import type { SqlEngine } from './sql'
import { CleanStore } from './store'

const root = join(import.meta.dirname, '../../testcase')
const read = (p: string) => readFileSync(p, 'utf8')
const csvRows = (name: string) => parseCsv(read(join(root, 'config', name)))

describe('compareCsv', () => {
  it('equal texts, numbers that differ only in format', () => {
    expect(compareCsv('a,b\n1,x\n', 'a,b\r\n1.0,x\r\n')).toEqual([])
  })
  it('reports header, count and cell differences', () => {
    expect(compareCsv('a\n1\n', 'b\n1\n')[0]).toMatch(/header differs/)
    expect(compareCsv('a\n1\n2\n', 'a\n1\n')[0]).toMatch(/row count 2 vs expected 1/)
    expect(compareCsv('a,b\n1,x\n', 'a,b\n1,y\n')).toEqual(['row 2, column b: "x" vs expected "y"'])
    expect(compareCsv('a\n1.5\n', 'a\n1.6\n')).toHaveLength(1)
  })
})

describe('default preset', () => {
  it('is a valid config with the lookup tables it needs', () => {
    const bundle = { schema_version: 1, pipeline: DEFAULT_PIPELINE, semantic: { lookups: DEFAULT_LOOKUP_IDS.map((id) => ({ id, rows: [] })) } }
    expect(validateConfigBundle(bundle)).toEqual([])
  })
  it('has no fixture values: no file-name prefixes, employee IDs or sample item names', () => {
    const text = JSON.stringify(DEFAULT_PIPELINE)
    expect(text).not.toMatch(/NHANSU|LUONG_|BAOHIEM|BACLUONG|THUNHAPKHAC|NV\d{4}|file_name_regex/)
    for (const f of ['pay_item_map.csv', 'pay_item_map_B.csv']) for (const r of csvRows(f)) expect(text, r['source_item']).not.toContain(JSON.stringify(r['source_item']))
  })
})

let sql: SqlEngine
beforeAll(async () => {
  sql = await createNodeSql()
}, 60_000)

async function loadDataset(ds: string, payMap: string): Promise<CleanStore> {
  const lookups: RunContext['lookups'] = {
    status_map: csvRows('status_map.csv'),
    gender_map: csvRows('gender_map.csv'),
    recruit_reason_map: csvRows('recruit_reason_map.csv'),
    resign_reason_map: csvRows('resign_reason_map.csv'),
    pay_item_map: csvRows(payMap),
  }
  const ctx: RunContext = { sources: DEFAULT_PIPELINE.sources ?? [], lookups, sql }
  const store = new CleanStore()
  const dir = join(root, 'data', ds, 'raw')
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

describe.each([
  ['A', 'pay_item_map.csv'],
  ['B', 'pay_item_map_B.csv'],
  ['C', 'pay_item_map_B.csv'],
])('dataset %s through the default preset', (ds, payMap) => {
  let store: CleanStore
  beforeAll(async () => {
    store = await loadDataset(ds, payMap)
  }, 240_000)
  it.each(['hc', 'pay_items', 'grade'])('clean table %s equals the expected file', (table) => {
    const expected = read(join(root, 'expected', ds, 'clean', `${table}.csv`))
    const diffs = compareCsv(store.exportCsv(table === 'pay_items' ? 'pay_items' : table), expected)
    expect(diffs).toEqual([])
  })
})
