// Default semantic preset (T2.5): the standard HR metrics as editable config, not code. It uses the clean tables of
// the default pipeline (hc, pay_items, grade) and two lookup tables the admin imports (pay_item_map, job_map).
// Only values the business rules themselves name appear here (Active, Inactive, BASE..EXCL, New, Replacement,
// Voluntary, Fail probation, Unknown, No HC record); no item names, job codes, IDs or amounts.
import type { Label, Metric, MetricFilter, SemanticConfig } from '../types'
import { DEFAULT_PIPELINE } from './pipeline'

const L = (vi: string, en: string): Label => ({ vi, en })

/** Tables the views read. The first three come from the pipeline, the rest are imported or generated. */
export const SEMANTIC_BASE_TABLES = ['hc', 'pay_items', 'grade', 'pay_item_map', 'job_map', 'settings'] as const
export const SEMANTIC_LOOKUP_IDS = ['pay_item_map', 'job_map'] as const

const is = (column: string, value: string): MetricFilter => ({ column, op: '=', value })
const active = is('status', 'Active')
const inactive = is('status', 'Inactive')
const hire: MetricFilter = { column: 'is_hire', op: '=', value: true }
const bucket = (b: string) => is('bucket', b)

type Behaviour = Metric['time_behaviour']
type Fmt = Metric['format']
const number: Fmt = { kind: 'number', decimals: 0 }
const decimal: Fmt = { kind: 'number', decimals: 1 }
const percent: Fmt = { kind: 'percent', decimals: 1 }
const money: Fmt = { kind: 'money', decimals: 0 }

function leaf(id: string, label: Label, behaviour: Behaviour, better: boolean, format: Fmt, dataset: string, aggregation: NonNullable<Metric['form']>['aggregation'], column?: string, filters?: MetricFilter[]): Metric {
  return {
    id, label, tier: 1, time_behaviour: behaviour, higher_is_better: better, format,
    form: { dataset, aggregation, ...(column ? { column } : {}), ...(filters ? { filters } : {}) },
  }
}
const expr = (id: string, label: Label, behaviour: Behaviour, better: boolean, format: Fmt, expression: string): Metric => ({
  id, label, tier: 2, time_behaviour: behaviour, higher_is_better: better, format, expression,
})
const ratio = (id: string, label: Label, behaviour: Behaviour, better: boolean, format: Fmt, numerator: string, denominator: string): Metric => ({
  id, label, tier: 1, time_behaviour: behaviour, higher_is_better: better, format, form: { aggregation: 'ratio', numerator, denominator },
})

const BUCKETS: [string, string, string, string][] = [
  ['base', 'BASE', 'Lương cơ bản', 'Base pay'],
  ['allow', 'ALLOW', 'Phụ cấp', 'Allowances'],
  ['var', 'VAR', 'Thu nhập biến đổi', 'Variable pay'],
  ['lti', 'LTI', 'Thưởng dài hạn', 'Long-term incentives'],
  ['ben', 'BEN', 'Phúc lợi', 'Benefits'],
  ['excl', 'EXCL', 'Khoản loại trừ', 'Excluded items'],
]
const COMP_NAMES = ['COMP 1', 'COMP 2', 'COMP 3', 'COMP 4', 'COMP 5']

/** Views over the clean tables. Buckets are joined from the pay item map at query time, so a mapping change applies to every year. */
const PEOPLE_SQL = `SELECT h.*, left(CAST(h.hire_date AS VARCHAR), 7) = h.period AS is_hire FROM hc h`

const PAY_SQL = `SELECT p.period, p.employee_id, p.source, p.raw_item, p.amount, coalesce(m.bucket, '') AS bucket
FROM pay_items p
LEFT JOIN (SELECT source_item, any_value(bucket) AS bucket FROM pay_item_map GROUP BY source_item) m ON m.source_item = p.raw_item`

/**
 * One row per paid employee over everything loaded (no period): annualised COMP 1-5 (R11), attributes from the HC row
 * chosen by R24, grade (R21, "Unknown" without a grade row), and the job match of R23 ("*" matches anything; the row
 * with most fixed fields wins; ties go to the first row of the lookup).
 */
const EMPLOYEES_SQL = `WITH s AS (SELECT months_guaranteed FROM settings),
emp AS (
  SELECT employee_id, count(DISTINCT period) AS n, max(period) AS last_period,
    coalesce(sum(amount) FILTER (WHERE bucket = 'BASE'), 0) AS base,
    coalesce(sum(amount) FILTER (WHERE bucket = 'ALLOW'), 0) AS allow,
    coalesce(sum(amount) FILTER (WHERE bucket = 'VAR'), 0) AS var,
    coalesce(sum(amount) FILTER (WHERE bucket = 'LTI'), 0) AS lti,
    coalesce(sum(amount) FILTER (WHERE bucket = 'BEN'), 0) AS ben
  FROM pay GROUP BY employee_id
),
cand AS (
  SELECT e.employee_id, h.dept, h.sector, h.position_code,
    row_number() OVER (
      PARTITION BY e.employee_id
      ORDER BY CASE WHEN h.period = e.last_period THEN 0 WHEN h.period < e.last_period THEN 1 ELSE 2 END,
               CASE WHEN h.period = e.last_period AND h.status <> 'Active' THEN 1 ELSE 0 END,
               CASE WHEN h.period < e.last_period THEN h.period END DESC NULLS LAST,
               CASE WHEN h.period > e.last_period THEN h.period END ASC NULLS LAST
    ) AS rn
  FROM emp e JOIN hc h ON h.employee_id = e.employee_id
),
attr AS (SELECT * FROM cand WHERE rn = 1),
base AS (
  SELECT e.employee_id,
    coalesce(a.sector, 'No HC record') AS sector, coalesce(a.dept, '') AS dept, coalesce(a.position_code, '') AS position_code,
    coalesce(g.grade, 'Unknown') AS grade,
    CAST(e.base AS DOUBLE) / e.n * (SELECT months_guaranteed FROM s) AS comp1,
    CAST(e.allow AS DOUBLE) / e.n * 12 AS a2, CAST(e.var AS DOUBLE) / e.n * 12 AS a3,
    CAST(e.lti AS DOUBLE) / e.n * 12 AS a4, CAST(e.ben AS DOUBLE) / e.n * 12 AS a5
  FROM emp e
  LEFT JOIN attr a ON a.employee_id = e.employee_id
  LEFT JOIN grade g ON g.employee_id = e.employee_id AND g.period = e.last_period
),
jm AS (
  SELECT b.employee_id, j.job_code, j.job_title, TRY_CAST(NULLIF(trim(j.market_p50_comp1), '') AS DOUBLE) AS market_p50,
    row_number() OVER (
      PARTITION BY b.employee_id
      ORDER BY (CASE WHEN j.dept <> '*' THEN 1 ELSE 0 END + CASE WHEN j.position_code <> '*' THEN 1 ELSE 0 END + CASE WHEN j.grade <> '*' THEN 1 ELSE 0 END) DESC,
               j._order
    ) AS rn
  FROM base b JOIN job_map j
    ON (j.dept = '*' OR lower(trim(j.dept)) = lower(trim(b.dept)))
   AND (j.position_code = '*' OR lower(trim(j.position_code)) = lower(trim(b.position_code)))
   AND (j.grade = '*' OR lower(trim(j.grade)) = lower(trim(b.grade)))
)
SELECT b.employee_id, b.sector, b.dept, b.grade,
  b.comp1, b.comp1 + b.a2 AS comp2, b.comp1 + b.a2 + b.a3 AS comp3, b.comp1 + b.a2 + b.a3 + b.a4 AS comp4, b.comp1 + b.a2 + b.a3 + b.a4 + b.a5 AS comp5,
  m.job_code, m.job_title, m.market_p50
FROM base b LEFT JOIN jm m ON m.employee_id = b.employee_id AND m.rn = 1`

const metrics: Metric[] = [
  // Headcount (R1, R22)
  leaf('headcount', L('Nhân sự cuối kỳ', 'Headcount'), 'stock', true, number, 'people', 'count', undefined, [active]),
  leaf('headcount_male', L('Nam', 'Male'), 'stock', true, number, 'people', 'count', undefined, [active, is('gender', 'Male')]),
  leaf('headcount_female', L('Nữ', 'Female'), 'stock', true, number, 'people', 'count', undefined, [active, is('gender', 'Female')]),
  leaf('average_age', L('Tuổi trung bình', 'Average age'), 'stock', false, decimal, 'people', 'avg', 'age', [active]),
  leaf('average_service', L('Thâm niên trung bình (năm)', 'Average service years'), 'stock', true, decimal, 'people', 'avg', 'service_years', [active]),
  // Movement (R2, R3, R4, R5)
  leaf('hires', L('Tuyển mới trong kỳ', 'Hires'), 'flow', true, number, 'people', 'count', undefined, [hire]),
  leaf('hires_new', L('Tuyển mới (vị trí mới)', 'Hires new'), 'flow', true, number, 'people', 'count', undefined, [hire, is('recruit_reason', 'New')]),
  leaf('hires_replacement', L('Tuyển thay thế', 'Hires replacement'), 'flow', true, number, 'people', 'count', undefined, [hire, is('recruit_reason', 'Replacement')]),
  leaf('hires_unspecified', L('Tuyển không rõ lý do', 'Hires unspecified'), 'flow', false, number, 'people', 'count', undefined, [hire, is('recruit_reason', 'Unspecified')]),
  leaf('leavers', L('Nghỉ việc', 'Leavers'), 'flow', false, number, 'people', 'count', undefined, [inactive]),
  leaf('leavers_voluntary', L('Nghỉ tự nguyện', 'Voluntary leavers'), 'flow', false, number, 'people', 'count', undefined, [inactive, is('resign_reason', 'Voluntary')]),
  leaf('leavers_fail_probation', L('Không đạt thử việc', 'Fail probation'), 'flow', false, number, 'people', 'count', undefined, [inactive, is('resign_reason', 'Fail probation')]),
  expr('leavers_other', L('Nghỉ vì lý do khác', 'Other reasons'), 'flow', false, number, '{{leavers}} - {{leavers_voluntary}} - {{leavers_fail_probation}}'),
  expr('headcount_begin', L('Nhân sự đầu kỳ', 'Begin headcount'), 'stock', true, number, '{{headcount:prev}}'),
  expr('turnover_denominator', L('Mẫu số tỷ lệ nghỉ việc', 'Turnover denominator'), 'stock', true, decimal,
    'CASE WHEN {{headcount_begin}} IS NULL THEN {{headcount}} ELSE ({{headcount_begin}} + {{headcount}}) / 2.0 END'),
  ratio('turnover', L('Tỷ lệ nghỉ việc', 'Turnover'), 'rate', false, percent, 'leavers', 'turnover_denominator'),
  ratio('turnover_voluntary', L('Tỷ lệ nghỉ tự nguyện', 'Voluntary turnover'), 'rate', false, percent, 'leavers_voluntary', 'turnover_denominator'),
  // Compensation (R9, R11)
  leaf('employees_paid', L('Số người được trả lương', 'Employees paid'), 'stock', true, number, 'pay', 'count_distinct', 'employee_id'),
  ...BUCKETS.map(([id, code, vi, en]) => leaf(`cost_${id}`, L(vi, en), 'flow', false, money, 'pay', 'sum', 'amount', [bucket(code)])),
  expr('comp1_cost', L('Tổng COMP 1', 'COMP 1 cost'), 'flow', false, money, '{{cost_base}}'),
  expr('comp2_cost', L('Tổng COMP 2', 'COMP 2 cost'), 'flow', false, money, '{{comp1_cost}} + {{cost_allow}}'),
  expr('comp3_cost', L('Tổng COMP 3', 'COMP 3 cost'), 'flow', false, money, '{{comp2_cost}} + {{cost_var}}'),
  expr('comp4_cost', L('Tổng COMP 4', 'COMP 4 cost'), 'flow', false, money, '{{comp3_cost}} + {{cost_lti}}'),
  expr('comp5_cost', L('Tổng COMP 5', 'COMP 5 cost'), 'flow', false, money, '{{comp4_cost}} + {{cost_ben}}'),
  ...COMP_NAMES.map((name, i) =>
    ratio(`comp${i + 1}_per_head`, L(`${name} bình quân mỗi người`, `${name} per head`), 'average', true, money, `comp${i + 1}_cost`, 'employees_paid'),
  ),
  // Annual compensation per employee and benchmark (R11, R23, R24)
  leaf('annual_employees', L('Số người (lương năm)', 'Employees'), 'stock', true, number, 'employees', 'count'),
  ...COMP_NAMES.map((name, i) => leaf(`annual_comp${i + 1}`, L(`${name} năm bình quân`, `${name} annual average`), 'stock', true, money, 'employees', 'avg', `comp${i + 1}`)),
  leaf('annual_comp1_p50', L('COMP 1 P50', 'COMP 1 P50'), 'stock', true, money, 'employees', 'median', 'comp1'),
  leaf('market_p50', L('P50 thị trường', 'Market P50'), 'stock', true, money, 'employees', 'max', 'market_p50'),
  ratio('compa_ratio', L('Compa-ratio', 'Compa-ratio'), 'flow', true, percent, 'annual_comp1_p50', 'market_p50'),
]

type Rule = NonNullable<SemanticConfig['data_quality']>[number]
const rule = (id: string, severity: Rule['severity'], vi: string, en: string, mvi: string, men: string, sql: string): Rule => ({
  id, label: L(vi, en), severity, sql, message: L(mvi, men),
})

/** Data-quality checks (R9, R14-R17, R22, R25). Each query returns the offending rows; the count is the number of rows. */
const DATA_QUALITY: Rule[] = [
  rule('unmapped_pay_items', 'fail', 'Khoản thu nhập chưa phân loại', 'Unmapped pay items',
    'Có khoản thu nhập chưa có trong bảng phân loại; chúng bị loại khỏi mọi COMP.', 'Some pay items are not in the pay item map; they are excluded from every COMP.',
    `SELECT DISTINCT raw_item FROM pay WHERE bucket = ''`),
  rule('pay_without_hc', 'warn', 'Có lương nhưng không có hồ sơ nhân sự', 'Pay without an HC record',
    'Nhân viên có dòng lương trong tháng nhưng không có trong danh sách nhân sự cùng tháng.', 'Employees with pay rows in a month but no HC row in the same month.',
    `SELECT DISTINCT p.period, p.employee_id FROM pay p WHERE NOT EXISTS (SELECT 1 FROM hc h WHERE h.period = p.period AND h.employee_id = p.employee_id)`),
  rule('double_payroll', 'warn', 'Có trong hai bảng lương', 'In both payrolls',
    'Nhân viên có trong cả bảng lương văn phòng và kinh doanh cùng tháng; cả hai khoản đều được tính.', 'Employees in both payrolls in one month; both amounts are counted.',
    `SELECT period, employee_id FROM pay GROUP BY period, employee_id
HAVING bool_or('+' || source || '+' LIKE '%+PAY_OFFICE+%') AND bool_or('+' || source || '+' LIKE '%+PAY_SALES+%')`),
  rule('negative_amounts', 'info', 'Có khoản âm', 'Negative amounts',
    'Nhân viên có khoản thu nhập âm trong tháng (truy thu, điều chỉnh); số âm được giữ nguyên.', 'Employees with a negative amount in a month (back pay, corrections); negatives are kept.',
    `SELECT DISTINCT period, employee_id FROM pay WHERE amount < 0`),
  rule('leaver_missing_reason', 'warn', 'Nghỉ việc thiếu lý do hoặc ngày', 'Leaver without reason or date',
    'Dòng nghỉ việc thiếu lý do hoặc ngày nghỉ; lý do trống được tính là "Lý do khác".', 'Leaver rows with no reason or no date; a blank reason counts as "Other reasons".',
    `SELECT period, employee_id FROM hc WHERE status = 'Inactive' AND (coalesce(resign_reason, '') IN ('', 'Unspecified') OR coalesce(CAST(resign_date AS VARCHAR), '') = '')`),
  rule('hire_missing_reason', 'warn', 'Tuyển mới thiếu lý do tuyển', 'Hire without a recruit reason',
    'Nhân viên tuyển trong kỳ nhưng không có lý do tuyển.', 'Hires in the month with no recruit reason.',
    `SELECT period, employee_id FROM people WHERE is_hire AND coalesce(recruit_reason, '') IN ('', 'Unspecified')`),
  rule('age_out_of_range', 'warn', 'Tuổi ngoài khoảng 16-70', 'Age out of range',
    'Nhân viên đang làm việc có tuổi dưới 16 hoặc trên 70.', 'Active employees younger than 16 or older than 70.',
    `SELECT period, employee_id, age FROM hc WHERE status = 'Active' AND (age < 16 OR age > 70)`),
  rule('hc_month_gaps', 'warn', 'Thiếu tháng nhân sự', 'Missing HC months',
    'Có tháng nằm giữa tháng đầu và tháng cuối nhưng không có dữ liệu nhân sự.', 'Months between the first and last HC month that have no HC data.',
    `WITH p AS (SELECT DISTINCT period FROM hc),
r AS (SELECT min(period) AS lo, max(period) AS hi FROM p),
m AS (SELECT strftime(g.d, '%Y-%m') AS period FROM r, generate_series(CAST(r.lo || '-01' AS DATE), CAST(r.hi || '-01' AS DATE), INTERVAL 1 MONTH) AS g(d))
SELECT m.period FROM m LEFT JOIN p ON p.period = m.period WHERE p.period IS NULL`),
]

/** Columns of the two lookup tables the views read; the admin imports the rows. */
const LOOKUP_COLUMNS: Record<(typeof SEMANTIC_LOOKUP_IDS)[number], string[]> = {
  pay_item_map: ['source_item', 'item_code', 'label_vi', 'label_en', 'bucket'],
  job_map: ['dept', 'position_code', 'grade', 'job_code', 'job_title', 'market_p50_comp1'],
}

/**
 * Every lookup table the config reads must be declared here (the cross-reference check refuses a lookup step whose table
 * is unknown). The pipeline's tables get the columns its own steps use: the match column (default `raw`) and the outputs.
 */
function declaredLookups(): NonNullable<SemanticConfig['lookups']> {
  const out = new Map<string, string[]>()
  for (const id of SEMANTIC_LOOKUP_IDS) out.set(id, LOOKUP_COLUMNS[id])
  for (const source of DEFAULT_PIPELINE.sources ?? [])
    for (const step of source.steps ?? [])
      if (step.type === 'lookup' && !out.has(step.table)) out.set(step.table, [...new Set([step.match ?? 'raw', ...step.outputs.map((o) => o.from)])])
  return [...out].map(([id, columns]) => ({ id, columns, rows: [] }))
}

export const DEFAULT_SEMANTIC: SemanticConfig = {
  lookups: declaredLookups(),
  datasets: [
    { id: 'people', label: L('Nhân sự theo tháng', 'People by month'), sql: PEOPLE_SQL },
    { id: 'pay', label: L('Thu nhập theo khoản', 'Pay items with bucket'), sql: PAY_SQL },
    { id: 'employees', label: L('Lương năm theo nhân viên', 'Annual pay per employee'), sql: EMPLOYEES_SQL, period_column: null },
  ],
  dimensions: [
    { id: 'sector', label: L('Khối', 'Sector'), dataset: 'people', column: 'sector' },
    { id: 'gender', label: L('Giới tính', 'Gender'), dataset: 'people', column: 'gender', sort: ['Male', 'Female'] },
    {
      id: 'age_band', label: L('Nhóm tuổi', 'Age band'), dataset: 'people', column: 'age',
      bins: [
        { label: L('<30', '<30'), max: 30 },
        { label: L('30-39', '30-39'), min: 30, max: 40 },
        { label: L('40-49', '40-49'), min: 40, max: 50 },
        { label: L('50+', '50+'), min: 50 },
      ],
    },
    {
      id: 'service_band', label: L('Nhóm thâm niên', 'Service band'), dataset: 'people', column: 'service_years',
      bins: [
        { label: L('<1', '<1'), max: 1 },
        { label: L('1-<3', '1-<3'), min: 1, max: 3 },
        { label: L('3-<10', '3-<10'), min: 3, max: 10 },
        { label: L('10+', '10+'), min: 10 },
      ],
    },
    { id: 'annual_sector', label: L('Khối', 'Sector'), dataset: 'employees', column: 'sector' },
    { id: 'job_code', label: L('Mã vị trí', 'Job code'), dataset: 'employees', column: 'job_code' },
    { id: 'job_title', label: L('Tên vị trí', 'Job title'), dataset: 'employees', column: 'job_title' },
  ],
  metrics,
  data_quality: DATA_QUALITY,
  settings: { months_guaranteed: 12, min_group_size: 1, turnover_alert: 0.2 },
}
