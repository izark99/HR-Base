import type { DashboardCard, DashboardConfig, Label, ReportBlock } from '../types'
import { DEFAULT_REPORT } from './report'

/** Yearly reports the dashboard keeps loaded unless the dashboard config says otherwise (SPEC "Limits"). */
export const DEFAULT_REPORT_LIMIT = 5

const L = (vi: string, en: string): Label => ({ vi, en })
const kpi = (id: string, metric: string, x: number, sparkline = false): DashboardCard => ({ id, type: 'kpi', metric, grid: { x, y: 0, w: 3, h: 3 }, ...(sparkline ? { sparkline } : {}) })

const cmp = (vi: string, en: string, metric: string) => ({ label: L(vi, en), metric })
const TIME_BLOCKS: ReportBlock[] = [
  { id: 'time_title', type: 'title', text: L('Cửa sổ thời gian đến {as_of} so với cùng kỳ năm trước', 'Time window as of {as_of} vs same period last year') },
  { id: 'time_compare_title', type: 'title', text: L('So sánh', 'Ytd Compare') },
  {
    id: 'time_compare', type: 'summary_table', table: 'tbl_ytd_compare', layout: 'compare', first_label: L('Chỉ số', 'Metric'),
    labels: [L('Hiện tại', 'Current'), L('Cùng kỳ năm trước', 'Same period last year'), L('Chênh lệch', 'Change'), L('Chênh lệch %', 'Change %')],
    items: [
      cmp('Nhân sự (cuối kỳ)', 'Headcount (end of period)', 'headcount'), cmp('Tuyển mới', 'Hires', 'hires'), cmp('Nghỉ việc', 'Leavers', 'leavers'),
      cmp('Tỷ lệ nghỉ việc quy năm', 'Annualised turnover', 'turnover'), cmp('Tỷ lệ nghỉ việc tự nguyện quy năm', 'Annualised voluntary turnover', 'turnover_voluntary'),
      cmp('Tổng chi phí COMP 5', 'Total COMP 5 cost', 'comp5_cost'), cmp('COMP 3 bình quân đầu người mỗi tháng', 'Average COMP 3 per head per month', 'comp3_per_head'),
    ],
  },
  { id: 'time_trend_title', type: 'title', text: L('Xu hướng', 'Ytd Trend') },
  {
    id: 'time_trend', type: 'summary_table', table: 'tbl_ytd_trend', layout: 'trend', first_label: L('Năm', 'Year'),
    labels: [L('Số tháng', 'Months'), L('Cửa sổ', 'Window')], window_labels: { complete: L('đủ', 'complete'), partial: L('thiếu', 'partial') },
    columns: [
      { label: L('Nhân sự (cuối kỳ)', 'Headcount (end of period)'), metric: 'headcount' }, { label: L('Tuyển mới', 'Hires'), metric: 'hires' }, { label: L('Nghỉ việc', 'Leavers'), metric: 'leavers' },
      { label: L('Tỷ lệ nghỉ việc quy năm', 'Annualised turnover'), metric: 'turnover' }, { label: L('Tổng chi phí COMP 5', 'Total COMP 5 cost'), metric: 'comp5_cost' },
    ],
  },
]

/** Overview only for now; the previous app's other pages (Headcount, Movement, Compensation, Benchmark, Data quality) arrive with T4.8. */
export const DEFAULT_DASHBOARD: DashboardConfig = {
  report_limit: DEFAULT_REPORT_LIMIT,
  time_defaults: { window: 'ytd', compare: 'sply' },
  export: { title: L('Báo cáo dashboard HR-Base', 'HR-Base dashboard export'), sheets: [...(DEFAULT_REPORT.sheets ?? []), { id: 'time_comparison', title: L('So sánh thời gian', 'Time comparison'), blocks: TIME_BLOCKS }] },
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
