// Test-only page: writes to a DuckDB database in OPFS and reads it back after a reload.
import { createDataClient } from '../workers/data-client'

const PATH = 'opfs://hrbase-probe.db'
const status = document.getElementById('status') as HTMLElement
const out = (v: unknown, s: string) => {
  ;(globalThis as unknown as { probeDb: unknown }).probeDb = v
  status.textContent = s
}
const fail = (e: unknown) => out({ error: e instanceof Error ? e.message : String(e) }, 'error')

document.getElementById('reset')?.addEventListener('click', () => {
  void (async () => {
    try {
      const root = await navigator.storage.getDirectory()
      for (const n of ['hrbase-probe.db', 'hrbase-probe.db.wal']) await root.removeEntry(n).catch(() => undefined)
      out({}, 'reset')
    } catch (e) {
      fail(e)
    }
  })()
})

document.getElementById('write')?.addEventListener('click', () => {
  const c = createDataClient()
  void (async () => {
    try {
      const version = await c.api.engineOpen(PATH)
      await c.api.engineExec('CREATE TABLE people (id INTEGER, name VARCHAR, amount BIGINT)')
      await c.api.engineExec("INSERT INTO people VALUES (1, 'Nguyễn Văn An', 18773785000), (2, 'Trần Thị Bình', 25), (3, 'Lê Văn Cường', 0)")
      await c.api.engineCheckpoint()
      await c.api.engineClose()
      out({ version }, 'written')
    } catch (e) {
      fail(e)
    } finally {
      c.terminate()
    }
  })()
})

document.getElementById('read')?.addEventListener('click', () => {
  const c = createDataClient()
  void (async () => {
    try {
      const version = await c.api.engineOpen(PATH)
      const rows = await c.api.engineQuery('SELECT * FROM people ORDER BY id')
      await c.api.engineClose()
      out({ version, rows }, 'read')
    } catch (e) {
      fail(e)
    } finally {
      c.terminate()
    }
  })()
})
