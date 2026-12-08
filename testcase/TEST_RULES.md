# HR-Base acceptance test rules

All data in `testcase/` is synthetic. No real person, salary or company is used.
This folder is **read-only for the build**: never edit scripts, rules or config here.
Generated folders (`data/`, `expected/`) are produced only by the scripts below.

## Commands

```bash
pip install openpyxl==3.1.5
python testcase/make_fixtures.py --dataset A --out testcase/data/A
python testcase/make_fixtures.py --dataset B --out testcase/data/B
python testcase/reference_oracle.py --dataset A --data testcase/data/A --config testcase/config --out testcase/expected/A
python testcase/reference_oracle.py --dataset B --data testcase/data/B --config testcase/config --out testcase/expected/B
python testcase/make_fixtures.py --dataset C --out testcase/data/C
python testcase/reference_oracle.py --dataset C --data testcase/data/C --config testcase/config --out testcase/expected/C
python testcase/compare_report.py <exported.xlsx> testcase/expected/A/report_expected.xlsx
# performance only (5,000 people x 60 months, git-ignored):
python testcase/make_fixtures.py --dataset PERF --out testcase/data/perf
```

The oracle exits 1 if any designed-case assertion fails. `compare_report.py` exits 1 on any difference.

## Two-stage flow under test

1. **Tool (monthly):** the user uploads last month's yearly report (none in January) plus the raw files of the new
   month. The Tool reads the report's data sheets as the earlier months, runs the pipeline on the new raw files,
   and writes the updated yearly report (YTD). One file per calendar year: `report_<YYYY>.xlsx`.
2. **Dashboard:** the user uploads up to 5 yearly reports (typically the last 5 years). The dashboard reads only
   their data sheets (`Data_HC`, `Data_Pay`) and recomputes every metric with the currently published config.

Oracle outputs per dataset (`expected/<ds>/`):

| File | What it checks |
| --- | --- |
| `report_<YYYY>.xlsx` | Tool output after the last month of that year in the dataset (A: 2025; B: 2024 and 2025; C: 2023, 2024, 2025 Jan–Sep) |
| `dashboard_expected.xlsx` | Dashboard Excel export after loading all yearly reports of the dataset, filter = all |
| `dashboard_expected_alt_turnover.xlsx` (A only) | Same, after the turnover denominator is changed to end-of-month headcount |
| `clean/*.csv` | Pipeline output (gate G1) |

## Datasets

| Dataset | Periods | Filler employees | Differences |
| --- | --- | --- | --- |
| A | 2025-01 .. 2025-12 | 45 | Base case; uses `config/pay_item_map.csv` |
| B | 2024-07 .. 2025-06 (crosses a year) | 60 | Office payroll has an extra column "Phụ cấp nhà ở", mapped only by `config/pay_item_map_B.csv` |
| C | 2023-01 .. 2025-09 (current year open at September) | 50 | Time comparisons: YTD Jan–Sep 2025 vs Jan–Sep 2024, 3-year YTD trend; uses `pay_item_map_B.csv`; checked by `assert_time`, not by the designed-case table below |
| PERF | 2021-01 .. 2025-12 (5 years) | 5,000 | Performance only, no expected output |

Event months below are given as an index `k` into the dataset's periods (k = 0 is the first month).

## Input layout (`data/<ds>/raw/`)

| Source id | File name | Sheet layout | ID column |
| --- | --- | --- | --- |
| HC | `NHANSU_YYYYMM.xlsx` | Title row 1, export date row 2, blank row 3, header row 4, data from row 5, footer "Tổng số nhân sự: N" without ID | Mã NV |
| PAY_OFFICE | `LUONG_VP_YYYYMM.xlsx`; month k = 6 is `LUONG_VP_thang<M>.xlsx` | Title rows 1-2, two-row merged header rows 4-5 (groups "THU NHẬP CỐ ĐỊNH", "THU NHẬP BIẾN ĐỔI"), data from row 6, total row "TỔNG CỘNG" without ID | Mã NV |
| PAY_SALES | `LUONG_KD_YYYYMM.xlsx`; month k = 2 also `LUONG_KD_YYYYMM_v2.xlsx` | Title rows 1-3, header row 5, data from row 6, total row "TỔNG" without ID | Mã nhân viên |
| INSURANCE | `BAOHIEM_YYYYMM.xlsx` | Header row 1 | Mã NV |
| GRADE | `BACLUONG_YYYYMM.xlsx` | Header row 1 | Mã NV |
| OTHER_INCOME | `THUNHAPKHAC_YYYYMM.csv` (UTF-8 with BOM, comma) | Long format: Ma NV, Khoan muc, So tien, Ghi chu | Ma NV |

HC columns: STT, Mã NV, Họ và tên, Giới tính, Ngày sinh, Quốc tịch, Trình độ, Ngày vào làm, Lý do tuyển, Trạng thái,
Ngày nghỉ việc, Lý do nghỉ, Loại hợp đồng, Nơi làm việc, Phòng ban, Khối, Mã chức danh, Nhóm chức danh, Chức danh.

Columns that are never pay items: PAY_OFFICE {STT, Mã NV, Họ và tên, Tổng thu nhập}; PAY_SALES {STT, Mã nhân viên,
Họ tên, Thực lĩnh}; INSURANCE {Mã NV, Họ và tên, Lương đóng BH}.

Lookup tables in `config/`: `gender_map.csv`, `status_map.csv`, `recruit_reason_map.csv`, `resign_reason_map.csv`,
`pay_item_map.csv` / `pay_item_map_B.csv`, `job_map.csv`, `settings.csv`. The acceptance run imports these into the
app's draft config through the admin import feature, then publishes. They must not be hardcoded in app code.

## Rules

| Id | Rule |
| --- | --- |
| R1 | Headcount of a period = HC rows of that period with status Active ("Đang làm"). |
| R2 | Leavers of a period = HC rows of that period with status Inactive ("Đã nghỉ"). A leaver appears only in the month they leave. |
| R3 | Hires of a period = HC rows of that period (any status) whose hire date falls in that period. Split by mapped recruit reason: New, Replacement, Unspecified (blank). The recruit reason on older rows is ignored. |
| R4 | Monthly turnover = leavers / average(previous-month headcount, headcount). If the previous month has no HC file, the average is the current headcount and "Begin headcount" is empty. Voluntary turnover uses voluntary leavers. |
| R5 | Range turnover: annualised = (sum of leavers / mean of the monthly averages) x 12 / number of HC months. Same for voluntary. Alternative config (acceptance step 9): the monthly denominator is the end headcount. |
| R6 | Header location: the first row within the first 10 rows that contains an ID alias ("Mã NV", "Mã nhân viên", "Ma NV"). For a source with 2 header rows, each column name is the last non-empty value top to bottom (merged cells count as empty below their top-left cell). |
| R7 | Amounts: numbers as is; text with ".", "," or spaces as thousands separators is a whole number ("15.000.000", "7,500,000"); "(500.000)" or "-500.000" is negative. |
| R8 | Rows with an empty ID are skipped (title, total, footer and blank rows). |
| R9 | Pay items are mapped by `source_item` to `item_code` and bucket (BASE, ALLOW, VAR, LTI, BEN, EXCL). Unmapped items are kept in the clean table with empty bucket, excluded from every COMP, and reported. |
| R10 | Wide payroll sheets are unpivoted: every column except the ID and the "never pay items" list becomes an item. Zero and empty amounts are skipped. |
| R11 | COMP 1 = BASE, COMP 2 = COMP 1 + ALLOW, COMP 3 = COMP 2 + VAR, COMP 4 = COMP 3 + LTI, COMP 5 = COMP 4 + BEN. Monthly per head = bucket total / employees paid (distinct IDs with any pay row in the period). Annualised per employee = average monthly amount over the months the employee has pay rows x 12, except BASE x months_guaranteed (12). |
| R12 | Loading a file whose (source, period) is already loaded replaces those rows and shows a notice. Files load in name order, so `_v2` replaces the earlier file. |
| R13 | Loading a byte-identical file a second time changes nothing and shows a notice. |
| R14 | Data quality `pay_without_hc`: employee-months with pay rows but no HC row in the same period (warn). |
| R15 | `double_payroll`: employee-months present in both PAY_OFFICE and PAY_SALES (warn). Amounts from both are counted. |
| R16 | `negative_amounts`: employee-months with any negative amount (info). Negative amounts are kept. |
| R17 | `leaver_missing_reason`: Inactive rows with blank resign reason or blank resign date (warn); blank reason counts as "Other reasons" in Movement. `hire_missing_reason`: hires with blank recruit reason (warn). |
| R18 | Period = `YYYYMM` in the file name; otherwise "THÁNG MM/YYYY" in the first 5 rows. |
| R19 | Dates may be Excel date cells or `dd/mm/yyyy` text. |
| R20 | Insurance amounts are taken as given (the fixture caps insured salary at 36,000,000). |
| R21 | Grade = "Bậc mới" when not blank, else "Bậc cũ"; employees without a grade row have grade "Unknown". |
| R22 | Age and service years = completed years at the last day of the period. Age bands <30, 30-39, 40-49, 50+. Service bands <1, 1-<3, 3-<10, 10+. `age_out_of_range`: Active rows with age < 16 or > 70 (warn). |
| R23 | Job match on (dept, position code, grade); "*" matches anything; the matching row with most non-"*" fields wins, ties go to the first row. Benchmark P50 = median (linear interpolation) of annual COMP 1; compa-ratio = P50 / market P50 when the market value is given. |
| R24 | Attributes of an employee for annual figures come from the HC row of their latest pay month (Active row first), else the latest earlier HC row, else the earliest later one, else "No HC record". |
| R25 | `hc_month_gaps`: number of missing months between the first and last HC month (warn). Status of every check is "pass" when its count is 0. |
| R26 | A yearly report holds only its own calendar year. Its summary sheets are computed from that year alone, so its first month has an empty "Begin headcount" even when the previous year exists. |
| R27 | Yearly report data contract: sheet `Data_HC` (table `tbl_data_hc`, one row per HC row, key `period|employee_id|status`, dates as `YYYY-MM-DD` text, plus Grade), sheet `Data_Pay` (table `tbl_data_pay`, one row per employee-month, key `period|employee_id`, column "Sources" = sorted source ids joined by "+", then one column per raw pay item name sorted A-Z, empty when zero), sheet `Meta` (table `tbl_meta`: Format = "HR-Base yearly report", Schema version = 1, Year, Months = comma list). Pay items are stored by raw name so a later mapping change applies to old years too. |
| R29 | Time windows in the dashboard: an "as of" month (default: latest loaded month) and a view (Month, QTD, YTD default, Rolling 12 months, Full year). Over a window, flow metrics (hires, leavers, costs) are summed, stock metrics (headcount) take the last month of the window, rates are annualised: (sum of leavers / mean of monthly averages) x 12 / months in the window. Monthly values are computed over all loaded years first, so a window starting in January uses December of the year before. "Average COMP 3 per head per month" = total COMP 3 cost / total employee-months paid in the window. |
| R30 | Comparison (default "Same period last year"): the same months one year earlier. When that window is not complete in the loaded data, the comparison is empty (no partial comparison). Change = current - prior; Change % = change / prior, empty for rates (rates show a point difference). The YTD trend shows the same window for every loaded year with its month count and "complete" or "partial". |
| R28 | YTD update: uploading a yearly report plus raw files of a month already in it replaces that month (notice shown); the result after 12 monthly updates equals generating the year in one run. The dashboard computes across all loaded years, so the first month of a later year uses the previous year's last month as "Begin headcount". |

## Designed test cases

| Employee | Case | Rule | Where |
| --- | --- | --- | --- |
| NV0001 | Base salary written as text "15.000.000"; one unmapped other-income item "Khoản chưa phân loại" at k = 6 | R7, R9 | PAY_OFFICE, OTHER_INCOME |
| NV0002 | Hired at k = 2, reason "Tuyển mới" | R3 | HC |
| NV0003 | Voluntary leaver at k = 3 | R2 | HC |
| NV0004 | Replacement hire at k = 4 | R3 | HC |
| NV0005 | Hired before the range, fails probation at k = 1 | R2, R3 | HC |
| NV0006 | Hired at k = 7 with blank reason | R3, R17 | HC |
| NV0007 | Hired and left in the same month k = 8 | R2, R3 | HC |
| NV0008 | Leaves on the last day of k = 9 with blank reason | R2, R17 | HC |
| NV0900 | Paid in PAY_SALES at k = 1, never in HC | R14, R24 | PAY_SALES |
| NV0010 | In both payrolls at k = 5 | R15 | PAY_OFFICE, PAY_SALES |
| NV0011 | Back pay "(500.000)" at k = 4 | R7, R16 | PAY_OFFICE |
| NV0012 | Turns exactly 30 on the last day of the range; birth date as text | R19, R22 | HC |
| NV0013 | Exactly 1 year of service on the last day | R22 | HC |
| NV0014 | Exactly 3 years of service on the last day | R22 | HC |
| NV0015 | Exactly 70 on the last day: not flagged | R22 | HC |
| NV0016 | Turns 71 in month k = 5: flagged in k = 5..11 (7 rows) | R22 | HC |
| NV0017 | Base 60,000,000; insurance at the cap; manager LTI in December | R11, R20 | INSURANCE, OTHER_INCOME |
| NV0019 | IT specialist: specific job row beats the generic one | R23 | job_map |
| NV0020 | Sales commission as "6,500,000"-style text; corrected by `_v2` file (+1,000,000) at k = 2 | R7, R12 | PAY_SALES |
| NV0021 | Grade G6 department head: grade-specific job row | R21, R23 | GRADE, job_map |
| odd IDs | Hire date as `dd/mm/yyyy` text | R19 | HC |
| odd IDs | "Bậc mới" blank, grade from "Bậc cũ" | R21 | GRADE |
| month k = 6 | Office payroll file without period in its name | R18 | PAY_OFFICE |

## Expected totals (both datasets, hand-computed)

| Measure | A | B |
| --- | --- | --- |
| Headcount, first month | 61 | 76 |
| Headcount, last month | 61 | 76 |
| Leavers by month (k = 0..11) | 0,1,0,1,0,0,0,0,1,1,0,0 | same |
| Hires by month (k = 0..11) | 0,0,1,0,1,0,0,1,1,0,0,0 | same |
| Hires new / replacement / unspecified | 2 / 1 / 1 | same |
| Leavers voluntary / fail probation / other | 2 / 1 / 1 | same |
| unmapped_pay_items | 1 (fail) | 1 (fail) |
| pay_without_hc | 1 | 1 |
| double_payroll | 1 | 1 |
| negative_amounts | 1 | 1 |
| leaver_missing_reason | 1 | 1 |
| hire_missing_reason | 1 | 1 |
| age_out_of_range | 7 | 7 |
| hc_month_gaps | 0 (pass) | 0 (pass) |
| NV0017 "BHXH (DN)" every month | 6,300,000 | 6,300,000 |
| NV0020 "Lương doanh số" at k = 2 after `_v2` | 7,500,000 | 7,500,000 |
| NV0001 annual COMP 1 | 180,000,000 | 180,000,000 |

All money totals, per-head values and averages are computed by the oracle into the expected files listed above.
Dataset B's `report_2025.xlsx` has an empty "Begin headcount" for 2025-01 (R26), while `dashboard_expected.xlsx`
for B uses 2024-12 as the begin headcount of 2025-01 (R28).

## Report comparison

A yearly report contains these sheets in this order: README, Overview, Headcount, Movement, Compensation,
Benchmark, Data quality, Data_HC, Data_Pay, Meta. The dashboard export contains the first seven, then
"Time comparison" (as of the latest loaded month, view YTD, compare to same period last year). Values live in
Excel tables (ListObjects) with these exact names and English headers (report language = en for acceptance):

| Table | Headers |
| --- | --- |
| tbl_overview | Metric, Value |
| tbl_headcount_monthly | Period, Headcount, Male, Female, Average age, Average service years |
| tbl_headcount_sector | Sector, Headcount (last period) |
| tbl_headcount_age | Age band, Headcount (last period) |
| tbl_headcount_service | Service band, Headcount (last period) |
| tbl_movement_monthly | Period, Begin headcount, End headcount, Hires, Hires new, Hires replacement, Hires unspecified, Leavers, Voluntary, Fail probation, Other reasons, Turnover, Voluntary turnover |
| tbl_comp_monthly | Period, Employees paid, Base, Allowances, Variable, LTI, Benefits, Excluded, COMP 1 per head .. COMP 5 per head |
| tbl_comp_sector | Sector, Employees, COMP 1 annual average .. COMP 5 annual average |
| tbl_benchmark | Job code, Job title, Employees, COMP 1 P50, Market P50, Compa-ratio |
| tbl_data_quality | Check, Status, Count |
| tbl_ytd_compare (dashboard export only) | Metric, Current, Same period last year, Change, Change % |
| tbl_ytd_trend (dashboard export only) | Year, Months, Window, Headcount (end of period), Hires, Leavers, Annualised turnover, Total COMP 5 cost |
| tbl_data_hc (yearly report only) | Key, Period, Employee ID, Full name, Status, Gender, Birth date, Nationality, Education, Hire date, Recruit reason, Resign date, Resign reason, Contract type, Location, Dept, Sector, Position code, Position group, Position title, Age, Service years, Grade |
| tbl_data_pay (yearly report only) | Key, Period, Employee ID, Sources, then raw pay item names A-Z |
| tbl_meta (yearly report only) | Field, Value |

Overview metric keys: "Headcount (last period)", "Hires", "Leavers", "Annualised turnover", "Annualised voluntary
turnover", "Average COMP 3 per head per month (last period)", "Total COMP 5 cost".
Periods are text `YYYY-MM`; percentages are fractions (0.0123) with a % number format.
Rows are matched by the first column; row order is free. Tolerance: 0.5 for |value| >= 1000, else 0.0001.

## Clean tables (gate G1)

`expected/<ds>/clean/hc.csv`, `pay_items.csv`, `grade.csv` hold the pipeline output in canonical columns, sorted by
key. The app's pipeline output, exported as CSV with the same columns and sort, must be equal (dates ISO `YYYY-MM-DD`).
