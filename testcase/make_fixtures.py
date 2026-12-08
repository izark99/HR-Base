#!/usr/bin/env python3
"""Generate SYNTHETIC raw HR files for HR-Base acceptance tests.

No real people, no real company. Names are random combinations of common
Vietnamese name parts. Every designed employee (NV0001..NV0021, NV0900)
covers one rule or edge case listed in TEST_RULES.md.

Usage:
  python testcase/make_fixtures.py --dataset A --out testcase/data/A
  python testcase/make_fixtures.py --dataset B --out testcase/data/B
  python testcase/make_fixtures.py --dataset PERF --out testcase/data/perf   # 5,000 people x 60 months, not committed
"""
from __future__ import annotations

import argparse
import calendar
import csv
import datetime as dt
import random
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font

DATASETS = {
    # start period, number of months, filler employees, random seed, extra housing column
    "A": {"start": "2025-01", "months": 12, "fillers": 45, "seed": 101, "housing": False},
    "B": {"start": "2024-07", "months": 12, "fillers": 60, "seed": 202, "housing": True},
    "C": {"start": "2023-01", "months": 33, "fillers": 50, "seed": 404, "housing": True},   # current year open at Sep (YTD vs same period)
    "PERF": {"start": "2021-01", "months": 60, "fillers": 5000, "seed": 303, "housing": True},
}

DEPTS = [("KD-HN", "Kinh doanh"), ("KD-HCM", "Kinh doanh"), ("SX", "Sản xuất"),
         ("NS", "Văn phòng"), ("KT", "Văn phòng"), ("IT", "Văn phòng")]
DEPT_WEIGHTS = [22, 18, 25, 10, 12, 13]
POSITIONS = {
    "Kinh doanh": [("P01", "Nhân viên", "Nhân viên kinh doanh"), ("P02", "Quản lý cấp trung", "Trưởng nhóm kinh doanh")],
    "Sản xuất": [("P11", "Nhân viên", "Công nhân sản xuất"), ("P12", "Quản lý cấp trung", "Tổ trưởng sản xuất")],
    "Văn phòng": [("P21", "Nhân viên", "Chuyên viên"), ("P22", "Quản lý", "Trưởng phòng")],
}
POS_BY_CODE = {p[0]: p for ps in POSITIONS.values() for p in ps}
GRADE_BASE = {"G1": 8_000_000, "G2": 11_000_000, "G3": 15_000_000, "G4": 22_000_000, "G5": 32_000_000, "G6": 45_000_000}
GRADES_BY_GROUP = {"Nhân viên": ["G1", "G2", "G3"], "Quản lý cấp trung": ["G3", "G4"], "Quản lý": ["G5", "G6"]}
INSURANCE_CAP = 36_000_000

FAMILY = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng", "Bùi", "Đỗ"]
MIDDLE = {"Nam": ["Văn", "Hữu", "Đức", "Minh", "Quang"], "Nữ": ["Thị", "Ngọc", "Thu", "Minh", "Thanh"]}
GIVEN = {"Nam": ["An", "Bình", "Cường", "Dũng", "Hải", "Hùng", "Khoa", "Long", "Nam", "Phúc", "Quân", "Sơn", "Tài", "Tuấn", "Vinh"],
         "Nữ": ["Anh", "Chi", "Dung", "Giang", "Hà", "Hạnh", "Hoa", "Lan", "Linh", "Mai", "My", "Nga", "Thảo", "Trang", "Vy"]}

HC_HEADERS = ["STT", "Mã NV", "Họ và tên", "Giới tính", "Ngày sinh", "Quốc tịch", "Trình độ", "Ngày vào làm",
              "Lý do tuyển", "Trạng thái", "Ngày nghỉ việc", "Lý do nghỉ", "Loại hợp đồng", "Nơi làm việc",
              "Phòng ban", "Khối", "Mã chức danh", "Nhóm chức danh", "Chức danh"]


# ---------------------------------------------------------------- dates
def period_list(start: str, n: int) -> list[str]:
    y, m = map(int, start.split("-"))
    out = []
    for _ in range(n):
        out.append(f"{y:04d}-{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def month_start(p: str) -> dt.date:
    y, m = map(int, p.split("-"))
    return dt.date(y, m, 1)


def month_end(p: str) -> dt.date:
    y, m = map(int, p.split("-"))
    return dt.date(y, m, calendar.monthrange(y, m)[1])


def day_in(p: str, day: int) -> dt.date:
    y, m = map(int, p.split("-"))
    return dt.date(y, m, min(day, calendar.monthrange(y, m)[1]))


def minus_years(d: dt.date, n: int) -> dt.date:
    try:
        return d.replace(year=d.year - n)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year - n, day=28)


def ddmmyyyy(d: dt.date) -> str:
    return d.strftime("%d/%m/%Y")


def yyyymm(p: str) -> str:
    return p.replace("-", "")


# ---------------------------------------------------------------- people
def make_name(rng: random.Random, gender: str) -> str:
    return f"{rng.choice(FAMILY)} {rng.choice(MIDDLE[gender])} {rng.choice(GIVEN[gender])}"


def employee(rng, eid, dept, pos_code, grade, gender, dob, hire, **kw):
    sector = dict(DEPTS)[dept]
    code, group, title = POS_BY_CODE[pos_code]
    e = {
        "id": eid, "name": make_name(rng, gender), "gender": gender, "dob": dob, "nationality": "Việt Nam",
        "education": kw.pop("education", "Đại học"), "hire": hire, "recruit_reason": kw.pop("recruit_reason", "Tuyển mới"),
        "leave": kw.pop("leave", None), "resign_reason": kw.pop("resign_reason", ""),
        "contract": kw.pop("contract", "Không thời hạn"), "location": kw.pop("location", "Hà Nội"),
        "dept": dept, "sector": sector, "pos": (code, group, title), "grade": grade,
        "base": kw.pop("base", GRADE_BASE[grade]), "in_hc": kw.pop("in_hc", True),
    }
    assert not kw, kw
    return e


def designed(rng: random.Random, P: list[str]) -> list[dict]:
    """Designed employees. Event months are indexes into P so every dataset shifts them the same way."""
    last_end = month_end(P[-1])
    before_start = month_start(P[0]) - dt.timedelta(days=45)
    E = employee
    return [
        E(rng, "NV0001", "KT", "P21", "G3", "Nam", dt.date(1988, 4, 12), dt.date(2015, 3, 2)),
        E(rng, "NV0002", "KD-HN", "P01", "G2", "Nữ", dt.date(1999, 9, 3), day_in(P[2], 10), contract="Thử việc"),
        E(rng, "NV0003", "KD-HCM", "P01", "G2", "Nam", dt.date(1993, 1, 25), dt.date(2019, 5, 6),
          leave=day_in(P[3], 15), resign_reason="Tự nguyện", location="TP. Hồ Chí Minh"),
        E(rng, "NV0004", "KD-HCM", "P01", "G1", "Nữ", dt.date(2000, 11, 30), day_in(P[4], 5),
          recruit_reason="Thay thế", contract="Thử việc", location="TP. Hồ Chí Minh"),
        E(rng, "NV0005", "SX", "P11", "G1", "Nam", dt.date(2001, 6, 18), before_start, contract="Thử việc",
          leave=day_in(P[1], 20), resign_reason="Không đạt thử việc", location="Cần Thơ"),
        E(rng, "NV0006", "NS", "P21", "G2", "Nữ", dt.date(1997, 2, 14), day_in(P[7], 4), recruit_reason="", contract="Thử việc"),
        E(rng, "NV0007", "KD-HN", "P01", "G1", "Nam", dt.date(2002, 7, 7), day_in(P[8], 2),
          leave=day_in(P[8], 25), resign_reason="Tự nguyện", contract="Thử việc"),
        E(rng, "NV0008", "SX", "P11", "G2", "Nữ", dt.date(1985, 10, 9), dt.date(2018, 1, 8),
          leave=month_end(P[9]), resign_reason="", location="Cần Thơ"),
        E(rng, "NV0900", "KD-HN", "P01", "G1", "Nam", dt.date(1998, 3, 3), month_start(P[1]), in_hc=False),
        E(rng, "NV0010", "IT", "P21", "G4", "Nam", dt.date(1990, 12, 1), dt.date(2020, 2, 3)),
        E(rng, "NV0011", "SX", "P12", "G3", "Nam", dt.date(1982, 5, 22), dt.date(2016, 9, 12), location="Cần Thơ"),
        E(rng, "NV0012", "KT", "P21", "G2", "Nữ", minus_years(last_end, 30), dt.date(2021, 4, 5)),
        E(rng, "NV0013", "KD-HN", "P01", "G2", "Nam", dt.date(1995, 3, 14), minus_years(last_end, 1)),
        E(rng, "NV0014", "SX", "P11", "G2", "Nữ", dt.date(1990, 8, 20), minus_years(last_end, 3), location="Cần Thơ"),
        E(rng, "NV0015", "NS", "P22", "G5", "Nam", minus_years(last_end, 70), dt.date(2005, 8, 1), education="Thạc sĩ"),
        E(rng, "NV0016", "KT", "P22", "G5", "Nữ", minus_years(day_in(P[5], 15), 71), dt.date(2003, 1, 6)),
        E(rng, "NV0017", "IT", "P22", "G6", "Nam", dt.date(1978, 6, 1), dt.date(2012, 6, 1), base=60_000_000, education="Thạc sĩ"),
        E(rng, "NV0018", "KD-HCM", "P02", "G4", "Nữ", dt.date(1987, 4, 4), dt.date(2017, 10, 16), location="TP. Hồ Chí Minh"),
        E(rng, "NV0019", "IT", "P21", "G3", "Nữ", dt.date(1994, 9, 9), dt.date(2022, 3, 1)),
        E(rng, "NV0020", "KD-HN", "P01", "G3", "Nam", dt.date(1989, 2, 2), dt.date(2018, 7, 9)),
        E(rng, "NV0021", "KT", "P22", "G6", "Nữ", dt.date(1975, 11, 11), dt.date(2011, 11, 11), education="Thạc sĩ"),
    ]


def fillers(rng: random.Random, P: list[str], n: int) -> list[dict]:
    out = []
    latest_hire = month_start(P[0]) - dt.timedelta(days=200)
    span = (latest_hire - dt.date(2010, 1, 1)).days
    for i in range(n):
        dept = rng.choices([d for d, _ in DEPTS], DEPT_WEIGHTS)[0]
        sector = dict(DEPTS)[dept]
        pos = rng.choices(POSITIONS[sector], [85, 15])[0]
        grade = rng.choice(GRADES_BY_GROUP[pos[1]])
        gender = rng.choice(["Nam", "Nữ"])
        dob = dt.date(rng.randint(1966, 2003), rng.randint(1, 12), rng.randint(1, 28))
        hire = dt.date(2010, 1, 1) + dt.timedelta(days=rng.randint(0, span))
        e = employee(rng, f"NV{1001 + i:04d}", dept, pos[0], grade, gender, dob, hire,
                     education=rng.choices(["THPT", "Cao đẳng", "Đại học", "Thạc sĩ"], [20, 25, 48, 7])[0],
                     recruit_reason=rng.choice(["Tuyển mới", "Thay thế"]),
                     contract=rng.choices(["Không thời hạn", "Có thời hạn"], [60, 40])[0],
                     location=rng.choices(["Hà Nội", "TP. Hồ Chí Minh", "Cần Thơ", "Đà Nẵng"], [40, 30, 20, 10])[0])
        if i == 7:
            e["nationality"] = "Nhật Bản"
        out.append(e)
    return out


# ---------------------------------------------------------------- pay
def is_active(e, p) -> bool:
    return e["hire"] <= month_end(p) and (e["leave"] is None or e["leave"] >= month_start(p))


def office_pay(e, k, p, housing: bool) -> dict:
    group, sector, base = e["pos"][1], e["sector"], e["base"]
    pay = {
        "Lương chức danh": base,
        "Phụ cấp trách nhiệm": 3_000_000 if group == "Quản lý" else 1_500_000 if group == "Quản lý cấp trung" else 0,
        "Phụ cấp ăn trưa": 730_000,
        "Phụ cấp điện thoại": 200_000 if group == "Nhân viên" else 500_000,
    }
    if housing:
        pay["Phụ cấp nhà ở"] = 2_000_000 if group == "Quản lý" else 0
    pay["Thưởng KPI"] = (base * (5 + k % 3) // 100) // 1000 * 1000 if sector == "Văn phòng" else 0
    pay["Lương làm thêm giờ"] = 1_200_000 if sector == "Sản xuất" else 0
    pay["Truy lĩnh"] = -500_000 if (e["id"] == "NV0011" and k == 4) else 0
    return pay


def sales_pay(e, k, p) -> dict:
    base, group = e["base"], e["pos"][1]
    month = int(p[5:7])
    return {
        "Lương chức danh": base,
        "Lương doanh số": base * 40 // 100 + (k % 4) * 250_000,
        "Thưởng doanh số quý": base // 2 if month % 3 == 0 else 0,
        "Phụ cấp xăng xe": 800_000,
        "Phụ cấp ăn trưa": 730_000,
        "Hỗ trợ khác": 300_000 if group == "Quản lý cấp trung" else 0,
    }


def vn_number(n: int) -> str:
    """12500000 -> '12.500.000'; negative -> '(500.000)'."""
    s = f"{abs(n):,}".replace(",", ".")
    return f"({s})" if n < 0 else s


# ---------------------------------------------------------------- writers
def title_rows(ws, lines: list[str]):
    for i, line in enumerate(lines, start=1):
        ws.cell(row=i, column=1, value=line)
        if i == 1:
            ws.cell(row=i, column=1).font = Font(bold=True, size=13)


def write_hc(path: Path, p: str, people: list[dict]):
    wb = Workbook()
    ws = wb.active
    ws.title = "DanhSach"
    m, y = p[5:7], p[:4]
    export_day = month_end(p) + dt.timedelta(days=5)
    title_rows(ws, [f"DANH SÁCH NHÂN SỰ THÁNG {m}/{y}", f"Ngày xuất: {ddmmyyyy(export_day)}"])
    hr = 4
    for c, h in enumerate(HC_HEADERS, start=1):
        ws.cell(row=hr, column=c, value=h).font = Font(bold=True)
    r = hr + 1
    n = 0
    for e in people:
        if not e["in_hc"] or not is_active(e, p):
            continue
        n += 1
        leaving = e["leave"] is not None and month_start(p) <= e["leave"] <= month_end(p)
        num = int(e["id"][2:])
        hire_val = ddmmyyyy(e["hire"]) if num % 2 == 1 else e["hire"]          # mixed date formats (R19)
        dob_val = ddmmyyyy(e["dob"]) if e["id"] == "NV0012" else e["dob"]
        row = [n, e["id"], e["name"], e["gender"], dob_val, e["nationality"], e["education"], hire_val,
               e["recruit_reason"], "Đã nghỉ" if leaving else "Đang làm", e["leave"] if leaving else None,
               e["resign_reason"] if leaving else None, e["contract"], e["location"], e["dept"], e["sector"],
               e["pos"][0], e["pos"][1], e["pos"][2]]
        for c, v in enumerate(row, start=1):
            cell = ws.cell(row=r, column=c, value=v)
            if isinstance(v, dt.date):
                cell.number_format = "dd/mm/yyyy"
        r += 1
    ws.cell(row=r + 1, column=3, value=f"Tổng số nhân sự: {n}")           # footer row without ID (R8)
    wb.save(path)


def write_office(path: Path, p: str, k: int, people: list[dict], housing: bool):
    wb = Workbook()
    ws = wb.active
    ws.title = "Bang luong"
    title_rows(ws, [f"BẢNG LƯƠNG KHỐI VĂN PHÒNG - SẢN XUẤT THÁNG {p[5:7]}/{p[:4]}", "Đơn vị tính: VND"])
    fixed = ["Lương chức danh", "Phụ cấp trách nhiệm", "Phụ cấp ăn trưa", "Phụ cấp điện thoại"] + (["Phụ cấp nhà ở"] if housing else [])
    var = ["Thưởng KPI", "Lương làm thêm giờ"]
    cols = ["STT", "Mã NV", "Họ và tên"] + fixed + var + ["Truy lĩnh", "Tổng thu nhập"]
    # two-row header with merged cells (R6)
    for c, h in enumerate(cols, start=1):
        if h in fixed or h in var:
            ws.cell(row=5, column=c, value=h)
        else:
            ws.cell(row=4, column=c, value=h)
            ws.merge_cells(start_row=4, start_column=c, end_row=5, end_column=c)
    f0 = cols.index(fixed[0]) + 1
    ws.cell(row=4, column=f0, value="THU NHẬP CỐ ĐỊNH")
    ws.merge_cells(start_row=4, start_column=f0, end_row=4, end_column=f0 + len(fixed) - 1)
    v0 = cols.index(var[0]) + 1
    ws.cell(row=4, column=v0, value="THU NHẬP BIẾN ĐỔI")
    ws.merge_cells(start_row=4, start_column=v0, end_row=4, end_column=v0 + len(var) - 1)
    for rr in (4, 5):
        for c in range(1, len(cols) + 1):
            ws.cell(row=rr, column=c).font = Font(bold=True)
            ws.cell(row=rr, column=c).alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    r, n = 6, 0
    totals = [0] * len(cols)
    for e in people:
        office_member = e["sector"] != "Kinh doanh" or (e["id"] == "NV0010")
        if not is_active(e, p) or e["sector"] == "Kinh doanh" or not office_member:
            continue
        n += 1
        pay = office_pay(e, k, p, housing)
        total = sum(pay.values())
        row = [n, e["id"], e["name"]] + [pay[h] for h in fixed + var] + [pay["Truy lĩnh"], total]
        for c, v in enumerate(row, start=1):
            h = cols[c - 1]
            if e["id"] == "NV0001" and h == "Lương chức danh":
                v = vn_number(v)                     # amount stored as text "15.000.000" (R7)
            if e["id"] == "NV0011" and h == "Truy lĩnh" and pay["Truy lĩnh"] < 0:
                v = vn_number(pay["Truy lĩnh"])      # "(500.000)" = negative (R7)
            ws.cell(row=r, column=c, value=v)
            if c > 3:
                totals[c - 1] += row[c - 1]
        r += 1
    ws.cell(row=r, column=3, value="TỔNG CỘNG")      # total row, no ID (R8)
    for c in range(4, len(cols) + 1):
        ws.cell(row=r, column=c, value=totals[c - 1])
    wb.save(path)


def write_sales(path: Path, p: str, k: int, people: list[dict], bump: int = 0):
    wb = Workbook()
    ws = wb.active
    ws.title = "Luong KD"
    title_rows(ws, [f"BẢNG LƯƠNG KHỐI KINH DOANH THÁNG {p[5:7]}/{p[:4]}", "Đơn vị tính: VND",
                    "Ghi chú: Thưởng doanh số quý chi vào tháng cuối quý"])
    items = ["Lương chức danh", "Lương doanh số", "Thưởng doanh số quý", "Phụ cấp xăng xe", "Phụ cấp ăn trưa", "Hỗ trợ khác"]
    cols = ["STT", "Mã nhân viên", "Họ tên"] + items + ["Thực lĩnh"]
    for c, h in enumerate(cols, start=1):
        ws.cell(row=5, column=c, value=h).font = Font(bold=True)
    r, n = 6, 0
    totals = [0] * len(cols)
    for e in people:
        double = e["id"] == "NV0010" and k == 5                      # transfer month: in both payrolls (R15)
        payroll_only = e["id"] == "NV0900" and k == 1                 # paid but not in HC (R14)
        if not ((e["sector"] == "Kinh doanh" and e["in_hc"] and is_active(e, p)) or double or payroll_only):
            continue
        n += 1
        pay = sales_pay(e, k, p)
        if e["id"] == "NV0020":
            pay["Lương doanh số"] += bump                             # corrected file v2 (R12)
        row = [n, e["id"], e["name"]] + [pay[h] for h in items] + [sum(pay.values())]
        for c, v in enumerate(row, start=1):
            if e["id"] == "NV0020" and cols[c - 1] == "Lương doanh số":
                v = f"{v:,}"                                          # "6,000,000" with commas (R7)
            ws.cell(row=r, column=c, value=v)
            if c > 3:
                totals[c - 1] += row[c - 1]
        r += 1
    ws.cell(row=r, column=3, value="TỔNG")
    for c in range(4, len(cols) + 1):
        ws.cell(row=r, column=c, value=totals[c - 1])
    wb.save(path)


def write_insurance(path: Path, p: str, people: list[dict]):
    wb = Workbook()
    ws = wb.active
    ws.title = "BaoHiem"
    cols = ["Mã NV", "Họ và tên", "Lương đóng BH", "BHXH (DN)", "BHYT (DN)", "BHTN (DN)", "KPCĐ (DN)"]
    for c, h in enumerate(cols, start=1):
        ws.cell(row=1, column=c, value=h).font = Font(bold=True)
    r = 2
    for e in people:
        if not e["in_hc"] or not is_active(e, p):
            continue
        ins = min(e["base"], INSURANCE_CAP)                           # cap (R20)
        row = [e["id"], e["name"], ins, ins * 175 // 1000, ins * 3 // 100, ins // 100, ins * 2 // 100]
        for c, v in enumerate(row, start=1):
            ws.cell(row=r, column=c, value=v)
        r += 1
    wb.save(path)


def write_other_income(path: Path, p: str, k: int, people: list[dict]):
    month = int(p[5:7])
    rows = []
    for e in people:
        if not e["in_hc"] or not is_active(e, p):
            continue
        if month == 1:
            rows.append([e["id"], "Quà Tết", 2_000_000, "Quà Tết Nguyên đán"])
        if e["dob"].month == month:
            rows.append([e["id"], "Sinh nhật", 500_000, "Quà sinh nhật"])
        if month == 7 and e["sector"] == "Văn phòng":
            rows.append([e["id"], "Du lịch", 3_000_000, "Du lịch hè"])
        if month == 12:
            rows.append([e["id"], "Thưởng cuối năm", e["base"], "Thưởng tháng 13"])
            if e["pos"][1] == "Quản lý":
                rows.append([e["id"], "Cổ phiếu thưởng", 24_000_000, "Chương trình cổ phiếu dài hạn"])
        if e["id"] == "NV0001" and k == 6:
            rows.append([e["id"], "Khoản chưa phân loại", 300_000, "Chưa có trong bảng mapping"])   # unmapped (R9)
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Ma NV", "Khoan muc", "So tien", "Ghi chu"])
        w.writerows(rows)


def write_grade(path: Path, p: str, people: list[dict]):
    wb = Workbook()
    ws = wb.active
    ws.title = "BacLuong"
    cols = ["Mã NV", "Họ và tên", "Bậc cũ", "Bậc mới", "Hệ số"]
    for c, h in enumerate(cols, start=1):
        ws.cell(row=1, column=c, value=h).font = Font(bold=True)
    r = 2
    for e in people:
        if not e["in_hc"] or not is_active(e, p):
            continue
        g = e["grade"]
        num = int(e["id"][2:])
        old, new = (g, None) if num % 2 == 1 else (f"G{max(1, int(g[1]) - 1)}", g)   # blank new grade -> old grade (R21)
        row = [e["id"], e["name"], old, new, round(1 + int(g[1]) / 10, 2)]
        for c, v in enumerate(row, start=1):
            ws.cell(row=r, column=c, value=v)
        r += 1
    wb.save(path)


# ---------------------------------------------------------------- main
def build(dataset: str, out: Path):
    cfg = DATASETS[dataset]
    rng = random.Random(cfg["seed"])
    P = period_list(cfg["start"], cfg["months"])
    people = designed(rng, P) + fillers(rng, P, cfg["fillers"])
    raw = out / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    for k, p in enumerate(P):
        ym = yyyymm(p)
        write_hc(raw / f"NHANSU_{ym}.xlsx", p, people)
        office_name = f"LUONG_VP_thang{int(p[5:7])}.xlsx" if k == 6 else f"LUONG_VP_{ym}.xlsx"   # period from title (R18)
        write_office(raw / office_name, p, k, people, cfg["housing"])
        write_sales(raw / f"LUONG_KD_{ym}.xlsx", p, k, people)
        if k == 2:
            write_sales(raw / f"LUONG_KD_{ym}_v2.xlsx", p, k, people, bump=1_000_000)       # re-upload replaces (R12)
        write_insurance(raw / f"BAOHIEM_{ym}.xlsx", p, people)
        write_other_income(raw / f"THUNHAPKHAC_{ym}.csv", p, k, people)
        write_grade(raw / f"BACLUONG_{ym}.xlsx", p, people)
    print(f"dataset {dataset}: {len(P)} months {P[0]}..{P[-1]}, {len(people)} people, files in {raw}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", choices=sorted(DATASETS), required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    build(a.dataset, a.out)
