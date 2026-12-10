import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const ROOT = join(import.meta.dirname, '..', 'testcase')
const measure = async (page: Page) => ({
  title: Math.round((await page.locator('h1').boundingBox())?.y ?? -1),
  first: Math.round((await page.locator('.page > :nth-child(2)').boundingBox())?.y ?? -1),
  overflow: await page.locator('html').evaluate((el) => el.scrollWidth > el.clientWidth),
  heights: await page.locator('.btn').evaluateAll((els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().height)))].sort()),
  primary: await page.locator('.btn.primary').count(),
  native: await page.locator('select, input[type=date], input[type=checkbox], input[type=search]').count(),
})

for (const width of [1280, 1440]) {
  test(`monthly update screen at ${width} px: same title and first block position as the metrics screen, no overflow, 32/40 buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#metrics')
    await expect(page.getByRole('heading', { level: 1, name: 'Chỉ số' })).toBeVisible()
    const metrics = await measure(page)
    await page.goto('/#data')
    await expect(page.getByRole('heading', { level: 1, name: 'Cập nhật hàng tháng' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Cập nhật hàng tháng' })).toHaveAttribute('aria-current', 'page')
    const data = await measure(page)
    expect(data.title).toBe(metrics.title)
    expect(data.first).toBe(metrics.first)
    expect(data.overflow).toBe(false)
    expect(data.heights.every((h) => h === 32 || h === 40)).toBe(true)
    expect(data.primary).toBe(1)
    expect(data.native).toBe(0)
  })
}

async function importLookups(page: Page, payMap: string) {
  const files: Record<string, string> = { status_map: 'status_map.csv', gender_map: 'gender_map.csv', recruit_reason_map: 'recruit_reason_map.csv', resign_reason_map: 'resign_reason_map.csv', pay_item_map: payMap, job_map: 'job_map.csv' }
  for (const [id, name] of Object.entries(files)) await page.getByLabel(new RegExp(`: ${id}$`)).setInputFiles(join(ROOT, 'config', name))
  await expect(page.getByText(/Chưa nhập|Not imported/)).toHaveCount(0)
}
const rawFiles = (ds: string, month: (n: string) => boolean) =>
  readdirSync(join(ROOT, 'data', ds, 'raw'))
    .filter(month)
    .map((n) => join(ROOT, 'data', ds, 'raw', n))

/** Runs the independent comparer; a mismatch fails with its full output instead of a bare exit code. */
function compare(actual: string, ds: string, expected: string): string {
  try {
    return execFileSync('python3', [join(ROOT, 'compare_report.py'), actual, join(ROOT, 'expected', ds, expected)], { encoding: 'utf8', stdio: 'pipe' })
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string }
    return `COMPARE FAILED\n${err.stdout ?? ''}\n${err.stderr ?? ''}`
  }
}

async function download(page: Page): Promise<Buffer> {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^(Tải xuống|Download) report_/ }).first().click()])
  const path = await dl.path()
  return readFileSync(path)
}

const tmp = mkdtempSync(join(tmpdir(), 'hrbase-'))

/** One monthly run in the English UI: previous report (if any) plus the month's raw files; returns the downloaded report. */
async function monthlyRun(page: Page, previous: string | null, files: string[], covers: string): Promise<string> {
  if (previous) await page.getByRole('button', { name: 'Start over' }).click()
  if (previous) {
    await page.getByLabel('Choose report').setInputFiles(previous)
    await expect(page.getByRole('button', { name: 'Replace file' })).toBeVisible()
  }
  await page.getByLabel('Choose raw files').setInputFiles(files)
  await page.getByRole('button', { name: 'Run update' }).click()
  await expect(page.getByRole('status').filter({ hasText: covers })).toBeVisible({ timeout: 120_000 })
  const out = join(tmp, `report_${covers.replace(/[^0-9]/g, '')}.xlsx`)
  writeFileSync(out, await download(page))
  return out
}

test('twelve monthly runs of dataset A through the screen give a report the independent comparer accepts', async ({ page }) => {
  test.setTimeout(480_000)
  await page.goto('/#data')
  // The oracle's report is in English; a report is written in the screen language
  await page.getByRole('button', { name: 'Ngôn ngữ' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Monthly update' })).toBeVisible()
  await importLookups(page, 'pay_item_map.csv')
  let report: string | null = null
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0')
    // A month's files are the ones named with that period, plus the revised and oddly named ones of their month
    const extra: Record<string, string[]> = { '03': ['LUONG_KD_202503_v2.xlsx'], '07': ['LUONG_VP_thang7.xlsx'] }
    const files = rawFiles('A', (n) => n.includes(`_2025${mm}`) || (extra[mm] ?? []).includes(n))
    report = await monthlyRun(page, report, files, `2025-01–2025-${mm}`)
  }
  expect(compare(report as string, 'A', 'report_2025.xlsx')).toContain('REPORT OK')
})

test('a file that is not a report is refused with a reason before the run', async ({ page }) => {
  await page.goto('/#data')
  await page.getByLabel('Chọn báo cáo').setInputFiles(join(ROOT, 'data', 'A', 'raw', 'BACLUONG_202501.xlsx'))
  await expect(page.getByText(/không phải báo cáo năm/)).toBeVisible()
  await page.getByLabel('Chọn file dữ liệu thô').setInputFiles(rawFiles('A', (n) => n.includes('_202501')))
  await expect(page.getByRole('button', { name: 'Chạy cập nhật' })).toBeDisabled()
})

test('the report screen previews the year the monthly update just built (no reload between the screens)', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/#data')
  await page.getByRole('button', { name: 'Ngôn ngữ' }).click()
  await importLookups(page, 'pay_item_map.csv')
  await monthlyRun(page, null, rawFiles('A', (n) => n.includes('_202501')), '2025-01–2025-01')
  await page.getByRole('link', { name: 'Report layout' }).click()
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect(page.getByRole('table', { name: 'tbl_overview' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/No yearly report is loaded/)).toHaveCount(0)
})
