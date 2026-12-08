#!/usr/bin/env python3
"""Independent reference implementation of the HR-Base acceptance rules (TEST_RULES.md).

It reads the raw files the same way the app's default pipeline must, applies
rules R1..R24, writes the expected clean tables and the expected report
workbook, and asserts hand-computed numbers for the designed cases.

Usage:
  python testcase/reference_oracle.py --dataset A --data testcase/data/A --config testcase/config --out testcase/expected/A
  python testcase/reference_oracle.py --dataset B --data testcase/data/B --config testcase/config --out testcase/expected/B
Exit code 0 = all designed-case assertions passed and files were written.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import datetime as dt
import re
import statistics
import sys
from collections import defaultdict
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.table import Table, TableStyleInfo

# ------------------------------------------------------------------ source definitions (mirror of the default preset)
SOURCES = [
    # id, file-name regex, header rows, id aliases, columns that are never pay items
    ("HC", r"^NHANSU_", 1, ["Mã NV", "Mã nhân viên"], []),
    ("PAY_OFFICE", r"^LUONG_VP_", 2, ["Mã NV", "Mã nhân viên"], ["STT", "Mã NV", "Mã nhân viên", "Họ và tên", "Họ tên", "Tổng thu nhập"]),
    ("PAY_SALES", r"^LUONG_KD_", 1, ["Mã NV", "Mã nhân viên"], ["STT", "Mã NV", "Mã nhân viên", "Họ và tên", "Họ tên", "Thực lĩnh"]),
    ("INSURANCE", r"^BAOHIEM_", 1, ["Mã NV", "Mã nhân viên"], ["STT", "Mã NV", "Mã nhân viên", "Họ và tên", "Họ tên", "Lương đóng BH"]),
    ("GRADE", r"^BACLUONG_", 1, ["Mã NV", "Mã nhân viên"], []),
    ("OTHER_INCOME", r"^THUNHAPKHAC_", 1, ["Ma NV"], []),
]
PAY_SOURCES = ["PAY_OFFICE", "PAY_SALES", "INSURANCE", "OTHER_INCOME"]
BUCKETS = ["BASE", "ALLOW", "VAR", "LTI", "BEN", "EXCL"]
AGE_BANDS = ["<30", "30-39", "40-49", "50+"]
SERVICE_BANDS = ["<1", "1-<3", "3-<10", "10+"]
DQ_ORDER = [("unmapped_pay_items", "fail"), ("pay_without_hc", "warn"), ("double_payroll", "warn"),
            ("negative_amounts", "info"), ("leaver_missing_reason", "warn"), ("hire_missing_reason", "warn"),
            ("age_out_of_range", "warn"), ("hc_month_gaps", "warn")]


# ------------------------------------------------------------------ parsing helpers
def norm(s) -> str:
    return "" if s is None else str(s).strip()


def parse_amount(v) -> int:
    """R7: numbers as is; text with . , or spaces as thousands separators; (x) or -x is negative."""
    if v is None:
        return 0
    if isinstance(v, (int, float)):
        return int(round(v))
    s = str(v).strip()
    if s == "":
        return 0
    if not re.fullmatch(r"\(?-?[\d.,\s]+\)?", s):
        raise ValueError(f"not an amount: {v!r}")
    neg = s.startswith("(") or s.startswith("-")
    n = int(re.sub(r"[^\d]", "", s) or 0)
    return -n if neg else n


def parse_date(v):
    """R19: Excel date cells and dd/mm/yyyy text."""
    if v is None or v == "":
        return None
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", str(v).strip())
    if not m:
        raise ValueError(f"not a date: {v!r}")
    return dt.date(int(m[3]), int(m[2]), int(m[1]))


def month_end(p: str) -> dt.date:
    y, m = map(int, p.split("-"))
    return dt.date(y, m, calendar.monthrange(y, m)[1])


def add_month(p: str, n: int) -> str:
    y, m = map(int, p.split("-"))
    m += n
    y += (m - 1) // 12
    m = (m - 1) % 12 + 1
    return f"{y:04d}-{m:02d}"


def completed_years(start: dt.date, at: dt.date) -> int:
    years = at.year - start.year
    if (at.month, at.day) < (start.month, start.day):
        years -= 1
    return years


def age_band(a: int) -> str:
    return "<30" if a < 30 else "30-39" if a < 40 else "40-49" if a < 50 else "50+"


def service_band(y: int) -> str:
    return "<1" if y < 1 else "1-<3" if y < 3 else "3-<10" if y < 10 else "10+"


def period_from_name(name: str):
    m = re.search(r"(\d{4})(\d{2})", name)
    if m and 1 <= int(m[2]) <= 12:
        return f"{m[1]}-{m[2]}"
    return None


def period_from_title(rows) -> str | None:
    for row in rows[:5]:
        for v in row:
            m = re.search(r"THÁNG\s+(\d{1,2})/(\d{4})", norm(v).upper())
            if m:
                return f"{m[2]}-{int(m[1]):02d}"
    return None


# ------------------------------------------------------------------ reading
def read_sheet_table(path: Path, header_rows: int, id_aliases: list[str]):
    """R6, R8: locate header by the ID column, merge multi-row headers, skip rows without an ID."""
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as f:
            rows = [list(r) for r in csv.reader(f)]
    else:
        ws = load_workbook(path, data_only=True).worksheets[0]
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
    hdr = next(i for i, r in enumerate(rows[:10]) if any(norm(c) in id_aliases for c in r))
    width = max(len(r) for r in rows[hdr:hdr + header_rows])
    names = []
    for c in range(width):
        name = ""
        for r in rows[hdr:hdr + header_rows]:
            v = norm(r[c]) if c < len(r) else ""
            if v:
                name = v          # last non-empty value wins (lower header row over group row)
        names.append(name)
    id_col = next(i for i, n in enumerate(names) if n in id_aliases)
    data = []
    for r in rows[hdr + header_rows:]:
        if id_col >= len(r) or norm(r[id_col]) == "":
            continue
        data.append({names[c]: (r[c] if c < len(r) else None) for c in range(width) if names[c]})
    return rows, names, names[id_col], data


def load_csv_map(path: Path, key: str) -> dict:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return {r[key]: r for r in csv.DictReader(f)}


def load_raw(data_dir: Path):
    """R12/R13: load files in name order; a later file with the same (source, period) replaces the earlier one."""
    loaded = {}  # (source, period) -> (file name, rows)
    for path in sorted((data_dir / "raw").iterdir()):
        src = next((s for s in SOURCES if re.match(s[1], path.name)), None)
        if src is None:
            raise SystemExit(f"unrecognised file {path.name}")
        sid, _, header_rows, aliases, never = src
        rows, names, id_name, data = read_sheet_table(path, header_rows, aliases)
        period = period_from_name(path.name) or period_from_title(rows)
        if period is None:
            raise SystemExit(f"no period for {path.name}")
        loaded[(sid, period)] = (path.name, names, id_name, data, never)
    return loaded


# ------------------------------------------------------------------ pipeline
def build_clean(loaded, cfg: Path, pay_map_file: str):
    gender = {k: v["value"] for k, v in load_csv_map(cfg / "gender_map.csv", "raw").items()}
    status = {k: v["value"] for k, v in load_csv_map(cfg / "status_map.csv", "raw").items()}
    recruit = {k: v["value"] for k, v in load_csv_map(cfg / "recruit_reason_map.csv", "raw").items()}
    resign = {k: v["value"] for k, v in load_csv_map(cfg / "resign_reason_map.csv", "raw").items()}
    pay_map = load_csv_map(cfg / pay_map_file, "source_item")

    hc, pay, grade = [], [], []
    for (sid, period), (fname, names, id_name, data, never) in sorted(loaded.items()):
        end = month_end(period)
        if sid == "HC":
            for r in data:
                hire = parse_date(r["Ngày vào làm"])
                dob = parse_date(r["Ngày sinh"])
                st = status[norm(r["Trạng thái"])]
                hc.append({
                    "period": period, "employee_id": norm(r[id_name]), "full_name": norm(r["Họ và tên"]),
                    "status": st, "gender": gender.get(norm(r["Giới tính"]), "Unknown"),
                    "birth_date": dob, "nationality": norm(r["Quốc tịch"]), "education": norm(r["Trình độ"]),
                    "hire_date": hire, "recruit_reason": recruit.get(norm(r["Lý do tuyển"]), "Unspecified"),
                    "resign_date": parse_date(r["Ngày nghỉ việc"]),
                    "resign_reason": resign.get(norm(r["Lý do nghỉ"]), "Other") if st == "Inactive" else "",
                    "contract_type": norm(r["Loại hợp đồng"]), "location": norm(r["Nơi làm việc"]),
                    "dept": norm(r["Phòng ban"]), "sector": norm(r["Khối"]), "position_code": norm(r["Mã chức danh"]),
                    "position_group": norm(r["Nhóm chức danh"]), "position_title": norm(r["Chức danh"]),
                    "age": completed_years(dob, end), "service_years": completed_years(hire, end),
                })
        elif sid == "GRADE":
            for r in data:
                g = norm(r["Bậc mới"]) or norm(r["Bậc cũ"]) or "Unknown"
                grade.append({"period": period, "employee_id": norm(r[id_name]), "grade": g,
                              "coefficient": float(r["Hệ số"] or 0)})
        elif sid == "OTHER_INCOME":
            for r in data:
                add_pay(pay, pay_map, period, norm(r["Ma NV"]), sid, norm(r["Khoan muc"]), parse_amount(r["So tien"]))
        else:
            items = [n for n in names if n and n not in never]   # R10: unpivot every other column
            for r in data:
                for it in items:
                    add_pay(pay, pay_map, period, norm(r[id_name]), sid, it, parse_amount(r.get(it)))
    return hc, pay, grade


def add_pay(pay, pay_map, period, eid, source, raw_item, amount):
    if amount == 0:                                   # R10: zero amounts are skipped
        return
    m = pay_map.get(raw_item)
    pay.append({"period": period, "employee_id": eid, "source": source, "raw_item": raw_item,
                "item_code": m["item_code"] if m else "", "bucket": m["bucket"] if m else "", "amount": amount})


# ------------------------------------------------------------------ metrics
def compute(hc, pay, grade, settings, jobs, alt_turnover=False):
    months_guaranteed = float(settings["months_guaranteed"])
    hc_periods = sorted({r["period"] for r in hc})
    pay_periods = sorted({r["period"] for r in pay})
    periods = sorted(set(hc_periods) | set(pay_periods))
    last = hc_periods[-1]
    active = defaultdict(list)
    inactive = defaultdict(list)
    for r in hc:
        (active if r["status"] == "Active" else inactive)[r["period"]].append(r)

    # Headcount (R1, R22)
    hc_monthly = []
    for p in hc_periods:
        a = active[p]
        hc_monthly.append([p, len(a), sum(r["gender"] == "Male" for r in a), sum(r["gender"] == "Female" for r in a),
                           statistics.fmean(r["age"] for r in a), statistics.fmean(r["service_years"] for r in a)])
    by = lambda key, order=None: _count(active[last], key, order)
    hc_sector = by(lambda r: r["sector"])
    hc_age = by(lambda r: age_band(r["age"]), AGE_BANDS)
    hc_service = by(lambda r: service_band(r["service_years"]), SERVICE_BANDS)

    # Movement (R2, R3, R4, R5)
    mv = []
    for p in hc_periods:
        rows = active[p] + inactive[p]
        hires = [r for r in rows if r["hire_date"] and r["hire_date"].strftime("%Y-%m") == p]
        leavers = inactive[p]
        end = len(active[p])
        prev = add_month(p, -1)
        begin = len(active[prev]) if prev in hc_periods else None
        denom = end if alt_turnover else ((begin + end) / 2 if begin is not None else end)
        vol = sum(r["resign_reason"] == "Voluntary" for r in leavers)
        fp = sum(r["resign_reason"] == "Fail probation" for r in leavers)
        mv.append({"period": p, "begin": begin, "end": end, "denom": denom, "hires": len(hires),
                   "new": sum(r["recruit_reason"] == "New" for r in hires),
                   "repl": sum(r["recruit_reason"] == "Replacement" for r in hires),
                   "unspec": sum(r["recruit_reason"] == "Unspecified" for r in hires),
                   "leavers": len(leavers), "vol": vol, "fp": fp, "other": len(leavers) - vol - fp,
                   "turnover": len(leavers) / denom if denom else 0.0, "vol_rate": vol / denom if denom else 0.0})
    n_months = len(mv)
    mean_denom = statistics.fmean(m["denom"] for m in mv)
    sum_leavers = sum(m["leavers"] for m in mv)
    sum_vol = sum(m["vol"] for m in mv)
    annualised = sum_leavers / mean_denom * 12 / n_months if mean_denom else 0.0
    annualised_vol = sum_vol / mean_denom * 12 / n_months if mean_denom else 0.0

    # Compensation (R9, R11)
    per_period = defaultdict(lambda: {b: 0 for b in BUCKETS})
    paid = defaultdict(set)
    for r in pay:
        paid[r["period"]].add(r["employee_id"])
        if r["bucket"]:
            per_period[r["period"]][r["bucket"]] += r["amount"]
    comp_monthly = []
    for p in pay_periods:
        b, n = per_period[p], len(paid[p])
        cum = _cumulative(b)
        comp_monthly.append([p, n, b["BASE"], b["ALLOW"], b["VAR"], b["LTI"], b["BEN"], b["EXCL"]] + [c / n for c in cum])

    # Annualised per employee (R11, R24)
    emp_b = defaultdict(lambda: {b: 0 for b in BUCKETS})
    emp_months = defaultdict(set)
    for r in pay:
        emp_months[r["employee_id"]].add(r["period"])
        if r["bucket"]:
            emp_b[r["employee_id"]][r["bucket"]] += r["amount"]
    hc_by_id = defaultdict(list)
    for r in hc:
        hc_by_id[r["employee_id"]].append(r)
    grade_of = {(g["period"], g["employee_id"]): g["grade"] for g in grade}
    emps = {}
    for eid, months in emp_months.items():
        n = len(months)
        lastp = max(months)
        annual = {b: emp_b[eid][b] / n * 12 for b in BUCKETS}
        annual["BASE"] = emp_b[eid]["BASE"] / n * months_guaranteed
        emps[eid] = {"attr": _attr(hc_by_id.get(eid, []), lastp), "grade": grade_of.get((lastp, eid), "Unknown"),
                     "comps": _cumulative(annual)}
    groups = defaultdict(list)
    for e in emps.values():
        groups[e["attr"]["sector"] if e["attr"] else "No HC record"].append(e)
    comp_sector = [[s, len(es)] + [statistics.fmean(e["comps"][i] for e in es) for i in range(5)] for s, es in sorted(groups.items())]

    # Benchmark (R23)
    matched = defaultdict(list)
    for e in emps.values():
        a = e["attr"]
        j = match_job(jobs, a["dept"] if a else "", a["position_code"] if a else "", e["grade"])
        if j:
            matched[j["job_code"]].append(e)
    bench = []
    for code in sorted(matched):
        j = next(x for x in jobs if x["job_code"] == code)
        es = matched[code]
        p50 = _median([e["comps"][0] for e in es])
        mkt = float(j["market_p50_comp1"]) if norm(j["market_p50_comp1"]) else None
        bench.append([code, j["job_title"], len(es), p50, mkt, p50 / mkt if mkt else None])

    # Data quality (R14..R17, R22)
    sources_of = defaultdict(set)
    neg = set()
    for r in pay:
        sources_of[(r["period"], r["employee_id"])].add(r["source"])
        if r["amount"] < 0:
            neg.add((r["period"], r["employee_id"]))
    hc_keys = {(r["period"], r["employee_id"]) for r in hc}
    gaps = 0
    for a, b in zip(hc_periods, hc_periods[1:]):
        while add_month(a, 1) != b:
            gaps += 1
            a = add_month(a, 1)
    all_hires = [r for r in hc if r["hire_date"] and r["hire_date"].strftime("%Y-%m") == r["period"]]
    dq_counts = {
        "unmapped_pay_items": len({r["raw_item"] for r in pay if not r["bucket"]}),
        "pay_without_hc": len({k for k in sources_of if k not in hc_keys}),
        "double_payroll": sum(1 for s in sources_of.values() if {"PAY_OFFICE", "PAY_SALES"} <= s),
        "negative_amounts": len(neg),
        "leaver_missing_reason": sum(1 for r in hc if r["status"] == "Inactive" and (r["resign_reason"] == "Unspecified" or r["resign_date"] is None)),
        "hire_missing_reason": sum(1 for r in all_hires if r["recruit_reason"] == "Unspecified"),
        "age_out_of_range": sum(1 for r in hc if r["status"] == "Active" and not (16 <= r["age"] <= 70)),
        "hc_month_gaps": gaps,
    }
    dq = [[cid, sev if dq_counts[cid] else "pass", dq_counts[cid]] for cid, sev in DQ_ORDER]

    total_comp5 = sum(_cumulative(per_period[p])[4] for p in pay_periods)
    overview = [
        ["Headcount (last period)", len(active[last])],
        ["Hires", sum(m["hires"] for m in mv)],
        ["Leavers", sum_leavers],
        ["Annualised turnover", annualised],
        ["Annualised voluntary turnover", annualised_vol],
        ["Average COMP 3 per head per month (last period)", comp_monthly[-1][10]],
        ["Total COMP 5 cost", total_comp5],
    ]
    return {"hc_monthly": hc_monthly, "hc_sector": hc_sector, "hc_age": hc_age, "hc_service": hc_service, "mv": mv,
            "comp_monthly": comp_monthly, "comp_sector": comp_sector, "bench": bench, "dq": dq, "dq_counts": dq_counts,
            "overview": overview, "emps": emps, "last": last, "periods": periods}


def window_metrics(R, window):
    """R29: aggregate monthly results (computed over ALL loaded years) for a window of periods.
    Flow metrics sum, stock metrics take the window end, rates are annualised over the window's months."""
    mv = [m for m in R["mv"] if m["period"] in window]
    cm = [c for c in R["comp_monthly"] if c[0] in window]
    if not mv:
        return None
    mean_denom = statistics.fmean(m["denom"] for m in mv)
    n = len(mv)
    leavers = sum(m["leavers"] for m in mv)
    vol = sum(m["vol"] for m in mv)
    comp5 = sum(c[2] + c[3] + c[4] + c[5] + c[6] for c in cm)
    comp3 = sum(c[2] + c[3] + c[4] for c in cm)
    paid = sum(c[1] for c in cm)
    return {
        "Headcount (end of period)": mv[-1]["end"],
        "Hires": sum(m["hires"] for m in mv),
        "Leavers": leavers,
        "Annualised turnover": leavers / mean_denom * 12 / n if mean_denom else 0.0,
        "Annualised voluntary turnover": vol / mean_denom * 12 / n if mean_denom else 0.0,
        "Total COMP 5 cost": comp5,
        "Average COMP 3 per head per month": comp3 / paid if paid else 0.0,
        "_months": n,
    }


RATE_METRICS = {"Annualised turnover", "Annualised voluntary turnover"}


def time_tables(R, as_of: str):
    """R29/R30: YTD at `as_of` vs the same months of the previous year, and the same YTD window for every loaded year."""
    y, m = as_of[:4], int(as_of[5:7])
    win = lambda year: [f"{year}-{i:02d}" for i in range(1, m + 1)]
    cur, prev = window_metrics(R, win(y)), window_metrics(R, win(str(int(y) - 1)))
    compare = []
    for k in [k for k in cur if not k.startswith("_")]:
        c = cur[k]
        p = prev[k] if prev and prev["_months"] == m else None          # partial prior window -> no comparison
        change = (c - p) if p is not None else None
        pct = None if (p in (None, 0) or k in RATE_METRICS) else (c - p) / p
        compare.append([k, c, p, change, pct])
    years = sorted({mm["period"][:4] for mm in R["mv"]})
    trend = []
    for yy in years:
        w = window_metrics(R, win(yy))
        if w:
            trend.append([yy, w["_months"], "complete" if w["_months"] == m else "partial", w["Headcount (end of period)"], w["Hires"],
                          w["Leavers"], w["Annualised turnover"], w["Total COMP 5 cost"]])
    return compare, trend


def _count(rows, key, order=None):
    c = defaultdict(int)
    for r in rows:
        c[key(r)] += 1
    names = order if order else sorted(c)
    return [[n, c.get(n, 0)] for n in names]


def _cumulative(b):
    c1 = b["BASE"]
    c2 = c1 + b["ALLOW"]
    c3 = c2 + b["VAR"]
    c4 = c3 + b["LTI"]
    c5 = c4 + b["BEN"]
    return [c1, c2, c3, c4, c5]


def _median(xs):
    """Linear-interpolation percentile 0.5 (same as numpy default)."""
    s = sorted(xs)
    i = (len(s) - 1) * 0.5
    lo, hi = int(i), min(int(i) + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (i - lo)


def _attr(rows, period):
    """R24: HC row of the same period (Active first), else the latest earlier, else the earliest later."""
    if not rows:
        return None
    same = [r for r in rows if r["period"] == period]
    if same:
        return sorted(same, key=lambda r: r["status"] != "Active")[0]
    earlier = [r for r in rows if r["period"] < period]
    if earlier:
        return max(earlier, key=lambda r: r["period"])
    return min(rows, key=lambda r: r["period"])


def match_job(jobs, dept, pos, grade):
    """R23: '*' is a wildcard; the matching row with most non-wildcard fields wins; ties -> first row in file order."""
    best, score = None, -1
    for j in jobs:
        fields = [(j["dept"], dept), (j["position_code"], pos), (j["grade"], grade)]
        if all(a == "*" or a.strip().lower() == b.strip().lower() for a, b in fields):
            s = sum(a != "*" for a, _ in fields)
            if s > score:
                best, score = j, s
    return best


# ------------------------------------------------------------------ writing
def add_table(ws, name, headers, rows, start_row, pct_cols=(), money_cols=()):
    ws.cell(row=start_row - 1, column=1, value=name.replace("tbl_", "").replace("_", " ").title()).font = Font(bold=True)
    for c, h in enumerate(headers, start=1):
        ws.cell(row=start_row, column=c, value=h).font = Font(bold=True, color="FFFFFF")
        ws.cell(row=start_row, column=c).fill = PatternFill("solid", fgColor="1F4E79")
    for i, r in enumerate(rows, start=1):
        for c, v in enumerate(r, start=1):
            cell = ws.cell(row=start_row + i, column=c, value=v)
            if headers[c - 1] in pct_cols:
                cell.number_format = "0.00%"
            elif headers[c - 1] in money_cols:
                cell.number_format = "#,##0"
    last_col = ws.cell(row=start_row, column=len(headers)).column_letter
    ref = f"A{start_row}:{last_col}{start_row + max(len(rows), 1)}"
    t = Table(displayName=name, ref=ref)
    t.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
    ws.add_table(t)
    return start_row + len(rows) + 3


HC_DATA_COLS = [("Key", None), ("Period", "period"), ("Employee ID", "employee_id"), ("Full name", "full_name"), ("Status", "status"),
                ("Gender", "gender"), ("Birth date", "birth_date"), ("Nationality", "nationality"), ("Education", "education"),
                ("Hire date", "hire_date"), ("Recruit reason", "recruit_reason"), ("Resign date", "resign_date"),
                ("Resign reason", "resign_reason"), ("Contract type", "contract_type"), ("Location", "location"), ("Dept", "dept"),
                ("Sector", "sector"), ("Position code", "position_code"), ("Position group", "position_group"),
                ("Position title", "position_title"), ("Age", "age"), ("Service years", "service_years"), ("Grade", None)]


def write_data_sheets(wb, hc, pay, grade, year: str):
    """R26/R27: data sheets of the yearly report, the contract the dashboard reads."""
    grade_of = {(g["period"], g["employee_id"]): g["grade"] for g in grade}
    rows = []
    for r in sorted(hc, key=lambda r: (r["period"], r["employee_id"], r["status"])):
        row = []
        for h, f in HC_DATA_COLS:
            if h == "Key":
                row.append(f"{r['period']}|{r['employee_id']}|{r['status']}")
            elif h == "Grade":
                row.append(grade_of.get((r["period"], r["employee_id"]), "Unknown"))
            else:
                v = r[f]
                row.append(v.isoformat() if isinstance(v, dt.date) else ("" if v is None else v))
        rows.append(row)
    add_table(wb.create_sheet("Data_HC"), "tbl_data_hc", [h for h, _ in HC_DATA_COLS], rows, 3)

    items = sorted({r["raw_item"] for r in pay})
    acc = defaultdict(lambda: {"sources": set(), "items": defaultdict(int)})
    for r in pay:
        a = acc[(r["period"], r["employee_id"])]
        a["sources"].add(r["source"])
        a["items"][r["raw_item"]] += r["amount"]
    prow = [[f"{p}|{e}", p, e, "+".join(sorted(a["sources"]))] + [a["items"].get(i) for i in items] for (p, e), a in sorted(acc.items())]
    add_table(wb.create_sheet("Data_Pay"), "tbl_data_pay", ["Key", "Period", "Employee ID", "Sources"] + items, prow, 3, money_cols=items)

    months = sorted({r["period"] for r in hc} | {r["period"] for r in pay})
    add_table(wb.create_sheet("Meta"), "tbl_meta", ["Field", "Value"],
              [["Format", "HR-Base yearly report"], ["Schema version", 1], ["Year", int(year)], ["Months", ",".join(months)]], 3)


def write_time_sheet(wb, R, as_of):
    compare, trend = time_tables(R, as_of)
    ws = wb.create_sheet("Time comparison")
    ws.cell(row=1, column=1, value=f"YTD as of {as_of} vs same period last year")
    nxt = add_table(ws, "tbl_ytd_compare", ["Metric", "Current", "Same period last year", "Change", "Change %"], compare, 4,
                    pct_cols=("Change %",))
    add_table(ws, "tbl_ytd_trend", ["Year", "Months", "Window", "Headcount (end of period)", "Hires", "Leavers",
                                    "Annualised turnover", "Total COMP 5 cost"], trend, nxt, pct_cols=("Annualised turnover",),
              money_cols=("Total COMP 5 cost",))


def write_report(path: Path, R, dataset: str, data=None, year=None, as_of=None):
    wb = Workbook()
    ws = wb.active
    ws.title = "README"
    for i, line in enumerate([f"HR-Base expected report, dataset {dataset}", "Confidential",
                              "Generated by testcase/reference_oracle.py. Values are compared by table name and first-column key."], start=1):
        ws.cell(row=i, column=1, value=line)

    ws = wb.create_sheet("Overview")
    add_table(ws, "tbl_overview", ["Metric", "Value"], R["overview"], 3)

    ws = wb.create_sheet("Headcount")
    nxt = add_table(ws, "tbl_headcount_monthly", ["Period", "Headcount", "Male", "Female", "Average age", "Average service years"], R["hc_monthly"], 3)
    nxt = add_table(ws, "tbl_headcount_sector", ["Sector", "Headcount (last period)"], R["hc_sector"], nxt)
    nxt = add_table(ws, "tbl_headcount_age", ["Age band", "Headcount (last period)"], R["hc_age"], nxt)
    add_table(ws, "tbl_headcount_service", ["Service band", "Headcount (last period)"], R["hc_service"], nxt)

    ws = wb.create_sheet("Movement")
    rows = [[m["period"], m["begin"], m["end"], m["hires"], m["new"], m["repl"], m["unspec"], m["leavers"], m["vol"], m["fp"],
             m["other"], m["turnover"], m["vol_rate"]] for m in R["mv"]]
    add_table(ws, "tbl_movement_monthly", ["Period", "Begin headcount", "End headcount", "Hires", "Hires new", "Hires replacement",
                                           "Hires unspecified", "Leavers", "Voluntary", "Fail probation", "Other reasons", "Turnover",
                                           "Voluntary turnover"], rows, 3, pct_cols=("Turnover", "Voluntary turnover"))

    ws = wb.create_sheet("Compensation")
    comp_cols = ["Period", "Employees paid", "Base", "Allowances", "Variable", "LTI", "Benefits", "Excluded"] + [f"COMP {i} per head" for i in range(1, 6)]
    nxt = add_table(ws, "tbl_comp_monthly", comp_cols, R["comp_monthly"], 3, money_cols=comp_cols[2:])
    sec_cols = ["Sector", "Employees"] + [f"COMP {i} annual average" for i in range(1, 6)]
    add_table(ws, "tbl_comp_sector", sec_cols, R["comp_sector"], nxt, money_cols=sec_cols[2:])

    ws = wb.create_sheet("Benchmark")
    add_table(ws, "tbl_benchmark", ["Job code", "Job title", "Employees", "COMP 1 P50", "Market P50", "Compa-ratio"], R["bench"], 3,
              money_cols=("COMP 1 P50", "Market P50"))

    ws = wb.create_sheet("Data quality")
    add_table(ws, "tbl_data_quality", ["Check", "Status", "Count"], R["dq"], 3)
    if as_of is not None:
        write_time_sheet(wb, R, as_of)
    if data is not None:
        write_data_sheets(wb, *data, year)
    wb.save(path)


def write_clean(out: Path, hc, pay, grade):
    out.mkdir(parents=True, exist_ok=True)
    def dump(name, rows, cols, key):
        with (out / name).open("w", encoding="utf-8", newline="") as f:
            w = csv.writer(f)
            w.writerow(cols)
            for r in sorted(rows, key=key):
                w.writerow(["" if r[c] is None else (r[c].isoformat() if isinstance(r[c], dt.date) else r[c]) for c in cols])
    dump("hc.csv", hc, list(hc[0].keys()), lambda r: (r["period"], r["employee_id"], r["status"]))
    dump("pay_items.csv", pay, ["period", "employee_id", "source", "raw_item", "item_code", "bucket", "amount"],
         lambda r: (r["period"], r["employee_id"], r["source"], r["raw_item"]))
    dump("grade.csv", grade, ["period", "employee_id", "grade", "coefficient"], lambda r: (r["period"], r["employee_id"]))


# ------------------------------------------------------------------ designed-case assertions
def check(cond, msg, failures):
    if not cond:
        failures.append(msg)


def assert_designed(R, hc, pay, n_fillers):
    f = []
    mv = R["mv"]
    by_idx = lambda key: [m[key] for m in mv]
    check(by_idx("leavers") == [0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0], f"leavers by month {by_idx('leavers')}", f)
    check(by_idx("fp")[1] == 1 and by_idx("vol")[3] == 1 and by_idx("vol")[8] == 1 and by_idx("other")[9] == 1, "leaver reasons", f)
    check(by_idx("hires") == [0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 0], f"hires by month {by_idx('hires')}", f)
    check(by_idx("new")[2] == 1 and by_idx("repl")[4] == 1 and by_idx("unspec")[7] == 1 and by_idx("new")[8] == 1, "hire reasons", f)
    check(mv[0]["begin"] is None, "first month has no begin headcount", f)
    check(mv[0]["end"] == n_fillers + 16, f"first headcount {mv[0]['end']} != {n_fillers + 16}", f)
    check(mv[-1]["end"] == n_fillers + 16, f"last headcount {mv[-1]['end']} != {n_fillers + 16}", f)
    dq = R["dq_counts"]
    expected_dq = {"unmapped_pay_items": 1, "pay_without_hc": 1, "double_payroll": 1, "negative_amounts": 1,
                   "leaver_missing_reason": 1, "hire_missing_reason": 1, "age_out_of_range": 7, "hc_month_gaps": 0}
    check(dq == expected_dq, f"data quality {dq}", f)
    si = [r["amount"] for r in pay if r["employee_id"] == "NV0017" and r["raw_item"] == "BHXH (DN)"]
    check(len(si) == 12 and all(a == 6_300_000 for a in si), f"insurance cap NV0017 {si}", f)
    p2 = R["periods"][2]
    sales = [r["amount"] for r in pay if r["employee_id"] == "NV0020" and r["period"] == p2 and r["raw_item"] == "Lương doanh số"]
    expected_sales = 15_000_000 * 40 // 100 + 2 * 250_000 + 1_000_000
    check(sales == [expected_sales], f"revised file NV0020 {sales} != [{expected_sales}]", f)
    check(abs(R["emps"]["NV0001"]["comps"][0] - 180_000_000) < 0.5, f"NV0001 COMP1 {R['emps']['NV0001']['comps'][0]}", f)
    neg = [r["amount"] for r in pay if r["employee_id"] == "NV0011" and r["raw_item"] == "Truy lĩnh"]
    check(neg == [-500_000], f"negative back pay {neg}", f)
    last = R["last"]
    ages = {r["employee_id"]: r["age"] for r in hc if r["period"] == last}
    check(ages.get("NV0012") == 30 and ages.get("NV0015") == 70 and ages.get("NV0016") == 71, f"boundary ages {ages.get('NV0012')}, {ages.get('NV0015')}, {ages.get('NV0016')}", f)
    svc = {r["employee_id"]: r["service_years"] for r in hc if r["period"] == last}
    check(svc.get("NV0013") == 1 and svc.get("NV0014") == 3, f"boundary service {svc.get('NV0013')}, {svc.get('NV0014')}", f)
    bench = {b[0]: b for b in R["bench"]}
    it_ids = {e for e, v in R["emps"].items() if v["attr"] and v["attr"]["dept"] == "IT" and v["attr"]["position_code"] == "P21"}
    check("JOB.IT.01" in bench and bench["JOB.IT.01"][2] == len(it_ids), "IT specialists match the specific job row", f)
    check("JOB.MGR.06" in bench, "G6 department heads match the grade-specific row", f)
    check(R["emps"]["NV0900"]["attr"] is None, "NV0900 has no HC record", f)
    return f


def assert_time(R, as_of):
    """Dataset C (2023-01..2025-09): checks of the time-comparison rules R29/R30 that do not depend on the oracle's own sums."""
    f = []
    compare, trend = time_tables(R, as_of)
    check(as_of == "2025-09", f"as-of {as_of}", f)
    check([t[0] for t in trend] == ["2023", "2024", "2025"], f"trend years {[t[0] for t in trend]}", f)
    check(all(t[1] == 9 and t[2] == "complete" for t in trend), f"every year compared on Jan-Sep {[t[1:3] for t in trend]}", f)
    hc_end = {t[0]: t[3] for t in trend}
    sep = {m["period"]: m["end"] for m in R["mv"]}
    check(all(hc_end[y] == sep[f"{y}-09"] for y in hc_end), "headcount is taken at the end of the window (September)", f)
    hires = {m["period"][:4]: 0 for m in R["mv"]}
    for m in R["mv"]:
        if int(m["period"][5:7]) <= 9:
            hires[m["period"][:4]] += m["hires"]
    check(all(t[4] == hires[t[0]] for t in trend), "hires are summed over Jan-Sep only", f)
    jan25 = next(m for m in R["mv"] if m["period"] == "2025-01")
    check(jan25["begin"] == sep.get("2024-12", next(m for m in R["mv"] if m["period"] == "2024-12")["end"]), "dashboard January uses December of the year before", f)
    row = {r[0]: r for r in compare}
    check(row["Annualised turnover"][4] is None, "no % change for rates (shown as a point difference)", f)
    check(row["Hires"][2] == hires["2024"], "same period last year = Jan-Sep 2024", f)
    return f


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", choices=["A", "B", "C"], required=True)
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--config", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    fillers = {"A": 45, "B": 60, "C": 50}[a.dataset]
    pay_map = "pay_item_map.csv" if a.dataset == "A" else "pay_item_map_B.csv"   # C has the housing column too
    settings = {k: v["value"] for k, v in load_csv_map(a.config / "settings.csv", "setting").items()}
    with (a.config / "job_map.csv").open(encoding="utf-8-sig", newline="") as fh:
        jobs = list(csv.DictReader(fh))

    loaded = load_raw(a.data)
    hc, pay, grade = build_clean(loaded, a.config, pay_map)
    R = compute(hc, pay, grade, settings, jobs)
    as_of = R["mv"][-1]["period"]                         # dashboard default: the latest loaded month
    failures = assert_designed(R, hc, pay, fillers) if a.dataset in ("A", "B") else assert_time(R, as_of)

    a.out.mkdir(parents=True, exist_ok=True)
    write_clean(a.out / "clean", hc, pay, grade)
    # Tool output: one yearly report per calendar year, computed within that year only (R26)
    years = sorted({r["period"][:4] for r in hc} | {r["period"][:4] for r in pay})
    for y in years:
        sub = ([r for r in hc if r["period"].startswith(y)], [r for r in pay if r["period"].startswith(y)],
               [r for r in grade if r["period"].startswith(y)])
        Ry = compute(*sub, settings, jobs)
        write_report(a.out / f"report_{y}.xlsx", Ry, f"{a.dataset} {y}", data=sub, year=y)
        if len(years) > 1 and y == years[-1]:
            first = Ry["mv"][0]
            if first["begin"] is not None:
                failures.append(f"yearly report {y}: January must have no begin headcount inside a single-year report")
    # Dashboard export over all loaded yearly reports (R28)
    write_report(a.out / "dashboard_expected.xlsx", R, a.dataset, as_of=as_of)
    if a.dataset == "A":
        write_report(a.out / "dashboard_expected_alt_turnover.xlsx", compute(hc, pay, grade, settings, jobs, alt_turnover=True),
                     "A (alt turnover)", as_of=as_of)

    print(f"dataset {a.dataset}: {len(hc)} HC rows, {len(pay)} pay rows, {len(grade)} grade rows")
    for row in R["overview"]:
        print(f"  {row[0]}: {row[1]}")
    if failures:
        print("DESIGNED-CASE ASSERTIONS FAILED:")
        for m in failures:
            print("  -", m)
        sys.exit(1)
    print("ORACLE OK")


if __name__ == "__main__":
    main()
