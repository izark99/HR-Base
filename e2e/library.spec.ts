// T4.1 (and acceptance step 8 in miniature): yearly reports loaded into the library survive a reload, the same file twice
// is a no-op, a newer file for a loaded year replaces it, and the dialog never uses the browser's native confirm.
import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const expected = (ds: string, name: string) => join(import.meta.dirname, '..', 'testcase', 'expected', ds, name)
const rows = (page: Page) => page.locator('table[aria-label="Báo cáo năm"] tbody tr')

async function resetLibrary(page: Page) {
  await page.goto('/#reports')
  await expect(page.getByRole('heading', { level: 1, name: 'Báo cáo năm' })).toBeVisible()
  await page.evaluate(async () => {
    const storage = (globalThis as unknown as { navigator: { storage: { getDirectory: () => Promise<{ removeEntry: (n: string, o: { recursive: boolean }) => Promise<void> }> } } }).navigator.storage
    const root = await storage.getDirectory()
    await root.removeEntry('hrbase-library', { recursive: true }).catch(() => undefined)
  })
  await page.reload()
  await expect(page.getByText(/Chưa có báo cáo nào/)).toBeVisible()
}

test('reports are kept after a reload; the same file is a no-op; a newer file replaces the year', async ({ page }) => {
  test.setTimeout(120_000)
  page.on('dialog', (d) => {
    throw new Error(`native dialog opened: ${d.message()}`)
  })
  await resetLibrary(page)
  await expect(page.getByText('0 trên 5 năm đã nạp · lưu trên máy này')).toBeVisible()

  await page.getByLabel('Chọn file báo cáo năm').setInputFiles([expected('B', 'report_2024.xlsx'), expected('B', 'report_2025.xlsx')])
  await expect(rows(page)).toHaveCount(2, { timeout: 60_000 })
  await expect(rows(page).nth(0)).toContainText('2025')
  await expect(rows(page).nth(0)).toContainText('2025-01–2025-06')
  await expect(rows(page).nth(1)).toContainText('2024-07–2024-12')
  await expect(page.getByText('2 trên 5 năm đã nạp')).toBeVisible()

  // reload: restored without choosing a file again
  await page.reload()
  await expect(rows(page)).toHaveCount(2, { timeout: 30_000 })
  await expect(rows(page).nth(0)).toContainText('report_2025.xlsx')

  // the same bytes under another name: nothing changes, a notice says so
  const dir = mkdtempSync(join(tmpdir(), 'lib-'))
  const copy = join(dir, 'copy_of_2025.xlsx')
  copyFileSync(expected('B', 'report_2025.xlsx'), copy)
  await page.getByLabel('Chọn file báo cáo năm').setInputFiles(copy)
  await expect(page.getByText(/giống hệt file đã nạp/)).toBeVisible({ timeout: 30_000 })
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText('report_2025.xlsx')

  // a file that is not a yearly report is refused with the reason and nothing is stored
  await page.getByLabel('Chọn file báo cáo năm').setInputFiles(expected('B', 'dashboard_expected.xlsx'))
  await expect(page.getByRole('alert').filter({ hasText: 'không phải báo cáo năm' })).toBeVisible({ timeout: 30_000 })
  await expect(rows(page)).toHaveCount(2)

  // another dataset's report for the same year replaces it, and the new months survive a reload
  await page.getByLabel('Chọn file báo cáo năm').setInputFiles(expected('A', 'report_2025.xlsx'))
  await expect(page.getByText(/2025 đã được thay bằng file mới/)).toBeVisible({ timeout: 30_000 })
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText('2025-01–2025-12')
  await expect(rows(page).nth(0)).toContainText('Đã thay')
  await page.reload()
  await expect(rows(page).nth(0)).toContainText('2025-01–2025-12', { timeout: 30_000 })

  // remove one year: typed confirmation, then it stays removed after a reload
  await page.getByRole('button', { name: 'Xoá 2024' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Xoá' })).toBeDisabled()
  await dialog.getByRole('textbox').fill('2024')
  await dialog.getByRole('button', { name: 'Xoá' }).click()
  await expect(rows(page)).toHaveCount(1)
  await page.reload()
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(rows(page).nth(0)).toContainText('2025')
})

test('the screen keeps the shared layout: same title and first block position, 32/40 buttons, one primary, no native controls', async ({ page }) => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#metrics')
    await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
    const metrics = await page.locator('h1').boundingBox()
    await page.goto('/#reports')
    await expect(page.getByRole('heading', { level: 1, name: 'Báo cáo năm' })).toBeVisible()
    expect(Math.round((await page.locator('h1').boundingBox())?.y ?? -1)).toBe(Math.round(metrics?.y ?? -2))
    expect(await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
    const heights = await page.locator('.btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))])
    expect(heights.every((h) => h === 32 || h === 40)).toBe(true)
    expect(await page.locator('.btn.primary').count()).toBe(1)
    expect(await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count()).toBe(0)
  }
})
