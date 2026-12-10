// @vitest-environment node
// T4.8: every card of the default dashboard computes over each dataset's loaded reports (no card ends in an error),
// and the pages are the ones of the previous app.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_DASHBOARD } from '../config/presets/dashboard'
import { TESTCASE_ROOT } from '../pipeline/testkit'
import { readYearlyReport } from '../report/read'
import { expectedFile, prepareSemantic, readSheets } from '../report/testkit'
import { toBaseTables } from '../report/year-data'
import { runMonthly } from '../semantic/metrics'
import { cardQuery, computeCard, type TimeState } from './compute'

describe('default dashboard preset', () => {
  it('has the pages of the previous app, each with cards, no overlap and ids unique across the dashboard', () => {
    const pages = DEFAULT_DASHBOARD.pages ?? []
    expect(pages.map((p) => p.id)).toEqual(['overview', 'headcount', 'movement', 'compensation', 'benchmark', 'data_quality'])
    const ids = pages.flatMap((p) => (p.cards ?? []).map((c) => c.id))
    expect(new Set(ids).size).toBe(ids.length)
    for (const p of pages) {
      const cards = p.cards ?? []
      expect(cards.length, p.id).toBeGreaterThan(0)
      cards.forEach((a, i) => {
        expect(a.grid.x + a.grid.w, `${a.id} inside 12 columns`).toBeLessThanOrEqual(12)
        for (const b of cards.slice(i + 1)) {
          const apart = a.grid.x + a.grid.w <= b.grid.x || b.grid.x + b.grid.w <= a.grid.x || a.grid.y + a.grid.h <= b.grid.y || b.grid.y + b.grid.h <= a.grid.y
          expect(apart, `${a.id} and ${b.id} overlap`).toBe(true)
        }
      })
    }
  })

  describe.each(['A', 'B', 'C'])('dataset %s', (ds) => {
    it('every card computes, and every chart or table has data', async () => {
      const files = readdirSync(join(TESTCASE_ROOT, 'expected', ds)).filter((f) => /^report_\d{4}\.xlsx$/.test(f)).sort()
      const years = files.map((f) => readYearlyReport(readSheets(expectedFile(ds, f))))
      const { sql, semantic } = await prepareSemantic(ds, toBaseTables(years) as never)
      const months = [...new Set(years.flatMap((y) => y.hc.map((r) => r.period)))].sort()
      const time: TimeState = { asOf: months.at(-1) ?? '', view: 'ytd', compare: 'sply' }
      for (const p of DEFAULT_DASHBOARD.pages ?? [])
        for (const card of p.cards ?? []) {
          const q = cardQuery(card)
          const rows = q ? (await runMonthly(sql, semantic, { metrics: q.metrics, dims: q.dims, lang: 'en' })).rows : []
          const d = computeCard({ card, semantic, rows, time, lang: 'en', loadedMonths: months })
          if (d.kind === 'chart' || d.kind === 'table') expect(d.matrix.categories.length, `${p.id}/${card.id}`).toBeGreaterThan(0)
          if (d.kind === 'kpi') expect(d.value, `${p.id}/${card.id}`).not.toBeNull()
        }
    }, 300_000)
  })
})
