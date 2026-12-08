import { expect, test } from '@playwright/test'

test('metrics screen: opens from the nav, runs a test in the data worker and reports the missing table', async ({ page }) => {
  await page.goto('/#metrics')
  await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Chỉ số' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Chạy thử' }).click()
  // No data is loaded yet, so the worker answers with an error from the real engine and sandbox.
  await expect(page.getByRole('heading', { name: 'Kết quả chạy thử' })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.banner, [class*=banner]').last()).toBeVisible()
})
