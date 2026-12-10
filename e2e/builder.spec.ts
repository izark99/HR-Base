// T4.5: the dashboard builder in a real browser: drag, resize, keyboard, add and remove, pages, layout at 1280 and 1440.
import { expect, test, type Page } from '@playwright/test'

const card = (page: Page, name: RegExp) => page.getByRole('group', { name })
const cols = async (page: Page, name: RegExp) => (await card(page, name).evaluate((el) => (el as unknown as { style: { gridColumn: string } }).style.gridColumn)).replace(/\s+/g, ' ')
const rows = async (page: Page, name: RegExp) => (await card(page, name).evaluate((el) => (el as unknown as { style: { gridRow: string } }).style.gridRow)).replace(/\s+/g, ' ')

test('drag moves a card by whole cells, the corner resizes, arrows nudge, and the preview never overlaps', async ({ page }) => {
  await page.goto('/#builder')
  await expect(page.getByRole('heading', { level: 1, name: 'Dựng bảng điều khiển' })).toBeVisible()
  const first = card(page, /Nhân sự cuối kỳ/).first()
  await expect(first).toBeVisible()
  const before = await cols(page, /Nhân sự cuối kỳ/)
  const box = await first.boundingBox()
  const canvas = await page.locator('.dash.builder').boundingBox()
  if (!box || !canvas) throw new Error('no layout')
  const pitch = (canvas.width + 0) / 12
  // pick the card up in its middle and drop it two columns to the right
  await page.mouse.move(box.x + box.width / 2, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + pitch, box.y + 12, { steps: 4 })
  await page.mouse.move(box.x + box.width / 2 + pitch * 2, box.y + 12, { steps: 4 })
  await page.mouse.up()
  expect(await cols(page, /Nhân sự cuối kỳ/)).not.toBe(before)

  // arrows move by one cell
  await card(page, /Nhân sự cuối kỳ/).focus()
  const row = await rows(page, /Nhân sự cuối kỳ/)
  await page.keyboard.press('ArrowDown')
  expect(await rows(page, /Nhân sự cuối kỳ/)).not.toBe(row)

  // no two cards overlap after the moves
  const overlaps = await page.locator('.dash.builder .builder-card').evaluateAll((els) => {
    const r = els.map((e) => e.getBoundingClientRect())
    let n = 0
    for (const [i, p] of r.entries())
      for (const q of r.slice(i + 1)) if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) n++
    return n
  })
  expect(overlaps).toBe(0)

  // corner handle: grow the selected card
  const target = card(page, /Nhân sự cuối kỳ/)
  const w0 = (await target.boundingBox())?.width ?? 0
  const handle = target.locator('[data-resize]')
  const hb = await handle.boundingBox()
  if (!hb) throw new Error('no handle')
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(hb.x + pitch * 1.5, hb.y + 10, { steps: 6 })
  await page.mouse.up()
  expect((await card(page, /Nhân sự cuối kỳ/).boundingBox())?.width ?? 0).toBeGreaterThan(w0)
})

test('add card and page, edit and remove, and the changes stay when the screen is left and opened again', async ({ page }) => {
  await page.goto('/#builder')
  const count = () => page.locator('.dash.builder .builder-card').count()
  const n = await count()
  await page.getByRole('button', { name: 'Thêm thẻ' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Chỉ số chính' }).click()
  await expect.poll(count).toBe(n + 1)
  await page.getByRole('textbox', { name: 'Tên (VI)' }).fill('Thẻ thử')
  await page.getByRole('button', { name: 'Thêm trang' }).click()
  await expect(page.getByRole('tab', { selected: true })).toContainText('Trang')
  await expect(page.getByText('Trang này chưa có thẻ nào')).toBeVisible()
  await page.getByRole('tab', { name: 'Tổng quan' }).click()
  await page.goto('/#metrics')
  await page.goto('/#builder')
  await expect(card(page, /Thẻ thử/)).toBeVisible()
  await card(page, /Thẻ thử/).focus()
  await page.getByRole('button', { name: 'Xoá thẻ' }).click()
  await expect.poll(count).toBe(n)
})

test('layout: panel on the right at 360 px, no overflow, two button sizes, one primary, no native controls', async ({ page }) => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#metrics')
    const metrics = Math.round((await page.locator('h1').boundingBox())?.y ?? -1)
    await page.goto('/#builder')
    await expect(card(page, /Nhân sự cuối kỳ/).first()).toBeVisible()
    expect(Math.round((await page.locator('h1').boundingBox())?.y ?? -2)).toBe(metrics)
    expect(await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
    expect(await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count()).toBe(0)
    expect(await page.locator('.btn.primary').count()).toBe(1)
    const heights = await page.locator('.btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))])
    expect(heights.every((h) => h === 32 || h === 40)).toBe(true)
    const panel = await page.getByRole('complementary', { name: 'Thuộc tính' }).boundingBox()
    const canvas = await page.locator('.dash.builder').boundingBox()
    expect(Math.round(panel?.width ?? 0)).toBe(360)
    expect((canvas?.x ?? 0) + (canvas?.width ?? 0)).toBeLessThanOrEqual(panel?.x ?? 0)
    // titles of the cards are not cut off
    const clipped = await page.locator('.dash.builder .builder-card').evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent?.slice(0, 40)))
    expect(clipped).toEqual([])
  }
})
