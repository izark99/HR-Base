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

const message = async (run: () => Promise<unknown>) => run().then(() => 'no error', (e: unknown) => (e instanceof Error ? e.message : String(e)))

// A load session (unlocked) loads CSV; a query session (locked) refuses file access, COPY and a config change.
document.getElementById('lock')?.addEventListener('click', () => {
  const c = createDataClient()
  void (async () => {
    try {
      await c.api.engineOpen(':memory:')
      await c.api.engineLoadCsv('t', 'a,b\n1,2\n3,4')
      const loaded = await c.api.engineQuery('SELECT count(*) AS n FROM t')
      await c.api.engineOpen(':memory:', true)
      const select = await c.api.engineQuery('SELECT 1 AS one')
      const readFile = await message(() => c.api.engineQuery("SELECT * FROM read_csv('/etc/hostname')"))
      const copy = await message(() => c.api.engineExec("COPY (SELECT 1) TO 'out.csv'"))
      const reopen = await message(() => c.api.engineExec('SET enable_external_access = true'))
      const load = await message(() => c.api.engineLoadCsv('u', 'a\n1'))
      await c.api.engineClose()
      out({ loaded, select, readFile, copy, reopen, load }, 'locked')
    } catch (e) {
      fail(e)
    } finally {
      c.terminate()
    }
  })()
})

// A query that would run for minutes is stopped by interrupt; the data worker stays usable.
document.getElementById('interrupt')?.addEventListener('click', () => {
  const c = createDataClient()
  void (async () => {
    try {
      await c.api.engineOpen(':memory:')
      let settled = false
      void c.api.engineQuery('SELECT count(*) FROM range(100000000000) a, range(1000) b').then(() => (settled = true), () => (settled = true))
      await new Promise((r) => setTimeout(r, 500))
      const t0 = performance.now()
      await c.api.engineInterrupt()
      const ms = Math.round(performance.now() - t0)
      const reopened = await c.api.engineOpen(':memory:').then(() => c.api.engineQuery('SELECT 42 AS answer'))
      out({ ms, settledBeforeInterrupt: settled, reopened }, 'interrupted')
    } catch (e) {
      fail(e)
    } finally {
      c.terminate()
    }
  })()
})
