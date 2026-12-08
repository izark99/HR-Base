// @vitest-environment node
// Gate G1 core: the default preset plus the imported lookup CSVs turns the raw sample files into the expected clean tables.
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LOOKUP_IDS, DEFAULT_PIPELINE } from '../config/presets/pipeline'
import { validateConfigBundle } from '../config/validate'
import { compareCsv } from './compare'
import { createNodeSql } from './duckdb-node'
import type { SqlEngine } from './sql'
import type { CleanStore } from './store'
import { TESTCASE_ROOT, csvRows, loadDataset, readText } from './testkit'

const root = TESTCASE_ROOT
const read = readText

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

describe.each([
  ['A', 'pay_item_map.csv'],
  ['B', 'pay_item_map_B.csv'],
  ['C', 'pay_item_map_B.csv'],
])('dataset %s through the default preset', (ds, payMap) => {
  let store: CleanStore
  beforeAll(async () => {
    store = await loadDataset(sql, ds, payMap)
  }, 240_000)
  it.each(['hc', 'pay_items', 'grade'])('clean table %s equals the expected file', (table) => {
    const expected = read(join(root, 'expected', ds, 'clean', `${table}.csv`))
    const diffs = compareCsv(store.exportCsv(table === 'pay_items' ? 'pay_items' : table), expected)
    expect(diffs).toEqual([])
  })
})
