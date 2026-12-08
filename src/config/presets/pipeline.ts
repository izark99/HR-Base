// Default pipeline preset: the six source types of the sample input layout. It holds column headers of that layout and
// the generic rules of the business (R6-R22). It holds no file-name prefixes, employee IDs, pay item names or amounts:
// sources are found by header signature and the lookup tables (maps) are imported by the admin.
import type { ColumnSpec, Label, PipelineConfig, PipelineSource, PipelineStep } from '../types'

const L = (vi: string, en: string): Label => ({ vi, en })

const ID_ALIASES = ['Mã NV', 'Mã nhân viên', 'Ma NV']
const PERIOD: PipelineStep = {
  type: 'period',
  try: [
    { from: 'file_name', pattern: '(?<year>\\d{4})(?<month>\\d{2})' },
    { from: 'title_cell', pattern: 'THÁNG\\s+(?<month>\\d{1,2})/(?<year>\\d{4})', max_rows: 5 },
  ],
}
const header = (rows = 1): PipelineStep => ({ type: 'header', id_aliases: ID_ALIASES, rows })
const idColumn: ColumnSpec = { id: 'employee_id', from: ID_ALIASES, type: 'text', required: true }
const clean: PipelineStep = { type: 'clean', trim: true, skip_rows_without: 'employee_id' }

const PAY_COLUMNS = ['period', 'employee_id', 'source', 'raw_item', 'item_code', 'bucket', 'amount']
const payTarget: PipelineStep = { type: 'target', table: 'pay_items', columns: PAY_COLUMNS, dedupe_key: ['period', 'employee_id', 'source', 'raw_item'], replace_by: ['period'] }
const payMap: PipelineStep = {
  type: 'lookup',
  table: 'pay_item_map',
  key: 'raw_item',
  match: 'source_item',
  outputs: [
    { column: 'item_code', from: 'item_code', default: '' },
    { column: 'bucket', from: 'bucket', default: '' },
  ],
  on_missing: 'default',
}

/** Wide payroll sheet: ID, name and total columns are declared; every other column is a pay item (R10). */
const widePayroll = (id: string, label: Label, sourceType: string, signature: string[], headerRows: number, total: string): PipelineSource => ({
  id,
  label,
  steps: [
    { type: 'detect', headers_all: signature },
    header(headerRows),
    PERIOD,
    {
      type: 'columns',
      columns: [
        idColumn,
        { id: 'seq', from: ['STT'], type: 'text' },
        { id: 'full_name', from: ['Họ và tên', 'Họ tên'], type: 'text' },
        { id: 'total', from: [total], type: 'amount' },
      ],
    },
    clean,
    { type: 'unpivot', name_column: 'raw_item', value_column: 'amount', value_type: 'amount', skip_zero: true, skip_empty: true },
    { type: 'derive', column: 'source', sql: `'${sourceType}'` },
    payMap,
    payTarget,
  ],
})

const hcSource: PipelineSource = {
  id: 'headcount',
  label: L('Danh sách nhân sự', 'Headcount list'),
  steps: [
    { type: 'detect', headers_all: ['Mã NV', 'Ngày vào làm', 'Trạng thái'] },
    header(),
    PERIOD,
    {
      type: 'columns',
      columns: [
        idColumn,
        { id: 'full_name', from: ['Họ và tên', 'Họ tên'], type: 'text' },
        { id: 'gender_raw', from: ['Giới tính'], type: 'text' },
        { id: 'birth_date', from: ['Ngày sinh'], type: 'date' },
        { id: 'nationality', from: ['Quốc tịch'], type: 'text' },
        { id: 'education', from: ['Trình độ'], type: 'text' },
        { id: 'hire_date', from: ['Ngày vào làm'], type: 'date' },
        { id: 'recruit_raw', from: ['Lý do tuyển'], type: 'text' },
        { id: 'status_raw', from: ['Trạng thái'], type: 'text', required: true },
        { id: 'resign_date', from: ['Ngày nghỉ việc'], type: 'date' },
        { id: 'resign_raw', from: ['Lý do nghỉ'], type: 'text' },
        { id: 'contract_type', from: ['Loại hợp đồng'], type: 'text' },
        { id: 'location', from: ['Nơi làm việc'], type: 'text' },
        { id: 'dept', from: ['Phòng ban'], type: 'text' },
        { id: 'sector', from: ['Khối'], type: 'text' },
        { id: 'position_code', from: ['Mã chức danh'], type: 'text' },
        { id: 'position_group', from: ['Nhóm chức danh'], type: 'text' },
        { id: 'position_title', from: ['Chức danh'], type: 'text' },
      ],
    },
    clean,
    // A status that is not in the map rejects the row (R1, R2 depend on it).
    { type: 'lookup', table: 'status_map', key: 'status_raw', outputs: [{ column: 'status', from: 'value' }], on_missing: 'reject' },
    { type: 'lookup', table: 'gender_map', key: 'gender_raw', outputs: [{ column: 'gender', from: 'value', default: 'Unknown' }], on_missing: 'default' },
    { type: 'lookup', table: 'recruit_reason_map', key: 'recruit_raw', outputs: [{ column: 'recruit_reason', from: 'value', default: 'Unspecified' }], on_missing: 'default' },
    { type: 'lookup', table: 'resign_reason_map', key: 'resign_raw', outputs: [{ column: 'resign_reason', from: 'value', default: 'Other' }], on_missing: 'default' },
    // The resign reason only exists for leavers (R17).
    { type: 'derive', column: 'resign_reason', sql: "CASE WHEN status = 'Inactive' THEN resign_reason ELSE '' END" },
    // Completed years at the last day of the period (R22). Written out because date_sub('year') differs on 29 February.
    {
      type: 'derive',
      column: 'age',
      sql: "year(last_day(CAST(period || '-01' AS DATE))) - year(birth_date) - CASE WHEN (month(last_day(CAST(period || '-01' AS DATE))), day(last_day(CAST(period || '-01' AS DATE)))) < (month(birth_date), day(birth_date)) THEN 1 ELSE 0 END",
    },
    {
      type: 'derive',
      column: 'service_years',
      sql: "year(last_day(CAST(period || '-01' AS DATE))) - year(hire_date) - CASE WHEN (month(last_day(CAST(period || '-01' AS DATE))), day(last_day(CAST(period || '-01' AS DATE)))) < (month(hire_date), day(hire_date)) THEN 1 ELSE 0 END",
    },
    { type: 'pii', columns: ['full_name', 'birth_date'], drop: false },
    {
      type: 'target',
      table: 'hc',
      columns: [
        'period', 'employee_id', 'full_name', 'status', 'gender', 'birth_date', 'nationality', 'education', 'hire_date', 'recruit_reason',
        'resign_date', 'resign_reason', 'contract_type', 'location', 'dept', 'sector', 'position_code', 'position_group', 'position_title', 'age', 'service_years',
      ],
      dedupe_key: ['period', 'employee_id'],
      replace_by: ['period'],
    },
  ],
}

const gradeSource: PipelineSource = {
  id: 'grade',
  label: L('Bậc lương', 'Pay grade'),
  steps: [
    { type: 'detect', headers_all: ['Mã NV', 'Bậc mới'] },
    header(),
    PERIOD,
    {
      type: 'columns',
      columns: [
        idColumn,
        { id: 'grade_old', from: ['Bậc cũ'], type: 'text' },
        { id: 'grade_new', from: ['Bậc mới'], type: 'text' },
        { id: 'coefficient', from: ['Hệ số'], type: 'number', default: 0 },
      ],
    },
    clean,
    // The new grade wins when it is not blank, else the old one (R21).
    { type: 'derive', column: 'grade', sql: "coalesce(NULLIF(grade_new, ''), NULLIF(grade_old, ''), 'Unknown')" },
    { type: 'target', table: 'grade', columns: ['period', 'employee_id', 'grade', 'coefficient'], dedupe_key: ['period', 'employee_id'], replace_by: ['period'] },
  ],
}

const otherIncomeSource: PipelineSource = {
  id: 'other_income',
  label: L('Thu nhập khác (dạng dài)', 'Other income (long format)'),
  steps: [
    { type: 'detect', headers_all: ['Ma NV', 'Khoan muc'] },
    header(),
    PERIOD,
    {
      type: 'columns',
      columns: [idColumn, { id: 'raw_item', from: ['Khoan muc'], type: 'text', required: true }, { id: 'amount', from: ['So tien'], type: 'amount' }],
    },
    clean,
    { type: 'filter', sql: 'amount IS NOT NULL AND amount <> 0', reason: L('số tiền bằng 0 hoặc trống', 'zero or empty amount') },
    { type: 'derive', column: 'source', sql: "'OTHER_INCOME'" },
    payMap,
    payTarget,
  ],
}

export const DEFAULT_PIPELINE: PipelineConfig = {
  note: 'Default preset: headcount, two payroll layouts, insurance, grade and long-format other income.',
  sources: [
    hcSource,
    widePayroll('payroll_two_row_header', L('Bảng lương, tiêu đề hai dòng', 'Payroll with a two-row header'), 'PAY_OFFICE', ['Mã NV', 'THU NHẬP CỐ ĐỊNH'], 2, 'Tổng thu nhập'),
    widePayroll('payroll_one_row_header', L('Bảng lương, tiêu đề một dòng', 'Payroll with a one-row header'), 'PAY_SALES', ['Mã nhân viên', 'Thực lĩnh'], 1, 'Thực lĩnh'),
    widePayroll('insurance', L('Bảo hiểm', 'Insurance'), 'INSURANCE', ['Mã NV', 'Lương đóng BH'], 1, 'Lương đóng BH'),
    gradeSource,
    otherIncomeSource,
  ],
}

/** Empty lookup tables the preset refers to. The admin imports their rows (for example from CSV). */
export const DEFAULT_LOOKUP_IDS = ['status_map', 'gender_map', 'recruit_reason_map', 'resign_reason_map', 'pay_item_map'] as const
