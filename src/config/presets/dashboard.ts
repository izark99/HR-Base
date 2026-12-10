import type { DashboardCard, DashboardConfig, Label } from '../types'

/** Yearly reports the dashboard keeps loaded unless the dashboard config says otherwise (SPEC "Limits"). */
export const DEFAULT_REPORT_LIMIT = 5

const L = (vi: string, en: string): Label => ({ vi, en })
const kpi = (id: string, metric: string, x: number, sparkline = false): DashboardCard => ({ id, type: 'kpi', metric, grid: { x, y: 0, w: 3, h: 3 }, ...(sparkline ? { sparkline } : {}) })

/** Overview only for now; the previous app's other pages (Headcount, Movement, Compensation, Benchmark, Data quality) arrive with T4.8. */
export const DEFAULT_DASHBOARD: DashboardConfig = {
  report_limit: DEFAULT_REPORT_LIMIT,
  time_defaults: { window: 'ytd', compare: 'sply' },
  filters: [{ id: 'sector', dimension: 'sector', label: L('Khối', 'Sector') }],
  pages: [
    {
      id: 'overview',
      title: L('Tổng quan', 'Overview'),
      cards: [
        kpi('kpi_headcount', 'headcount', 0, true),
        kpi('kpi_hires', 'hires', 3),
        kpi('kpi_turnover', 'turnover', 6),
        kpi('kpi_comp3', 'comp3_per_head', 9),
        { id: 'trend_headcount', type: 'chart', chart: 'combo', title: L('Nhân sự và nghỉ việc theo tháng', 'Headcount and turnover by month'), metrics: ['headcount'], secondary: ['turnover'], grid: { x: 0, y: 3, w: 8, h: 6 } },
        { id: 'leavers_reason', type: 'chart', chart: 'stacked', title: L('Nghỉ việc theo quý', 'Leavers by quarter'), metrics: ['leavers_voluntary', 'leavers_fail_probation', 'leavers_other'], grain: 'quarter', grid: { x: 8, y: 3, w: 4, h: 6 } },
        { id: 'ytd_years', type: 'chart', chart: 'bar', title: L('Cùng kỳ các năm', 'Same window, every year'), metrics: ['turnover'], grain: 'year', grid: { x: 0, y: 9, w: 12, h: 6 } },
      ],
    },
  ],
}
