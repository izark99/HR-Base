// Gate G4: the nine acceptance steps of docs/SPEC.md, headless, against the real server stack. Every report and every
// dashboard export the app writes is compared with the oracle's expected file by testcase/compare_report.py (a separate
// process) and the comparer's own "REPORT OK" line is printed for each.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const ROOT = join(import.meta.dirname, '..', 'testcase')
const ADMIN = { user: 'admin', temp: 'Temp-Admin-Pass-1', pass: 'Admin-Final-Pass-2' }
const NOTICE = 'Months already in the report were replaced'
const tmp = mkdtempSync(join(tmpdir(), 'hrbase-acceptance-'))
const LOOKUPS = (payMap: string): Record<string, string> => ({ status_map: 'status_map.csv', gender_map: 'gender_map.csv', recruit_reason_map: 'recruit_reason_map.csv', resign_reason_map: 'resign_reason_map.csv', pay_item_map: payMap, job_map: 'job_map.csv' })

type Dataset = { id: 'A' | 'B' | 'C'; payMap: string; years: { year: string; months: string[] }[]; odd: Record<string, string>; v2: Record<string, string> }
const range = (from: string, to: string): string[] => {
  const out: string[] = []
  for (let [y, m] = from.split('-').map(Number) as [number, number]; `${y}-${String(m).padStart(2, '0')}` <= to; m === 12 ? ((y += 1), (m = 1)) : (m += 1)) out.push(`${y}${String(m).padStart(2, '0')}`)
  return out
}
const byYear = (months: string[]) => [...new Set(months.map((m) => m.slice(0, 4)))].map((year) => ({ year, months: months.filter((m) => m.startsWith(year)) }))
const DATASETS: Record<string, Dataset> = {
  A: { id: 'A', payMap: 'pay_item_map.csv', years: byYear(range('2025-01', '2025-12')), odd: { '202507': 'LUONG_VP_thang7.xlsx' }, v2: { '202503': 'LUONG_KD_202503_v2.xlsx' } },
  B: { id: 'B', payMap: 'pay_item_map_B.csv', years: byYear(range('2024-07', '2025-06')), odd: { '202501': 'LUONG_VP_thang1.xlsx' }, v2: { '202409': 'LUONG_KD_202409_v2.xlsx' } },
  C: { id: 'C', payMap: 'pay_item_map_B.csv', years: byYear(range('2023-01', '2025-09')), odd: { '202307': 'LUONG_VP_thang7.xlsx' }, v2: { '202303': 'LUONG_KD_202303_v2.xlsx' } },
}

/** The comparer's verdict, printed as it comes; a mismatch fails with its full output. */
function compare(actual: string, ds: string, expected: string): void {
  let out: string
  try {
    out = execFileSync('python3', [join(ROOT, 'compare_report.py'), actual, join(ROOT, 'expected', ds, expected)], { encoding: 'utf8', stdio: 'pipe' })
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string }
    throw new Error(`COMPARE FAILED for ${ds}/${expected}\n${err.stdout ?? ''}\n${err.stderr ?? ''}`, { cause: e })
  }
  process.stdout.write(`${ds}/${expected}: ${out}`)
  expect(out).toContain('REPORT OK')
}

const raw = (ds: string, pick: (n: string) => boolean) =>
  readdirSync(join(ROOT, 'data', ds, 'raw')).filter(pick).map((n) => join(ROOT, 'data', ds, 'raw', n))

async function signIn(page: Page) {
  await page.goto('/#data')
  await page.getByLabel('Tên đăng nhập').fill(ADMIN.user)
  // The first sign-in of a fresh server asks for a new password; later ones use it
  await page.getByLabel('Mật khẩu', { exact: true }).fill(ADMIN.temp)
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  const forced = page.getByRole('heading', { level: 1, name: 'Đặt mật khẩu mới' })
  const failed = page.getByText('Invalid credentials')
  await expect(forced.or(failed).or(page.getByRole('link', { name: 'Báo cáo năm' }))).toBeVisible()
  if (await forced.isVisible()) {
    await page.getByLabel('Mật khẩu tạm thời').fill(ADMIN.temp)
    await page.getByLabel('Đặt mật khẩu mới').fill(ADMIN.pass)
    await page.getByLabel('Nhập lại mật khẩu mới').fill(ADMIN.pass)
    await page.getByRole('button', { name: 'Lưu mật khẩu' }).click()
  } else if (await failed.isVisible()) {
    await page.getByLabel('Mật khẩu', { exact: true }).fill(ADMIN.pass)
    await page.getByRole('button', { name: 'Đăng nhập' }).click()
  }
  await expect(page.getByRole('link', { name: 'Báo cáo năm' })).toBeVisible()
  await page.getByRole('button', { name: 'Ngôn ngữ' }).click()
  // Reports and exports are written in the screen language and the oracle's files are English
  await expect(page.getByRole('link', { name: 'Yearly reports' })).toBeVisible()
}

async function importLookups(page: Page, payMap: string) {
  await page.goto('/#data')
  for (const [id, name] of Object.entries(LOOKUPS(payMap))) await page.getByLabel(new RegExp(`: ${id}$`)).setInputFiles(join(ROOT, 'config', name))
  await expect(page.getByText(/Not imported/)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 20_000 })
}

async function publish(page: Page, note: string, version: number) {
  await page.goto('/#versions')
  await page.getByRole('button', { name: /^Publish/ }).first().click()
  await page.getByRole('dialog').getByLabel('Note (optional)').fill(note)
  await page.getByRole('dialog').getByRole('button', { name: /^Publish/ }).click()
  await expect(page.getByRole('table', { name: 'History' }).getByRole('row', { name: new RegExp(`v${version}.*Live`) })).toBeVisible({ timeout: 120_000 })
}

async function downloadAs(page: Page, click: () => Promise<void>, name: string): Promise<string> {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()])
  const out = join(tmp, name)
  writeFileSync(out, readFileSync(await dl.path()))
  return out
}

/** One Tool run: the previous report (none in January) plus these raw files; returns the downloaded report. */
async function monthlyRun(page: Page, previous: string | null, files: string[], covers: string, name: string): Promise<string> {
  await page.goto('/#data')
  if (previous) {
    if (await page.getByRole('button', { name: 'Start over' }).isEnabled()) await page.getByRole('button', { name: 'Start over' }).click()
    await page.getByLabel('Choose report').setInputFiles(previous)
    await expect(page.getByRole('button', { name: 'Replace file' })).toBeVisible()
  } else if (await page.getByRole('button', { name: 'Start over' }).isEnabled()) await page.getByRole('button', { name: 'Start over' }).click()
  await page.getByLabel('Choose raw files').setInputFiles(files)
  // a whole year of files is read before the run can start
  await expect(page.getByRole('button', { name: 'Run update' })).toBeEnabled({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Run update' }).click()
  await expect(page.getByRole('status').filter({ hasText: covers })).toBeVisible({ timeout: 180_000 })
  return downloadAs(page, () => page.getByRole('button', { name: /^Download report_/ }).first().click(), name)
}

/** Steps 2-4 for one year of a dataset: month by month, March-like replaced files and a repeated file included. */
async function buildYear(page: Page, ds: Dataset, year: string, months: string[]): Promise<string> {
  let report: string | null = null
  const first = months[0] as string
  for (const m of months) {
    const v2 = ds.v2[m]
    // the month's files; in the revised month also the revised file (R12: loaded after the first, it replaces it) and
    // the headcount file a second time (same rows, nothing summed twice)
    const base = raw(ds.id, (n) => n.includes(`_${m}`) && (v2 !== undefined || !n.includes('_v2')))
    const odd = ds.odd[m]
    const again = v2 ? raw(ds.id, (n) => n.startsWith('NHANSU') && n.includes(`_${m}`)) : []
    const files = [...base, ...again, ...(odd ? raw(ds.id, (n) => n === odd) : [])]
    const covers = `${first.slice(0, 4)}-${first.slice(4)}–${year}-${m.slice(4)}`
    report = await monthlyRun(page, report, files, covers, `${ds.id}_report_${year}_${m}.xlsx`)
    if (v2) {
      // R12 shown per file: the revised file's rows say Replaced, the headcount file loaded twice says Unchanged
      await expect(page.getByRole('row', { name: new RegExp(`${v2.replace('.', '\\.')}.*Replaced`) })).toBeVisible()
      await expect(page.getByRole('row', { name: new RegExp(`NHANSU_${m}\\.xlsx.*Unchanged`) })).toBeVisible()
      // R12: within the run `_v2` replaced the first file. R28: the same month again on top of the report that already
      // holds it replaces that month and shows the notice; the report must not change
      report = await monthlyRun(page, report, files, covers, `${ds.id}_report_${year}_${m}_again.xlsx`)
      await expect(page.getByText(NOTICE)).toBeVisible()
    }
  }
  return report as string
}

async function loadReports(page: Page, files: string[]) {
  await page.goto('/#reports')
  await page.getByLabel('Choose yearly report files').setInputFiles(files)
  await expect(page.locator('table[aria-label="Yearly reports"] tbody tr')).toHaveCount(files.length, { timeout: 120_000 })
}

async function exportDashboard(page: Page, name: string): Promise<string> {
  await page.goto('/#dashboard')
  await expect(page.locator('.kpi').first()).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: 'Export Excel' })).toBeEnabled()
  return downloadAs(page, () => page.getByRole('button', { name: 'Export Excel' }).click(), name)
}

test.describe.serial('acceptance', () => {
  test('dataset A: steps 1-5, 8 and 9 (config import and publish, monthly runs, report equals expected, dashboard export, reload, turnover denominator and rollback)', async ({ browser }) => {
    const ds = DATASETS['A'] as Dataset
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    // 1 empty profile, import testcase/config into the draft, publish
    await signIn(page)
    await importLookups(page, ds.payMap)
    await publish(page, 'acceptance A', 1)

    // 2-4 month by month, the March revision and a repeated headcount file, final report equals expected
    const reports: string[] = []
    for (const y of ds.years) reports.push(await buildYear(page, ds, y.year, y.months))
    compare(reports[0] as string, 'A', 'report_2025.xlsx')
    // 4 (second half) a one-run build of the year from all 73 raw files gives the same file
    const oneRun = await monthlyRun(page, null, raw('A', () => true), '2025-01–2025-12', 'A_report_2025_one_run.xlsx')
    compare(oneRun, 'A', 'report_2025.xlsx')
    // 5 dashboard over the report equals dashboard_expected.xlsx (its Data quality table holds the seeded issues)
    await loadReports(page, reports)
    compare(await exportDashboard(page, 'A_dashboard.xlsx'), 'A', 'dashboard_expected.xlsx')

    // 8 reload: reports and dashboard come back without choosing a file again
    await page.reload()
    compare(await exportDashboard(page, 'A_dashboard_after_reload.xlsx'), 'A', 'dashboard_expected.xlsx')

    // 9 the turnover denominator becomes end-of-month headcount; publish; export again without running the Tool
    await page.goto('/#metrics')
    await page.getByRole('option', { name: /Turnover denominator/ }).click()
    await page.getByRole('textbox', { name: 'SQL expression' }).fill('{{headcount}}')
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible({ timeout: 20_000 })
    await publish(page, 'denominator = end of month', 2)
    compare(await exportDashboard(page, 'A_dashboard_alt.xlsx'), 'A', 'dashboard_expected_alt_turnover.xlsx')

    // rollback: restore v1 into the draft, publish it as v3, the original numbers are back
    await page.goto('/#versions')
    await page.getByRole('button', { name: 'Restore v1' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click()
    await expect(page.getByText('Restored into the draft v1')).toBeVisible()
    await publish(page, 'rollback to v1', 3)
    compare(await exportDashboard(page, 'A_dashboard_rolled_back.xlsx'), 'A', 'dashboard_expected.xlsx')
  })

  test('dataset B: step 6 (both yearly reports and the dashboard export equal their expected files)', async ({ browser }) => {
    const ds = DATASETS['B'] as Dataset
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await signIn(page)
    await importLookups(page, ds.payMap)
    await publish(page, 'acceptance B', 4)
    const reports: string[] = []
    for (const y of ds.years) {
      const file = await buildYear(page, ds, y.year, y.months)
      compare(file, 'B', `report_${y.year}.xlsx`)
      // 4 (second half) the same year built in one run from all its files gives the same file
      const all = raw('B', (n) => y.months.some((m) => n.includes(`_${m}`) || ds.odd[m] === n))
      expect(all.length).toBeLessThanOrEqual(100)
      compare(await monthlyRun(page, null, all, `${y.months[0]?.slice(0, 4)}-${y.months[0]?.slice(4)}–${y.year}-${y.months.at(-1)?.slice(4)}`, `B_report_${y.year}_one_run.xlsx`), 'B', `report_${y.year}.xlsx`)
      reports.push(file)
    }
    await loadReports(page, reports)
    compare(await exportDashboard(page, 'B_dashboard.xlsx'), 'B', 'dashboard_expected.xlsx')
  })

  test('dataset C: step 7 (three yearly reports, dashboard export as of 2025-09 with the Time comparison sheet)', async ({ browser }) => {
    const ds = DATASETS['C'] as Dataset
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await signIn(page)
    const reports: string[] = []
    for (const y of ds.years) {
      const file = await buildYear(page, ds, y.year, y.months)
      compare(file, 'C', `report_${y.year}.xlsx`)
      reports.push(file)
    }
    await loadReports(page, reports)
    compare(await exportDashboard(page, 'C_dashboard.xlsx'), 'C', 'dashboard_expected.xlsx')
  })
})
