import { expect, test } from '@playwright/test'

test('the data worker builds the summary sheets and the report worker writes the workbook in a real browser', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/probe-report.html')
  await page.click('#run')
  await expect(page.locator('#status')).toHaveText(/done|error/, { timeout: 120_000 })
  const r = (await page.evaluate(() => (globalThis as unknown as { probeReport: unknown }).probeReport)) as {
    error?: string
    sheetNames: string[]
    year: unknown
    back: unknown
    size: number
  }
  expect(r.error).toBeUndefined()
  expect(r.sheetNames).toEqual(['README', 'Overview', 'Headcount', 'Movement', 'Compensation', 'Benchmark', 'Data quality', 'Data_HC', 'Data_Pay', 'Meta'])
  expect(r.back).toEqual(r.year)
  expect(r.size).toBeGreaterThan(5000)
})
