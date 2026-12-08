import { expect, test } from '@playwright/test';

test('app shell loads with the pipeline screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pipeline');
  await expect(page.getByText('HR-Base', { exact: true })).toBeVisible();
});
