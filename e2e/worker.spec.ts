import { expect, test } from '@playwright/test'
import * as XLSX from 'xlsx'

function bigWorkbook(rows: number, cols: number): Buffer {
  const header = Array.from({ length: cols }, (_, c) => `col${c}`)
  const data = [header, ...Array.from({ length: rows }, (_, r) => header.map((_h, c) => (c % 2 ? r * c : `text ${r} ${c}`)))]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Big')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

test('parsing a large workbook in the worker keeps the UI thread responsive', async ({ page }) => {
  test.setTimeout(120_000)
  const rows = 60_000
  const file = { name: 'big.xlsx', mimeType: 'application/octet-stream', buffer: bigWorkbook(rows, 10) }
  await page.goto('/probe.html')

  await page.setInputFiles('#file', file)
  await page.click('#run-worker')
  await expect(page.locator('#status')).toHaveText('done', { timeout: 90_000 })
  const worker = await page.evaluate(() => (globalThis as unknown as { probeResult: { rows: number; maxGapMs: number; ms: number } }).probeResult)
  expect(worker.rows).toBe(rows + 1)

  await page.click('#run-main')
  await expect(page.locator('#status')).toHaveText('done', { timeout: 90_000 })
  const main = await page.evaluate(() => (globalThis as unknown as { probeResult: { rows: number; maxGapMs: number; ms: number } }).probeResult)
  expect(main.rows).toBe(rows + 1)

  console.log(`worker: parse ${worker.ms} ms, max UI gap ${worker.maxGapMs} ms; main thread: parse ${main.ms} ms, max UI gap ${main.maxGapMs} ms`)
  expect(worker.maxGapMs).toBeLessThan(150)
  // sanity check of the metric itself: parsing on the main thread must visibly freeze the page
  expect(main.maxGapMs).toBeGreaterThan(worker.maxGapMs * 3)
})
