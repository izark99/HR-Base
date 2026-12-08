import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const raw = (name: string) => join(import.meta.dirname, '..', 'testcase', 'data', 'A', 'raw', name)
const config = (name: string) => join(import.meta.dirname, '..', 'testcase', 'config', name)

test.describe('pipeline builder runs files in the data worker', () => {
  test.setTimeout(120_000)

  test('a source without lookups shows the clean rows', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('option', { name: /Bậc lương/ }).click()
    await page.getByLabel('Chạy thử trên file').setInputFiles(raw('BACLUONG_202501.xlsx'))
    const table = page.getByRole('table', { name: 'Xem trước kết quả' })
    await expect(table).toBeVisible({ timeout: 60_000 })
    await expect(table.getByRole('columnheader')).toHaveText(['period', 'employee_id', 'grade', 'coefficient'])
    await expect(table.getByRole('row').nth(1)).toContainText('2025-01')
    await expect(page.getByText('Không có dòng bị loại')).toBeVisible()
  })

  test('a status that is not in the lookup rejects rows with the reason, then an imported map fixes it', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Chạy thử trên file').setInputFiles(raw('NHANSU_202501.xlsx'))
    const rejected = page.getByRole('table', { name: 'Dòng bị loại' })
    await expect(rejected).toBeVisible({ timeout: 60_000 })
    await expect(rejected.getByRole('row').nth(1)).toContainText('lookup "status_map": no row for status_raw')

    await page.getByRole('button', { name: /Tra cứu.*status_raw/ }).click()
    await page.getByLabel('Nhập bảng tra cứu từ CSV').setInputFiles(config('status_map.csv'))
    await expect(page.getByText('2 dòng trong bảng tra cứu')).toBeVisible()
    await page.getByLabel('Chạy thử trên file').setInputFiles(raw('NHANSU_202501.xlsx'))
    await expect(page.getByText('Không có dòng bị loại')).toBeVisible({ timeout: 60_000 })
    const table = page.getByRole('table', { name: 'Xem trước kết quả' })
    await expect(table.getByRole('row').nth(1)).toContainText('Active')
  })

  test('a file that matches no layout reports the problem', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Chạy thử trên file').setInputFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') })
    await expect(page.getByRole('alert')).toContainText('No header row with an ID column', { timeout: 60_000 })
    await expect(page.getByRole('alert')).toContainText('notes.csv')
  })

  test('the screen uses only custom controls', async ({ page }) => {
    await page.goto('/')
    expect(await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count()).toBe(0)
    await expect(page.locator('.btn.primary')).toHaveCount(1)
    const heights = await page.locator('.btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))])
    expect(heights.sort()).toEqual([32, 40])
  })
})
