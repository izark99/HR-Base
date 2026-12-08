import { expect, test } from '@playwright/test'

type Probe = { rows?: unknown[]; version?: string; error?: string }
const result = (page: import('@playwright/test').Page) => page.evaluate(() => (globalThis as unknown as { probeDb: Probe }).probeDb)

test('DuckDB data in OPFS survives a page reload', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/probe-db.html')
  // start from a clean OPFS in case an earlier run left a database behind
  await page.click('#reset')
  await expect(page.locator('#status')).toHaveText('reset', { timeout: 60_000 })

  await page.click('#write')
  await expect(page.locator('#status')).toHaveText('written', { timeout: 90_000 })
  expect((await result(page)).error).toBeUndefined()

  await page.reload()
  await page.click('#read')
  await expect(page.locator('#status')).toHaveText('read', { timeout: 90_000 })
  const r = await result(page)
  expect(r.error).toBeUndefined()
  expect(r.rows).toEqual([
    { id: 1, name: 'Nguyễn Văn An', amount: 18773785000 },
    { id: 2, name: 'Trần Thị Bình', amount: 25 },
    { id: 3, name: 'Lê Văn Cường', amount: 0 },
  ])
})

test('engine: a locked session refuses file access and config changes, a load session still loads, interrupt ends a runaway query', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/probe-db.html')
  await page.click('#lock')
  await expect(page.locator('#status')).toHaveText('locked', { timeout: 90_000 })
  const r = (await result(page)) as unknown as Record<string, unknown>
  expect(r['loaded']).toEqual([{ n: 2 }])
  expect(r['select']).toEqual([{ one: 1 }])
  for (const key of ['readFile', 'copy']) expect(String(r[key])).toMatch(/disabled|permission|not allowed/i)
  expect(String(r['reopen'])).toMatch(/cannot change|locked|while database is running/i)
  expect(String(r['load'])).toMatch(/locked/i)

  await page.reload()
  await page.click('#interrupt')
  await expect(page.locator('#status')).toHaveText('interrupted', { timeout: 90_000 })
  const stopped = (await result(page)) as unknown as { ms: number; settledBeforeInterrupt: boolean; reopened: unknown[] }
  expect(stopped.settledBeforeInterrupt).toBe(false)
  expect(stopped.ms).toBeLessThan(2000)
  expect(stopped.reopened).toEqual([{ answer: 42 }])
})
