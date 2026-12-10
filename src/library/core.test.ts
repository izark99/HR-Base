// @vitest-environment node
// T4.1: the report library decides what happens when a yearly report is added (new, replace, no-op, library full).
import { describe, expect, it } from 'vitest'
import { expectedFile, readSheets } from '../report/testkit'
import { readYearlyReport } from '../report/read'
import type { YearData } from '../report/contract'
import { readFileSync } from 'node:fs'
import { DEFAULT_REPORT_LIMIT, addReport, addReportFile, clearLibrary, memoryStore, removeYear, listLibrary, loadYears, type Incoming } from './core'

const year = (ds: string, file: string): YearData => readYearlyReport(readSheets(expectedFile(ds, file)))
const incoming = (y: YearData, hash: string, fileName = `report_${y.year}.xlsx`): Incoming => ({ fileName, hash, data: y })

describe('addReport', () => {
  it('adds a new year, keeps the months and the file facts in the manifest', async () => {
    const store = memoryStore()
    const y = year('B', 'report_2024.xlsx')
    const out = await addReport(store, incoming(y, 'h24'), { limit: 5, now: '2026-12-10T00:00:00Z', configVersion: null })
    expect(out.kind).toBe('added')
    const list = await listLibrary(store)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ year: 2024, fileName: 'report_2024.xlsx', hash: 'h24', configVersion: null, loadedAt: '2026-12-10T00:00:00Z' })
    expect(list[0]?.months).toEqual(['2024-07', '2024-08', '2024-09', '2024-10', '2024-11', '2024-12'])
    expect(list[0]?.hcRows).toBe(y.hc.length)
    expect(await loadYears(store)).toEqual([y])
  })

  it('the same bytes again change nothing (no-op with a notice)', async () => {
    const store = memoryStore()
    const y = year('B', 'report_2024.xlsx')
    await addReport(store, incoming(y, 'h24'), { limit: 5 })
    const before = JSON.stringify(await listLibrary(store))
    const out = await addReport(store, incoming(y, 'h24', 'copy_of_report.xlsx'), { limit: 5, now: 'later' })
    expect(out.kind).toBe('unchanged')
    expect(JSON.stringify(await listLibrary(store))).toBe(before)
  })

  it('a different file for a loaded year replaces it and says what it replaced', async () => {
    const store = memoryStore()
    const y24 = year('B', 'report_2024.xlsx')
    await addReport(store, incoming(y24, 'old'), { limit: 5 })
    const newer: YearData = { ...y24, hc: y24.hc.slice(0, 10), pay: y24.pay.slice(0, 10) }
    const out = await addReport(store, incoming(newer, 'new', 'report_2024_v2.xlsx'), { limit: 5 })
    expect(out.kind).toBe('replaced')
    if (out.kind !== 'replaced') return
    expect(out.previous).toMatchObject({ year: 2024, hash: 'old', fileName: 'report_2024.xlsx' })
    expect(out.entry).toMatchObject({ year: 2024, hash: 'new', fileName: 'report_2024_v2.xlsx' })
    expect(await listLibrary(store)).toHaveLength(1)
    expect((await loadYears(store))[0]?.hc).toHaveLength(10)
  })

  it('replacing works when the library is full (the year is already in it)', async () => {
    const store = memoryStore()
    for (const y of [2021, 2022]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 2 })
    const out = await addReport(store, incoming({ year: 2022, hc: [], pay: [] }, 'h2022b'), { limit: 2 })
    expect(out.kind).toBe('replaced')
  })

  it('a new year in a full library asks which year to drop and stores nothing', async () => {
    const store = memoryStore()
    for (const y of [2021, 2022, 2023]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 3 })
    const out = await addReport(store, incoming({ year: 2024, hc: [], pay: [] }, 'h2024'), { limit: 3 })
    expect(out).toEqual({ kind: 'full', year: 2024, loaded: [2021, 2022, 2023], limit: 3 })
    expect((await listLibrary(store)).map((e) => e.year)).toEqual([2021, 2022, 2023])
  })

  it('dropping a year makes room, and an unknown or equal year to drop is refused', async () => {
    const store = memoryStore()
    for (const y of [2021, 2022, 2023]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 3 })
    const next = incoming({ year: 2024, hc: [], pay: [] }, 'h2024')
    await expect(addReport(store, next, { limit: 3, drop: 1999 })).rejects.toThrow(/not in the library/)
    const out = await addReport(store, next, { limit: 3, drop: 2021 })
    expect(out.kind).toBe('added')
    if (out.kind === 'added') expect(out.dropped).toBe(2021)
    expect((await listLibrary(store)).map((e) => e.year)).toEqual([2022, 2023, 2024])
    expect((await loadYears(store)).map((y) => y.year)).toEqual([2022, 2023, 2024])
  })

  it('keeps the library sorted by year whatever the order of adding', async () => {
    const store = memoryStore()
    for (const y of [2023, 2021, 2022]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 5 })
    expect((await listLibrary(store)).map((e) => e.year)).toEqual([2021, 2022, 2023])
    expect((await loadYears(store)).map((y) => y.year)).toEqual([2021, 2022, 2023])
  })

  it('the default limit is 5 and a limit below 1 is refused', async () => {
    expect(DEFAULT_REPORT_LIMIT).toBe(5)
    await expect(addReport(memoryStore(), incoming({ year: 2025, hc: [], pay: [] }, 'h'), { limit: 0 })).rejects.toThrow(/limit/)
  })
})

describe('removeYear and clearLibrary', () => {
  it('remove drops the manifest entry and the data; removing a year that is not there is a no-op', async () => {
    const store = memoryStore()
    for (const y of [2024, 2025]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 5 })
    expect(await removeYear(store, 2024)).toBe(true)
    expect(await removeYear(store, 2024)).toBe(false)
    expect((await listLibrary(store)).map((e) => e.year)).toEqual([2025])
    expect(await store.readYear(2024)).toBeNull()
  })

  it('clear empties everything', async () => {
    const store = memoryStore()
    for (const y of [2024, 2025]) await addReport(store, incoming({ year: y, hc: [], pay: [] }, `h${y}`), { limit: 5 })
    await clearLibrary(store)
    expect(await listLibrary(store)).toEqual([])
    expect(await loadYears(store)).toEqual([])
  })
})

describe('a manifest that points at missing data', () => {
  it('loadYears skips nothing silently: it reports the year as missing', async () => {
    const store = memoryStore()
    await addReport(store, incoming({ year: 2024, hc: [], pay: [] }, 'h'), { limit: 5 })
    await store.removeYear(2024) // data lost behind the manifest's back
    await expect(loadYears(store)).rejects.toThrow(/2024/)
  })
})

describe('addReportFile (bytes to library)', () => {
  const bytes = (ds: string, file: string): ArrayBuffer => {
    const b = readFileSync(expectedFile(ds, file))
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  }
  it('reads a real yearly report, stores it, and the same bytes a second time are a no-op', async () => {
    const store = memoryStore()
    const blob = { name: 'report_2025.xlsx', data: bytes('B', 'report_2025.xlsx') }
    const first = await addReportFile(store, blob, { limit: 5 })
    expect(first.ok && first.outcome.kind).toBe('added')
    const again = await addReportFile(store, { ...blob, name: 'renamed.xlsx' }, { limit: 5 })
    expect(again.ok && again.outcome.kind).toBe('unchanged')
    expect((await listLibrary(store)).map((e) => e.fileName)).toEqual(['report_2025.xlsx'])
  })
  it('refuses a file that is not a yearly report, with the reader\'s code, and stores nothing', async () => {
    const store = memoryStore()
    const notReport = { name: 'dashboard_expected.xlsx', data: bytes('B', 'dashboard_expected.xlsx') }
    const out = await addReportFile(store, notReport, { limit: 5 })
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.problem.code).toBe('NOT_A_REPORT')
    const junk = await addReportFile(store, { name: 'x.txt', data: new ArrayBuffer(4) }, { limit: 5 })
    expect(junk.ok === false && junk.problem.code).toBe('UNREADABLE')
    expect(await listLibrary(store)).toEqual([])
  })
})
