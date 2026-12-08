import { describe, expect, it } from 'vitest'
import type { LookupStep } from '../config/types'
import type { PipelineRow } from './columns'
import { parseCsv } from './csv'
import { applyLookup } from './lookup'

const row = (values: PipelineRow['values'], n = 1): PipelineRow => ({ row: n, values, rest: {}, issues: [] })
const step = (s: Partial<LookupStep> = {}): LookupStep => ({
  type: 'lookup',
  table: 'gender',
  key: 'gender_raw',
  outputs: [{ column: 'gender', from: 'value', default: 'Unknown' }],
  on_missing: 'default',
  ...s,
})
const table = [
  { raw: 'M', value: 'Male' },
  { raw: 'F', value: 'Female' },
  { raw: '', value: 'Blank' },
]

describe('applyLookup', () => {
  it('adds the output columns for a matching key', () => {
    const r = applyLookup(step(), [row({ gender_raw: 'F' })], table)
    expect(r[0]?.values).toMatchObject({ gender_raw: 'F', gender: 'Female' })
  })
  it('matches on the trimmed text, exactly (case matters)', () => {
    const r = applyLookup(step(), [row({ gender_raw: ' M ' }), row({ gender_raw: 'm' })], table)
    expect(r.map((x) => x.values['gender'])).toEqual(['Male', 'Unknown'])
  })
  it('an empty or missing key matches a row whose key is empty', () => {
    const r = applyLookup(step(), [row({ gender_raw: '' }), row({ gender_raw: null })], table)
    expect(r.map((x) => x.values['gender'])).toEqual(['Blank', 'Blank'])
  })
  it('uses the default for an unknown key, null when there is none', () => {
    const noDefault = step({ outputs: [{ column: 'gender', from: 'value' }] })
    expect(applyLookup(noDefault, [row({ gender_raw: 'Q' })], table)[0]?.values['gender']).toBeNull()
  })
  it('rejects the row when on_missing is reject', () => {
    const r = applyLookup(step({ on_missing: 'reject' }), [row({ gender_raw: 'Q' }, 7)], table)
    expect(r[0]?.issues).toEqual(['lookup "gender": no row for gender_raw = "Q"'])
  })
  it('matches on another table column and fills several outputs', () => {
    const t = [{ source_item: 'Base', item_code: 'BASE', bucket: 'B' }]
    const s = step({
      table: 'pay',
      key: 'raw_item',
      match: 'source_item',
      outputs: [{ column: 'item_code', from: 'item_code', default: '' }, { column: 'bucket', from: 'bucket', default: '' }],
    })
    const r = applyLookup(s, [row({ raw_item: 'Base' }), row({ raw_item: 'Other' })], t)
    expect(r.map((x) => [x.values['item_code'], x.values['bucket']])).toEqual([['BASE', 'B'], ['', '']])
  })
  it('the first row wins when a key is listed twice', () => {
    const r = applyLookup(step(), [row({ gender_raw: 'M' })], [{ raw: 'M', value: 'First' }, { raw: 'M', value: 'Second' }])
    expect(r[0]?.values['gender']).toBe('First')
  })
  it('does not change the input rows', () => {
    const input = [row({ gender_raw: 'M' })]
    applyLookup(step(), input, table)
    expect(input[0]?.values).toEqual({ gender_raw: 'M' })
  })
})

describe('parseCsv', () => {
  it('reads a header and rows, drops the byte order mark and handles CRLF', () => {
    expect(parseCsv('﻿raw,value\r\nNam,Male\r\n,Unspecified\r\n')).toEqual([
      { raw: 'Nam', value: 'Male' },
      { raw: '', value: 'Unspecified' },
    ])
  })
  it('handles quotes, commas and newlines inside quotes', () => {
    expect(parseCsv('a,b\n"x,1","he said ""hi""\nsecond"\n')).toEqual([{ a: 'x,1', b: 'he said "hi"\nsecond' }])
  })
  it('skips blank lines and fills short rows with empty text', () => {
    expect(parseCsv('a,b\n\n1\n')).toEqual([{ a: '1', b: '' }])
  })
  it('returns nothing for an empty file and rejects a repeated header', () => {
    expect(parseCsv('')).toEqual([])
    expect(() => parseCsv('a,a\n1,2')).toThrow(/repeated/)
  })
})
