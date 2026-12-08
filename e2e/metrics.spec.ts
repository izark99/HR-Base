import { expect, test } from '@playwright/test'

test('metrics screen: opens from the nav, runs a test in the data worker and reports the missing table', async ({ page }) => {
  await page.goto('/#metrics')
  await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Chỉ số' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Chạy thử' }).click()
  // No data is loaded yet, so the worker answers with an error from the real engine and sandbox.
  await expect(page.getByRole('heading', { name: 'Kết quả chạy thử' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('alert')).toContainText(/not available|does not exist|Catalog Error|Table/i)
})

test('check before publish: the default config dry-runs clean in the real engine, and a broken metric is listed', async ({ page }) => {
  await page.goto('/#metrics')
  await page.getByRole('button', { name: 'Kiểm tra cấu hình' }).click()
  await expect(page.getByText('Không có lỗi. Cấu hình sẵn sàng để xuất bản.')).toBeVisible({ timeout: 90_000 })
  // Break the selected metric: a tier 2 expression with a syntax error
  await page.getByRole('combobox', { name: 'Dạng 1 · Biểu mẫu', exact: false }).first().click()
  await page.getByRole('option', { name: '2 · Biểu thức SQL' }).click()
  await page.getByRole('textbox', { name: 'Biểu thức SQL' }).fill('{{headcount}} +')
  await page.getByRole('button', { name: 'Kiểm tra cấu hình' }).click()
  await expect(page.getByRole('alert')).toContainText('lỗi', { timeout: 90_000 })
  await expect(page.getByRole('list', { name: 'Kiểm tra trước khi xuất bản' })).toContainText('headcount')
})
