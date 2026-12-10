// The library's files in the browser's origin-private file system: one JSON file per year plus a manifest.
// Runs in the data worker (OPFS is per origin, so a reload finds the same files). Not covered by jsdom; e2e/library.spec.ts
// proves it in Chromium.
import type { YearData } from '../report/contract'
import type { LibraryEntry, LibraryStore } from './core'

const DIR = 'hrbase-library'
const MANIFEST = 'manifest.json'
const yearFile = (year: number): string => `year-${year}.json`

async function dir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(DIR, { create: true })
}

async function readJson<T>(name: string): Promise<T | null> {
  const d = await dir()
  let handle: FileSystemFileHandle
  try {
    handle = await d.getFileHandle(name)
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return null
    throw e
  }
  return JSON.parse(await (await handle.getFile()).text()) as T
}

async function writeJson(name: string, value: unknown): Promise<void> {
  const d = await dir()
  const handle = await d.getFileHandle(name, { create: true })
  const w = await handle.createWritable()
  try {
    await w.write(JSON.stringify(value))
  } finally {
    await w.close()
  }
}

export function opfsStore(): LibraryStore {
  return {
    readManifest: async () => (await readJson<LibraryEntry[]>(MANIFEST)) ?? [],
    writeManifest: (entries) => writeJson(MANIFEST, entries),
    readYear: (year) => readJson<YearData>(yearFile(year)),
    writeYear: (year, data) => writeJson(yearFile(year), data),
    removeYear: async (year) => {
      await (await dir()).removeEntry(yearFile(year)).catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e
      })
    },
  }
}
