// The report library: up to N yearly reports the dashboard works on (SPEC "Limits", DECISIONS 2026-12-08).
// Pure rules over a small store interface, so the same code runs on OPFS in the data worker and in memory in tests.
// Only the data of the reports is kept (`YearData`), never computed results: a new published config is applied by
// computing again, so "recompute on config change" needs no code here.
import { hashBytes } from '../pipeline/hash'
import { ReportFormatError, type YearData } from '../report/contract'
import type { RawBlob, ReportProblem } from '../report/monthly-core'
import { readYearlyReport } from '../report/read'
import { monthsOf } from '../report/year-data'
import { DataFileError, readWorkbook } from '../workers/data-core'

export { DEFAULT_REPORT_LIMIT } from '../config/presets/dashboard'

export interface LibraryEntry {
  year: number
  months: string[]
  fileName: string
  /** Hash of the file's bytes: the same hash again is a no-op. */
  hash: string
  /** Version of the published config the library was last checked against; null while there is none. */
  configVersion: number | null
  loadedAt: string
  hcRows: number
  /** Distinct employees in the year's headcount rows. */
  employees: number
}

/** Where the library keeps its files. Writes of data come before the manifest write, so the manifest never points at nothing. */
export interface LibraryStore {
  readManifest: () => Promise<LibraryEntry[]>
  writeManifest: (entries: LibraryEntry[]) => Promise<void>
  readYear: (year: number) => Promise<YearData | null>
  writeYear: (year: number, data: YearData) => Promise<void>
  removeYear: (year: number) => Promise<void>
}

export interface Incoming {
  fileName: string
  hash: string
  data: YearData
}
export interface AddOptions {
  limit: number
  /** When the library is full and the year is new: the year to drop to make room. */
  drop?: number
  now?: string
  configVersion?: number | null
}
export type AddOutcome =
  | { kind: 'added'; entry: LibraryEntry; dropped?: number }
  | { kind: 'replaced'; entry: LibraryEntry; previous: LibraryEntry }
  | { kind: 'unchanged'; entry: LibraryEntry }
  /** A new year does not fit: nothing was stored; ask which of `loaded` to drop and add again with `drop`. */
  | { kind: 'full'; year: number; loaded: number[]; limit: number }

const byYear = (a: LibraryEntry, b: LibraryEntry): number => a.year - b.year

export const listLibrary = async (store: LibraryStore): Promise<LibraryEntry[]> => (await store.readManifest()).slice().sort(byYear)

export async function addReport(store: LibraryStore, incoming: Incoming, opts: AddOptions): Promise<AddOutcome> {
  if (!Number.isInteger(opts.limit) || opts.limit < 1) throw new Error(`The report limit must be a whole number of at least 1 (got ${opts.limit})`)
  const entries = await listLibrary(store)
  const same = entries.find((e) => e.hash === incoming.hash)
  if (same) return { kind: 'unchanged', entry: same }

  const year = incoming.data.year
  const previous = entries.find((e) => e.year === year)
  let dropped: number | undefined
  if (!previous && entries.length >= opts.limit) {
    if (opts.drop === undefined) return { kind: 'full', year, loaded: entries.map((e) => e.year), limit: opts.limit }
    if (!entries.some((e) => e.year === opts.drop)) throw new Error(`Year ${opts.drop} is not in the library`)
    dropped = opts.drop
  }
  const entry: LibraryEntry = {
    year,
    months: monthsOf(incoming.data),
    fileName: incoming.fileName,
    hash: incoming.hash,
    configVersion: opts.configVersion ?? null,
    loadedAt: opts.now ?? new Date().toISOString(),
    hcRows: incoming.data.hc.length,
    employees: new Set(incoming.data.hc.map((r) => r.employee_id)).size,
  }
  await store.writeYear(year, incoming.data)
  const next = [...entries.filter((e) => e.year !== year && e.year !== dropped), entry].sort(byYear)
  await store.writeManifest(next)
  if (dropped !== undefined) await store.removeYear(dropped)
  return previous ? { kind: 'replaced', entry, previous } : { kind: 'added', entry, ...(dropped === undefined ? {} : { dropped }) }
}

export async function removeYear(store: LibraryStore, year: number): Promise<boolean> {
  const entries = await listLibrary(store)
  if (!entries.some((e) => e.year === year)) return false
  await store.writeManifest(entries.filter((e) => e.year !== year))
  await store.removeYear(year)
  return true
}

export async function clearLibrary(store: LibraryStore): Promise<void> {
  const entries = await listLibrary(store)
  await store.writeManifest([])
  for (const e of entries) await store.removeYear(e.year)
}

/** The data of every loaded year, oldest first. A year the manifest names but the store lost is an error, never skipped. */
export async function loadYears(store: LibraryStore): Promise<YearData[]> {
  const out: YearData[] = []
  for (const e of await listLibrary(store)) {
    const y = await store.readYear(e.year)
    if (!y) throw new Error(`The data of year ${e.year} is missing from the library; load that report again`)
    out.push(y)
  }
  return out
}

/** A store that lives in memory: tests, and the fallback when a browser has no OPFS. */
export function memoryStore(): LibraryStore {
  let manifest: LibraryEntry[] = []
  const years = new Map<number, YearData>()
  return {
    readManifest: () => Promise.resolve(structuredClone(manifest)),
    writeManifest: (e) => {
      manifest = structuredClone(e)
      return Promise.resolve()
    },
    readYear: (y) => Promise.resolve(structuredClone(years.get(y) ?? null)),
    writeYear: (y, d) => {
      years.set(y, structuredClone(d))
      return Promise.resolve()
    },
    removeYear: (y) => {
      years.delete(y)
      return Promise.resolve()
    },
  }
}

export type AddFileResult = { ok: true; outcome: AddOutcome } | { ok: false; problem: ReportProblem }

/** Bytes of a chosen file to the library: the same reader as the monthly update (T3.1), so the same refusals. */
export async function addReportFile(store: LibraryStore, blob: RawBlob, opts: AddOptions): Promise<AddFileResult> {
  let data: YearData
  try {
    data = readYearlyReport(readWorkbook(blob.data, blob.name).sheets)
  } catch (e) {
    if (e instanceof ReportFormatError) return { ok: false, problem: { code: e.code, message: e.message, params: e.params } }
    if (e instanceof DataFileError) return { ok: false, problem: { code: 'UNREADABLE', message: e.message, params: {} } }
    throw e
  }
  return { ok: true, outcome: await addReport(store, { fileName: blob.name, hash: await hashBytes(blob.data), data }, opts) }
}
