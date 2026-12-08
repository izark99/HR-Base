#!/usr/bin/env python3
"""Compare an exported HR-Base report with the expected workbook.

Rules (TEST_RULES.md, "Report comparison"):
- Sheet names of the expected workbook must exist in the actual workbook, in the same order.
- Every Excel table (ListObject) in the expected workbook must exist in the actual workbook with the
  same name (any sheet) and the same header texts in the same order.
- Rows are matched by the text of their first column; the row sets must be equal.
- Numbers: |actual - expected| <= 0.5 when |expected| >= 1000, else <= 0.0001. Empty equals empty.
- Text: equal after trimming spaces.

Usage: python testcase/compare_report.py <actual.xlsx> <expected.xlsx>
Exit code 0 = identical within tolerance.
"""
from __future__ import annotations

import sys
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils import range_boundaries


def tables(path: Path):
    wb = load_workbook(path, data_only=True)
    out = {}
    for ws in wb.worksheets:
        for name, ref in ws.tables.items():
            ref = ref if isinstance(ref, str) else ref.ref
            c1, r1, c2, r2 = range_boundaries(ref)
            grid = [[ws.cell(row=r, column=c).value for c in range(c1, c2 + 1)] for r in range(r1, r2 + 1)]
            out[name] = (ws.title, grid)
    return wb.sheetnames, out


def same(a, e) -> bool:
    if a in (None, "") and e in (None, ""):
        return True
    if isinstance(e, (int, float)) and isinstance(a, (int, float)):
        tol = 0.5 if abs(e) >= 1000 else 0.0001
        return abs(a - e) <= tol
    return str(a).strip() == str(e).strip()


def key(v) -> str:
    return "" if v is None else str(v).strip()


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    actual, expected = Path(sys.argv[1]), Path(sys.argv[2])
    a_sheets, a_tab = tables(actual)
    e_sheets, e_tab = tables(expected)
    errors = []
    order = [s for s in a_sheets if s in e_sheets]
    if order != e_sheets:
        errors.append(f"sheets: expected {e_sheets} in this order, got {a_sheets}")
    for name, (_, e_grid) in e_tab.items():
        if name not in a_tab:
            errors.append(f"{name}: table missing")
            continue
        a_grid = a_tab[name][1]
        e_head, a_head = [key(h) for h in e_grid[0]], [key(h) for h in a_grid[0]]
        if e_head != a_head:
            errors.append(f"{name}: headers {a_head} != {e_head}")
            continue
        e_rows = {key(r[0]): r for r in e_grid[1:] if any(v not in (None, "") for v in r)}
        a_rows = {key(r[0]): r for r in a_grid[1:] if any(v not in (None, "") for v in r)}
        for k in sorted(set(e_rows) - set(a_rows)):
            errors.append(f"{name}: row '{k}' missing")
        for k in sorted(set(a_rows) - set(e_rows)):
            errors.append(f"{name}: unexpected row '{k}'")
        for k in sorted(set(e_rows) & set(a_rows)):
            for col, (av, ev) in enumerate(zip(a_rows[k], e_rows[k])):
                if not same(av, ev):
                    errors.append(f"{name}: row '{k}', column '{e_head[col]}': got {av!r}, expected {ev!r}")
    if errors:
        print(f"REPORT MISMATCH ({len(errors)} differences)")
        for m in errors[:200]:
            print("  -", m)
        sys.exit(1)
    print(f"REPORT OK: {len(e_tab)} tables match")


if __name__ == "__main__":
    main()
