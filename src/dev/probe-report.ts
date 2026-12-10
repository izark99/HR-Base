// Test-only page: a small synthetic year goes through the data worker (summary sheets from DuckDB) and the report
// worker (ExcelJS), and the bytes are read back with the same reader the dashboard uses.
import { DEFAULT_REPORT } from '../config/presets/report'
import { DEFAULT_SEMANTIC } from '../config/presets/semantic'
import type { HcRow, YearData } from '../report/contract'
import { readYearlyReport } from '../report/read'
import { createDataClient } from '../workers/data-client'
import { readWorkbook } from '../workers/data-core'
import { createReportClient } from '../workers/report-client'

const status = document.getElementById('status') as HTMLElement
const out = (v: unknown, s: string) => {
  ;(globalThis as unknown as { probeReport: unknown }).probeReport = v
  status.textContent = s
}

const person = (period: string, id: string, sector: string): HcRow => ({
  period, employee_id: id, full_name: `Person ${id}`, status: 'Active', gender: 'Male', birth_date: '1990-05-17', nationality: null, education: null,
  hire_date: '2020-02-03', recruit_reason: 'New', resign_date: null, resign_reason: null, contract_type: null, location: null, dept: 'D1', sector,
  position_code: 'P1', position_group: null, position_title: null, age: 36, service_years: 6, grade: 'G1',
})
const year: YearData = {
  year: 2031,
  hc: ['2031-01', '2031-02'].flatMap((p) => [person(p, 'E1', 'S1'), person(p, 'E2', 'S2')]),
  pay: ['2031-01', '2031-02'].map((p) => ({ period: p, employee_id: 'E1', sources: 'SRC_A+SRC_B', items: { Salary: 1_000_000, Bonus: 50_000 } })),
}

document.getElementById('run')?.addEventListener('click', () => {
  const data = createDataClient()
  const rep = createReportClient()
  void (async () => {
    try {
      const semantic = { ...DEFAULT_SEMANTIC, lookups: (DEFAULT_SEMANTIC.lookups ?? []).map((l) => (l.id === 'pay_item_map' ? { ...l, rows: [{ source_item: 'Salary', bucket: 'BASE' }, { source_item: 'Bonus', bucket: 'VAR' }] } : l)) }
      const model = await data.reportModel({ semantic, report: DEFAULT_REPORT, year, lang: 'en', configVersion: 1, generatedAt: new Date().toISOString() })
      const bytes = await rep.write(model)
      const sheets = readWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, 'r.xlsx').sheets
      out({ sheetNames: sheets.map((s) => s.name), year, back: readYearlyReport(sheets), size: bytes.byteLength }, 'done')
    } catch (e) {
      out({ error: e instanceof Error ? e.message : String(e) }, 'error')
    } finally {
      data.terminate()
      rep.terminate()
    }
  })()
})
