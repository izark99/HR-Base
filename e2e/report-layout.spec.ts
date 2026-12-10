import { expect, test, type Page } from '@playwright/test'

const measure = async (page: Page) => ({
  title: Math.round((await page.locator('h1').boundingBox())?.y ?? -1),
  first: Math.round((await page.locator('.page > :nth-child(2)').boundingBox())?.y ?? -1),
  overflow: await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth),
  heights: await page.locator('.btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))].sort()),
  primary: await page.locator('.btn.primary').count(),
  native: await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count(),
})

for (const width of [1280, 1440]) {
  test(`report layout screen at ${width} px: same title and first block position as the metrics screen, no overflow, 32/40 buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#metrics')
    await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
    const metrics = await measure(page)
    await page.goto('/#report')
    await expect(page.getByRole('heading', { level: 1, name: 'Bố cục báo cáo' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Bố cục báo cáo' })).toHaveAttribute('aria-current', 'page')
    const report = await measure(page)
    expect(report.title).toBe(metrics.title)
    expect(report.first).toBe(metrics.first)
    expect(report.overflow).toBe(false)
    expect(report.heights.every((h) => h === 32 || h === 40)).toBe(true)
    expect(report.primary).toBeLessThanOrEqual(1)
    expect(report.native).toBe(0)
  })
}

test('report layout screen: edit, then Preview without a loaded year says what is missing', async ({ page }) => {
  await page.goto('/#report')
  await page.getByRole('option', { name: /Biến động/ }).click()
  await page.getByRole('button', { name: 'Xem trước' }).click()
  await expect(page.getByText(/Chưa có báo cáo năm nào được nạp/)).toBeVisible()
})
