// Default yearly report layout (the summary sheets). Data_HC, Data_Pay and Meta are fixed by the data contract and are
// not part of this config. Table names and English headers follow TEST_RULES "Report comparison"; they are layout, not
// fixture values.
import type { Label, ReportConfig } from '../types'

const L = (vi: string, en: string): Label => ({ vi, en })
const col = (vi: string, en: string, metric: string, value: 'month' | 'last' | 'window' = 'month') => ({ label: L(vi, en), metric, value })
const item = (vi: string, en: string, metric: string, value: 'last' | 'window') => ({ label: L(vi, en), metric, value })

const PERIOD = L('Kỳ', 'Period')
const COMP = [1, 2, 3, 4, 5]

export const DEFAULT_REPORT: ReportConfig = {
  note: 'Default yearly report: summary sheets are computed from the year alone (R26).',
  confidential_label: L('Bảo mật', 'Confidential'),
  sheets: [
    {
      id: 'overview',
      title: L('Tổng quan', 'Overview'),
      blocks: [
        {
          id: 'overview_table', type: 'summary_table', table: 'tbl_overview', layout: 'items', first_label: L('Chỉ số', 'Metric'), value_label: L('Giá trị', 'Value'),
          items: [
            item('Nhân sự (kỳ cuối)', 'Headcount (last period)', 'headcount', 'last'),
            item('Tuyển mới', 'Hires', 'hires', 'window'),
            item('Nghỉ việc', 'Leavers', 'leavers', 'window'),
            item('Tỷ lệ nghỉ việc quy năm', 'Annualised turnover', 'turnover', 'window'),
            item('Tỷ lệ nghỉ việc tự nguyện quy năm', 'Annualised voluntary turnover', 'turnover_voluntary', 'window'),
            item('COMP 3 bình quân mỗi người mỗi tháng (kỳ cuối)', 'Average COMP 3 per head per month (last period)', 'comp3_per_head', 'last'),
            item('Tổng chi phí COMP 5', 'Total COMP 5 cost', 'comp5_cost', 'window'),
          ],
        },
      ],
    },
    {
      id: 'headcount',
      title: L('Nhân sự', 'Headcount'),
      blocks: [
        {
          id: 'headcount_monthly', type: 'summary_table', table: 'tbl_headcount_monthly', layout: 'monthly', period_metric: 'headcount', first_label: PERIOD,
          columns: [
            col('Nhân sự', 'Headcount', 'headcount'), col('Nam', 'Male', 'headcount_male'), col('Nữ', 'Female', 'headcount_female'),
            col('Tuổi bình quân', 'Average age', 'average_age'), col('Thâm niên bình quân (năm)', 'Average service years', 'average_service'),
          ],
        },
        {
          id: 'headcount_sector', type: 'summary_table', table: 'tbl_headcount_sector', layout: 'groups', period_metric: 'headcount', skip_empty: true,
          dimensions: [{ id: 'sector', label: L('Khối', 'Sector') }], columns: [col('Nhân sự (kỳ cuối)', 'Headcount (last period)', 'headcount', 'last')],
        },
        {
          id: 'headcount_age', type: 'summary_table', table: 'tbl_headcount_age', layout: 'groups', period_metric: 'headcount', all_bins: true,
          dimensions: [{ id: 'age_band', label: L('Nhóm tuổi', 'Age band') }], columns: [col('Nhân sự (kỳ cuối)', 'Headcount (last period)', 'headcount', 'last')],
        },
        {
          id: 'headcount_service', type: 'summary_table', table: 'tbl_headcount_service', layout: 'groups', period_metric: 'headcount', all_bins: true,
          dimensions: [{ id: 'service_band', label: L('Nhóm thâm niên', 'Service band') }], columns: [col('Nhân sự (kỳ cuối)', 'Headcount (last period)', 'headcount', 'last')],
        },
      ],
    },
    {
      id: 'movement',
      title: L('Biến động', 'Movement'),
      blocks: [
        {
          id: 'movement_monthly', type: 'summary_table', table: 'tbl_movement_monthly', layout: 'monthly', period_metric: 'headcount', first_label: PERIOD,
          columns: [
            col('Nhân sự đầu kỳ', 'Begin headcount', 'headcount_begin'), col('Nhân sự cuối kỳ', 'End headcount', 'headcount'),
            col('Tuyển mới', 'Hires', 'hires'), col('Tuyển mới (mới)', 'Hires new', 'hires_new'), col('Tuyển thay thế', 'Hires replacement', 'hires_replacement'),
            col('Tuyển chưa rõ lý do', 'Hires unspecified', 'hires_unspecified'), col('Nghỉ việc', 'Leavers', 'leavers'), col('Tự nguyện', 'Voluntary', 'leavers_voluntary'),
            col('Không đạt thử việc', 'Fail probation', 'leavers_fail_probation'), col('Lý do khác', 'Other reasons', 'leavers_other'),
            col('Tỷ lệ nghỉ việc', 'Turnover', 'turnover'), col('Tỷ lệ nghỉ việc tự nguyện', 'Voluntary turnover', 'turnover_voluntary'),
          ],
        },
      ],
    },
    {
      id: 'compensation',
      title: L('Thu nhập', 'Compensation'),
      blocks: [
        {
          id: 'comp_monthly', type: 'summary_table', table: 'tbl_comp_monthly', layout: 'monthly', period_metric: 'employees_paid', first_label: PERIOD,
          columns: [
            col('Số người có lương', 'Employees paid', 'employees_paid'), col('Lương cơ bản', 'Base', 'cost_base'), col('Phụ cấp', 'Allowances', 'cost_allow'),
            col('Thu nhập biến đổi', 'Variable', 'cost_var'), col('Thưởng dài hạn', 'LTI', 'cost_lti'), col('Phúc lợi', 'Benefits', 'cost_ben'),
            col('Khoản loại trừ', 'Excluded', 'cost_excl'),
            ...COMP.map((n) => col(`COMP ${n} mỗi người`, `COMP ${n} per head`, `comp${n}_per_head`)),
          ],
        },
        {
          id: 'comp_sector', type: 'summary_table', table: 'tbl_comp_sector', layout: 'groups',
          dimensions: [{ id: 'annual_sector', label: L('Khối', 'Sector') }],
          columns: [col('Số người', 'Employees', 'annual_employees', 'window'), ...COMP.map((n) => col(`COMP ${n} năm bình quân`, `COMP ${n} annual average`, `annual_comp${n}`, 'window'))],
        },
      ],
    },
    {
      id: 'benchmark',
      title: L('Đối chuẩn', 'Benchmark'),
      blocks: [
        {
          id: 'benchmark_table', type: 'summary_table', table: 'tbl_benchmark', layout: 'groups', skip_empty: true,
          dimensions: [{ id: 'job_code', label: L('Mã chức danh', 'Job code') }, { id: 'job_title', label: L('Chức danh', 'Job title') }],
          columns: [
            col('Số người', 'Employees', 'annual_employees', 'window'), col('COMP 1 P50', 'COMP 1 P50', 'annual_comp1_p50', 'window'),
            col('P50 thị trường', 'Market P50', 'market_p50', 'window'), col('Compa-ratio', 'Compa-ratio', 'compa_ratio', 'window'),
          ],
        },
      ],
    },
    {
      id: 'data_quality',
      title: L('Chất lượng dữ liệu', 'Data quality'),
      blocks: [{ id: 'data_quality_table', type: 'data_quality', table: 'tbl_data_quality' }],
    },
  ],
}
