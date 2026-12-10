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
    id: 'time_compare', type: 'summary_table', table: 'tbl_ytd_compare', layout: 'compare', view: 'ytd', compare_to: 'sply', first_label: L('Chỉ số', 'Metric'),
    labels: [L('Hiện tại', 'Current'), L('Cùng kỳ năm trước', 'Same period last year'), L('Chênh lệch', 'Change'), L('Chênh lệch %', 'Change %')],
    items: [
      cmp('Nhân sự (cuối kỳ)', 'Headcount (end of period)', 'headcount'), cmp('Tuyển mới', 'Hires', 'hires'), cmp('Nghỉ việc', 'Leavers', 'leavers'),
      cmp('Tỷ lệ nghỉ việc quy năm', 'Annualised turnover', 'turnover'), cmp('Tỷ lệ nghỉ việc tự nguyện quy năm', 'Annualised voluntary turnover', 'turnover_voluntary'),
      cmp('Tổng chi phí COMP 5', 'Total COMP 5 cost', 'comp5_cost'), cmp('COMP 3 bình quân đầu người mỗi tháng', 'Average COMP 3 per head per month', 'comp3_per_head'),
    ],
  },
  { id: 'time_trend_title', type: 'title', text: L('Xu hướng', 'Ytd Trend') },
  {
    id: 'time_trend', type: 'summary_table', table: 'tbl_ytd_trend', layout: 'trend', view: 'ytd', first_label: L('Năm', 'Year'),
    labels: [L('Số tháng', 'Months'), L('Cửa sổ', 'Window')], window_labels: { complete: L('đủ', 'complete'), partial: L('thiếu', 'partial') },
    columns: [
      { label: L('Nhân sự (cuối kỳ)', 'Headcount (end of period)'), metric: 'headcount' }, { label: L('Tuyển mới', 'Hires'), metric: 'hires' }, { label: L('Nghỉ việc', 'Leavers'), metric: 'leavers' },
      { label: L('Tỷ lệ nghỉ việc quy năm', 'Annualised turnover'), metric: 'turnover' }, { label: L('Tổng chi phí COMP 5', 'Total COMP 5 cost'), metric: 'comp5_cost' },
    ],
  },
]

const chart = (id: string, kind: NonNullable<DashboardCard['chart']>, title: Label, extra: Partial<DashboardCard>, grid: DashboardCard['grid']): DashboardCard => ({ id, type: 'chart', chart: kind, title, ...extra, grid })
const tableCard = (id: string, title: Label, extra: Partial<DashboardCard>, grid: DashboardCard['grid']): DashboardCard => ({ id, type: 'table', title, ...extra, grid })
const g = (x: number, y: number, w: number, h: number): DashboardCard['grid'] => ({ x, y, w, h })
const COMP = [1, 2, 3, 4, 5]

/** The previous app's pages, rebuilt as cards: Overview, Headcount, Movement, Compensation, Benchmark, Data quality. */
export const DEFAULT_DASHBOARD: DashboardConfig = {
  report_limit: DEFAULT_REPORT_LIMIT,
  time_defaults: { window: 'ytd', compare: 'sply' },
  export: { title: L('Báo cáo dashboard HR-Base', 'HR-Base dashboard export'), confidential_label: L('Bảo mật', 'Confidential'), sheets: [...(DEFAULT_REPORT.sheets ?? []), { id: 'time_comparison', title: L('So sánh thời gian', 'Time comparison'), blocks: TIME_BLOCKS }] },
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
    {
      id: 'headcount',
      title: L('Nhân sự', 'Headcount'),
      cards: [
        kpi('hc_headcount', 'headcount', 0, true),
        kpi('hc_male', 'headcount_male', 3),
        kpi('hc_female', 'headcount_female', 6),
        kpi('hc_age', 'average_age', 9),
        chart('hc_monthly', 'line', L('Nhân sự cuối kỳ theo tháng', 'End headcount by month'), { metrics: ['headcount'] }, g(0, 3, 8, 6)),
        chart('hc_sector', 'donut', L('Nhân sự theo khối', 'Headcount by sector'), { metrics: ['headcount'], dimension: 'sector' }, g(8, 3, 4, 6)),
        chart('hc_age_band', 'horizontal', L('Nhân sự theo nhóm tuổi', 'Headcount by age band'), { metrics: ['headcount'], dimension: 'age_band', sort: 'dimension' }, g(0, 9, 6, 6)),
        chart('hc_service_band', 'horizontal', L('Nhân sự theo thâm niên', 'Headcount by service band'), { metrics: ['headcount'], dimension: 'service_band', sort: 'dimension' }, g(6, 9, 6, 6)),
        tableCard('hc_table', L('Nhân sự theo khối và giới tính', 'Headcount by sector and gender'), { metrics: ['headcount', 'headcount_male', 'headcount_female', 'average_service'], dimension: 'sector' }, g(0, 15, 12, 6)),
      ],
    },
    {
      id: 'movement',
      title: L('Biến động', 'Movement'),
      cards: [
        kpi('mv_hires', 'hires', 0),
        kpi('mv_leavers', 'leavers', 3),
        kpi('mv_turnover', 'turnover', 6),
        kpi('mv_turnover_voluntary', 'turnover_voluntary', 9),
        chart('mv_flow', 'combo', L('Tuyển mới, nghỉ việc và tỷ lệ nghỉ việc', 'Hires, leavers and turnover'), { metrics: ['hires', 'leavers'], secondary: ['turnover'] }, g(0, 3, 8, 6)),
        chart('mv_leavers_reason', 'stacked', L('Nghỉ việc theo lý do', 'Leavers by reason'), { metrics: ['leavers_voluntary', 'leavers_fail_probation', 'leavers_other'] }, g(8, 3, 4, 6)),
        chart('mv_hires_reason', 'stacked', L('Tuyển mới theo lý do, theo quý', 'Hires by reason, by quarter'), { metrics: ['hires_new', 'hires_replacement', 'hires_unspecified'], grain: 'quarter' }, g(0, 9, 6, 6)),
        chart('mv_turnover_sector', 'horizontal', L('Tỷ lệ nghỉ việc theo khối', 'Turnover by sector'), { metrics: ['turnover'], dimension: 'sector', sort: 'value_desc' }, g(6, 9, 6, 6)),
      ],
    },
    {
      id: 'compensation',
      title: L('Thu nhập', 'Compensation'),
      cards: [
        kpi('cp_paid', 'employees_paid', 0),
        kpi('cp_comp3', 'comp3_per_head', 3),
        kpi('cp_comp5', 'comp5_per_head', 6),
        kpi('cp_cost', 'comp5_cost', 9),
        chart('cp_cost_stack', 'stacked', L('Chi phí theo nhóm khoản', 'Cost by pay group'), { metrics: ['cost_base', 'cost_allow', 'cost_var', 'cost_lti', 'cost_ben'] }, g(0, 3, 6, 6)),
        chart('cp_per_head', 'line', L('COMP 1–5 mỗi người mỗi tháng', 'COMP 1–5 per head per month'), { metrics: COMP.map((n) => `comp${n}_per_head`) }, g(6, 3, 6, 6)),
        tableCard('cp_sector', L('Thu nhập bình quân năm theo khối', 'Annual average pay by sector'), { metrics: ['annual_employees', ...COMP.map((n) => `annual_comp${n}`)], dimension: 'annual_sector' }, g(0, 9, 12, 6)),
      ],
    },
    {
      id: 'benchmark',
      title: L('Đối chuẩn', 'Benchmark'),
      cards: [
        chart('bm_compa', 'horizontal', L('Compa-ratio theo chức danh', 'Compa-ratio by job title'), { metrics: ['compa_ratio'], dimension: 'job_title', sort: 'value_desc', top_n: 15 }, g(0, 0, 5, 9)),
        tableCard('bm_table', L('So với thị trường (Mercer P50)', 'Against the market (Mercer P50)'), { metrics: ['annual_employees', 'annual_comp1_p50', 'market_p50', 'compa_ratio'], dimension: 'job_title' }, g(5, 0, 7, 9)),
      ],
    },
    {
      id: 'data_quality',
      title: L('Chất lượng dữ liệu', 'Data quality'),
      cards: [
        { id: 'dq_note', type: 'text', title: L('Kiểm tra dữ liệu', 'Data checks'), text: L('Các kiểm tra chất lượng dữ liệu nằm ở sheet "Chất lượng dữ liệu" của báo cáo năm và của file xuất dashboard. Màn hình Chỉ số chạy lại từng kiểm tra trên dữ liệu đã nạp.', 'The data quality checks are in the "Data quality" sheet of the yearly report and of the dashboard export. The Metrics screen runs each check on the loaded data.'), grid: g(0, 0, 12, 3) },
      ],
    },
  ],
}
