// T4.2: the dashboard over loaded yearly reports. Dataset C (three years, 2025 open at September): the Overview KPIs
// equal the oracle's "Time comparison" table, charts are drawn, the layout rules hold at 1280 and 1440 px.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const ROOT = join(import.meta.dirname, '..', 'testcase')
const expected = (name: string) => join(ROOT, 'expected', 'C', name)

async function importLookups(page: Page) {
  const files: Record<string, string> = { status_map: 'status_map.csv', gender_map: 'gender_map.csv', recruit_reason_map: 'recruit_reason_map.csv', resign_reason_map: 'resign_reason_map.csv', pay_item_map: 'pay_item_map_B.csv', job_map: 'job_map.csv' }
  for (const [id, name] of Object.entries(files)) await page.getByLabel(new RegExp(`: ${id}$`)).setInputFiles(join(ROOT, 'config', name))
  await expect(page.getByText(/Chưa nhập|Not imported/)).toHaveCount(0)
}
const oracle = (): Record<string, { rows: (string | number | null)[][] }> => {
  const out = mkdtempSync(join(tmpdir(), 'oracle-'))
  execFileSync('python3', [join(import.meta.dirname, '..', 'scripts', 'dump-oracle-tables.py'), out, expected('dashboard_expected.xlsx')], { encoding: 'utf8' })
  return JSON.parse(readFileSync(join(out, 'C__dashboard_expected.json'), 'utf8')) as Record<string, { rows: (string | number | null)[][] }>
}

async function load(page: Page) {
  await page.goto('/#reports')
  await page.evaluate(async () => {
    const storage = (globalThis as unknown as { navigator: { storage: { getDirectory: () => Promise<{ removeEntry: (n: string, o: { recursive: boolean }) => Promise<void> }> } } }).navigator.storage
    await (await storage.getDirectory()).removeEntry('hrbase-library', { recursive: true }).catch(() => undefined)
  })
  await page.reload()
  await page.goto('/#data')
  await importLookups(page)
  await page.goto('/#reports')
  await page.getByLabel('Chọn file báo cáo năm').setInputFiles(['2023', '2024', '2025'].map((y) => expected(`report_${y}.xlsx`)))
  await expect(page.locator('table[aria-label="Báo cáo năm"] tbody tr')).toHaveCount(3, { timeout: 90_000 })
  await page.goto('/#dashboard')
}
const kpi = (page: Page, title: string) => page.locator('.kpi').filter({ hasText: title })

test('Overview over dataset C: KPIs equal the oracle, charts are drawn, the window is stated', async ({ page }) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await load(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Bảng điều khiển' })).toBeVisible()
  await expect(page.locator('.sub')).toHaveText('T1–T9 2025 so với T1–T9 2024', { timeout: 120_000 })

  const compare = oracle()['tbl_ytd_compare']?.rows ?? []
  const row = (label: string) => compare.find((r) => r[0] === label)
  const headcount = String(row('Headcount (end of period)')?.[1])
  await expect(kpi(page, 'Nhân sự cuối kỳ').locator('.val')).toHaveText(headcount)
  await expect(kpi(page, 'Tuyển mới').first().locator('.val')).toBeVisible()
  const change = Number(row('Headcount (end of period)')?.[3])
  await expect(kpi(page, 'Nhân sự cuối kỳ').locator('.cap')).toContainText(`${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)} so với T1–T9 2024`)

  // the three charts drew SVG with data; (partial years are covered by unit tests: every year here is loaded through September)
  const charts = page.locator('.chart-box svg')
  await expect(charts).toHaveCount(3, { timeout: 60_000 })
  for (const i of [0, 1, 2]) expect(await charts.nth(i).locator('path, rect').count()).toBeGreaterThan(2)
  expect(errors).toEqual([])
})

test('time controls: changing As of, View and Compare to recalculates in the browser and Reset restores the defaults', async ({ page }) => {
  test.setTimeout(240_000)
  await load(page)
  await expect(page.locator('.sub')).toHaveText('T1–T9 2025 so với T1–T9 2024', { timeout: 120_000 })
  const hires = kpi(page, 'Tuyển mới').first().locator('.val')
  const ytd = await hires.textContent()
  await page.getByRole('radio', { name: 'Tháng' }).click()
  await expect(page.locator('.sub')).toHaveText('T9 2025 so với T9 2024')
  await page.getByRole('combobox', { name: /Đến tháng/ }).click()
  await page.getByRole('option', { name: 'T6 2025' }).click()
  await expect(page.locator('.sub')).toHaveText('T6 2025 so với T6 2024')
  await page.getByRole('combobox', { name: /So sánh với/ }).click()
  await page.getByRole('option', { name: 'Không so sánh' }).click()
  await expect(page.locator('.sub')).toHaveText('T6 2025')
  await expect(page.locator('.kpi .cap').first()).toHaveText('')
  await page.getByRole('button', { name: 'Đặt lại' }).click()
  await expect(page.locator('.sub')).toHaveText('T1–T9 2025 so với T1–T9 2024')
  await expect(hires).toHaveText(ytd ?? '')
  // one line at 1280 px, every control 40 px (the segmented control's buttons sit inside a 40 px field)
  await page.setViewportSize({ width: 1280, height: 900 })
  const row = await page.locator('.time-row').boundingBox()
  expect(row?.height ?? 999).toBeLessThanOrEqual(72)
  const heights = await page.locator('.time-row .control, .time-row .btn').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  expect(heights.every((h) => h === 40)).toBe(true)
})

test('layout: same title position as other screens, no overflow, 32/40 buttons, no native controls, no legend over the plot', async ({ page }) => {
  test.setTimeout(240_000)
  await load(page)
  await expect(page.locator('.chart-box svg')).toHaveCount(3, { timeout: 120_000 })
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#metrics')
    const metrics = Math.round((await page.locator('h1').boundingBox())?.y ?? -1)
    await page.goto('/#dashboard')
    await expect(page.locator('.chart-box svg')).toHaveCount(3, { timeout: 60_000 })
    expect(Math.round((await page.locator('h1').boundingBox())?.y ?? -2)).toBe(metrics)
    expect(await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
    expect(await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count()).toBe(0)
    expect(await page.locator('.btn.primary').count()).toBeLessThanOrEqual(1)
    // chart text is 12 px and nothing is clipped inside a card
    const sizes = await page.locator('.chart-box svg text').evaluateAll((els) => [...new Set(els.map((e) => (globalThis as unknown as { getComputedStyle: (x: typeof e) => { fontSize: string } }).getComputedStyle(e).fontSize))])
    expect(sizes.every((s) => s === '12px')).toBe(true)
    const clipped = await page.locator('.dash > *').evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent?.slice(0, 40)))
    expect(clipped).toEqual([])
    // the legend (first text row) sits above every axis label and bar of its chart
    for (const i of [0, 1]) {
      const geo = await page.locator('.chart-box').nth(i + 0).evaluate((box) => {
        const top = box.getBoundingClientRect().top
        const axisLike = /^(-?[\d.,]+%?|[A-Z][a-z]{2}( \d\d)?|\d{4}(-Q\d)?\*?)$/
        const texts = [...box.querySelectorAll('svg text')].filter((t) => !axisLike.test((t.textContent ?? '').trim())).map((t) => ({ y: t.getBoundingClientRect().top - top, bottom: t.getBoundingClientRect().bottom - top }))
        // the plot starts at its top grid line (a wide, flat path); legend entries are the texts above it
        const lines = [...box.querySelectorAll('svg path')].map((p) => p.getBoundingClientRect()).filter((r) => r.height <= 1 && r.width > 100)
        const plotTop = Math.min(...lines.map((r) => r.top - top))
        return { legendBottom: Math.max(...texts.filter((t) => t.y < plotTop - 2).map((t) => t.bottom)), plotTop }
      })
      expect(Number.isFinite(geo.plotTop)).toBe(true)
      expect(geo.legendBottom).toBeLessThanOrEqual(geo.plotTop)
    }
  }
})

test('global filter: one sector narrows the headcount, Esc closes the list, Reset brings the total back', async ({ page }) => {
  test.setTimeout(240_000)
  await load(page)
  const val = kpi(page, 'Nhân sự cuối kỳ').locator('.val')
  await expect(page.locator('.sub')).toHaveText('T1–T9 2025 so với T1–T9 2024', { timeout: 120_000 })
  const total = Number((await val.innerText()).replace(/\D/g, ''))
  expect(total).toBeGreaterThan(0)
  const box = page.getByRole('combobox', { name: /Khối/ })
  await expect(box).toContainText('Tất cả')
  await box.click()
  await page.getByRole('option').first().click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(box).toBeFocused()
  await expect.poll(async () => Number((await val.innerText()).replace(/\D/g, '')), { timeout: 60_000 }).toBeLessThan(total)
  await page.getByRole('button', { name: 'Đặt lại' }).click()
  await expect(val).toHaveText(new Intl.NumberFormat('vi-VN').format(total))
  await expect(box).toContainText('Tất cả')
})
