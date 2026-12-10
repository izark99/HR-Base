// T4.6 against the real server stack (wrangler pages dev, local D1 and R2): sign-in, forced password change, draft
// autosave, publish with the formula check, restore, a second tab that conflicts, users and the admin-only rules.
import { join } from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'

const CONFIG = join(import.meta.dirname, '..', 'testcase', 'config')

const ADMIN = { user: 'admin', temp: 'Temp-Admin-Pass-1', pass: 'Admin-Final-Pass-2' }
const status = (page: Page) => page.getByRole('status').filter({ hasText: /bản nháp/i })

async function signIn(page: Page, user: string, password: string) {
  await page.getByLabel('Tên đăng nhập').fill(user)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
}
async function changePassword(page: Page, temp: string, next: string) {
  await page.getByLabel('Mật khẩu tạm thời').fill(temp)
  await page.getByLabel('Đặt mật khẩu mới').fill(next)
  await page.getByLabel('Nhập lại mật khẩu mới').fill(next)
  await page.getByRole('button', { name: 'Lưu mật khẩu' }).click()
}
async function newSession(browser: Browser, user: string, password: string) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto('/#dashboard')
  await signIn(page, user, password)
  return page
}

test.describe.serial('server', () => {
  test('without a session the app does not show: sign-in comes first, a wrong password says so, the first sign-in forces a new password', async ({ page }) => {
    await page.goto('/#metrics')
    await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Báo cáo năm' })).toHaveCount(0)
    await signIn(page, ADMIN.user, 'not-the-password-1')
    await expect(page.getByText('Invalid credentials')).toBeVisible()
    await signIn(page, ADMIN.user, ADMIN.temp)
    await expect(page.getByRole('heading', { level: 1, name: 'Đặt mật khẩu mới' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Báo cáo năm' })).toHaveCount(0)
    await changePassword(page, ADMIN.temp, ADMIN.pass)
    await expect(page.getByRole('link', { name: 'Báo cáo năm' })).toBeVisible()
    // the cookie keeps the session over a reload
    await page.reload()
    await expect(page.getByRole('link', { name: 'Báo cáo năm' })).toBeVisible()
  })

  test('an edit is autosaved to the draft and is still there after a reload; the draft badge shows until it is published', async ({ browser }) => {
    const page = await newSession(browser, ADMIN.user, ADMIN.pass)
    await page.goto('/#builder')
    await expect(page.getByRole('link', { name: /Phiên bản/ })).toBeVisible()
    const before = await page.locator('.dash.builder .builder-card').count()
    await page.getByRole('button', { name: 'Thêm thẻ' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Ghi chú' }).click()
    await page.getByRole('textbox', { name: 'Tên (VI)' }).fill('Thẻ e2e')
    await page.getByRole('textbox', { name: 'Tên (EN)' }).fill('E2E card')
    await expect(status(page)).toHaveText('Đã lưu bản nháp', { timeout: 15_000 })
    await expect(page.getByRole('link', { name: /Phiên bản/ }).getByText('Bản nháp')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('group', { name: /Thẻ e2e/ })).toBeVisible()
    await expect.poll(() => page.locator('.dash.builder .builder-card').count()).toBe(before + 1)
  })

  test('publish checks every formula first, writes v1, clears the badge; restore asks first and puts an older version in the draft', async ({ browser }) => {
    const page = await newSession(browser, ADMIN.user, ADMIN.pass)
    await page.goto('/#versions')
    await expect(page.getByText(/thay đổi chưa phát hành/)).toBeVisible()
    await page.getByRole('button', { name: /^Phát hành/ }).first().click()
    await page.getByRole('dialog').getByLabel('Ghi chú (không bắt buộc)').fill('first release')
    await page.getByRole('dialog').getByRole('button', { name: /^Phát hành/ }).click()
    await expect(page.getByText('Đã phát hành v1')).toBeVisible({ timeout: 90_000 })
    const history = page.getByRole('table', { name: 'Lịch sử' })
    await expect(history.getByRole('row', { name: /v1.*Đang dùng.*first release/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Phiên bản/ }).getByText('Bản nháp')).toHaveCount(0)

    // edit again, publish v2, then restore v1 into the draft
    await page.goto('/#builder')
    await page.getByRole('button', { name: 'Thêm thẻ' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Ghi chú' }).click()
    await expect(status(page)).toHaveText('Đã lưu bản nháp', { timeout: 15_000 })
    await page.goto('/#versions')
    await page.getByRole('button', { name: /^Phát hành/ }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: /^Phát hành/ }).click()
    await expect(page.getByText('Đã phát hành v2')).toBeVisible({ timeout: 90_000 })
    await page.getByRole('button', { name: 'Khôi phục v1' }).click()
    await expect(page.getByRole('dialog')).toContainText('Chưa ai thấy thay đổi cho đến khi bạn phát hành')
    await page.getByRole('dialog').getByRole('button', { name: 'Khôi phục' }).click()
    await expect(page.getByText('Đã khôi phục vào bản nháp v1')).toBeVisible()
    // the draft now differs from live v2 by the card v2 added: removed in the diff, and Publish is on again
    await expect(page.getByText(/Xoá/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Phát hành v3' })).toBeEnabled()
  })

  test('a second tab that saved first makes this tab say the draft changed; Reload takes the server draft', async ({ browser }) => {
    const a = await newSession(browser, ADMIN.user, ADMIN.pass)
    await a.goto('/#builder')
    await expect(a.getByRole('heading', { level: 1, name: 'Dựng bảng điều khiển' })).toBeVisible()
    const b = await newSession(browser, ADMIN.user, ADMIN.pass)
    await b.goto('/#builder')
    await expect(b.getByRole('heading', { level: 1, name: 'Dựng bảng điều khiển' })).toBeVisible()
    await a.getByRole('button', { name: 'Thêm thẻ' }).click()
    await a.getByRole('dialog').getByRole('button', { name: 'Chỉ số chính' }).click()
    await expect(status(a)).toHaveText('Đã lưu bản nháp', { timeout: 15_000 })
    await b.getByRole('button', { name: 'Thêm thẻ' }).click()
    await b.getByRole('dialog').getByRole('button', { name: 'Biểu đồ' }).click()
    await expect(status(b)).toHaveText('Bản nháp bị đổi ở nơi khác', { timeout: 15_000 })
    await b.goto('/#versions')
    await expect(b.getByText('Bản nháp đã bị thay đổi ở nơi khác.')).toBeVisible()
    await expect(b.getByRole('button', { name: /^Phát hành/ }).first()).toBeDisabled()
    await b.getByRole('button', { name: 'Tải lại bản nháp' }).click()
    await expect(b.getByText('Bản nháp đã bị thay đổi ở nơi khác.')).toHaveCount(0)
  })

  test('users: an admin creates an account; that user must change the password, sees no configure screens and gets 403 from the config API; the last admin cannot be removed', async ({ browser }) => {
    const admin = await newSession(browser, ADMIN.user, ADMIN.pass)
    await admin.goto('/#users')
    await admin.getByRole('button', { name: 'Tạo người dùng' }).click()
    const d = admin.getByRole('dialog')
    await d.getByLabel('Tên đăng nhập').fill('analyst')
    await d.getByLabel('Mật khẩu tạm thời').fill('Analyst-Temp-1')
    await d.getByRole('button', { name: 'Tạo người dùng' }).click()
    await expect(admin.getByRole('row', { name: /analyst.*Phải đổi mật khẩu/ })).toBeVisible()

    const user = await newSession(browser, 'analyst', 'Analyst-Temp-1')
    await expect(user.getByRole('heading', { level: 1, name: 'Đặt mật khẩu mới' })).toBeVisible()
    await changePassword(user, 'Analyst-Temp-1', 'Analyst-Final-2')
    await expect(user.getByRole('link', { name: 'Báo cáo năm' })).toBeVisible()
    await expect(user.getByRole('link', { name: /Phiên bản/ })).toHaveCount(0)
    await expect(user.getByRole('link', { name: 'Người dùng' })).toHaveCount(0)
    await user.goto('/#versions')
    await expect(user.getByRole('heading', { level: 1, name: 'Bảng điều khiển' })).toBeVisible()
    const draft = await user.evaluate(async () => (await fetch('/api/config/draft')).status)
    expect(draft).toBe(403)
    const published = await user.evaluate(async () => (await fetch('/api/config/published')).status)
    expect(published).toBe(200)

    // the server's last-admin rule, shown as it comes
    await admin.getByRole('button', { name: 'Xoá admin' }).click()
    await admin.getByRole('dialog').getByRole('button', { name: 'Xoá' }).click()
    await expect(admin.getByRole('dialog').getByText(/last active admin|own account/)).toBeVisible()
  })

  test('imported lookup tables are part of the draft: they are saved to the draft and survive a reload', async ({ browser }) => {
    const page = await newSession(browser, ADMIN.user, ADMIN.pass)
    await page.goto('/#data')
    const files: Record<string, string> = { status_map: 'status_map.csv', gender_map: 'gender_map.csv', recruit_reason_map: 'recruit_reason_map.csv', resign_reason_map: 'resign_reason_map.csv', pay_item_map: 'pay_item_map_B.csv', job_map: 'job_map.csv' }
    for (const [id, name] of Object.entries(files)) await page.getByLabel(new RegExp(`: ${id}$`)).setInputFiles(join(CONFIG, name))
    await expect(page.getByText(/Chưa nhập|Not imported/)).toHaveCount(0)
    await expect(status(page)).toHaveText('Đã lưu bản nháp', { timeout: 15_000 })
    await page.reload()
    await page.goto('/#data')
    await expect(page.getByLabel(/: job_map$/)).toBeAttached()
    await expect(page.getByText(/Chưa nhập|Not imported/)).toHaveCount(0)
    // the draft on the server holds the rows
    const rows = await page.evaluate(async () => {
      const d = (await (await fetch('/api/config/draft')).json()) as { bundle: { semantic: { lookups: { id: string; rows: unknown[] }[] } } }
      return Object.fromEntries(d.bundle.semantic.lookups.map((l) => [l.id, l.rows.length]))
    })
    for (const id of Object.keys(files)) expect(rows[id]).toBeGreaterThan(0)
  })

  test('layout of Versions and Users at 1280 and 1440: same title position, no cell cut off, one primary button, only 32/40 px buttons, no native controls', async ({ browser }) => {
    const page = await newSession(browser, ADMIN.user, ADMIN.pass)
    await page.goto('/#metrics')
    await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/#metrics')
      const title = Math.round((await page.locator('h1').boundingBox())?.y ?? -1)
      for (const hash of ['#versions', '#users']) {
        await page.goto(`/${hash}`)
        await expect(page.locator('table').first()).toBeVisible()
        expect(Math.round((await page.locator('h1').boundingBox())?.y ?? -2)).toBe(title)
        expect(await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
        expect(await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count()).toBe(0)
        expect(await page.locator('.btn.primary').count()).toBe(1)
        const heights = await page.locator('main .btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))])
        expect(heights.every((h) => h === 32 || h === 40)).toBe(true)
        // a table cell whose content is wider than the cell is cut off by the card
        const cut = await page.locator('main td, main th').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent?.slice(0, 30)))
        expect(cut).toEqual([])
      }
    }
  })
})
