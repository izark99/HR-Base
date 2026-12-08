#!/usr/bin/env python3
"""Dump every Excel table (ListObject) of the oracle's xlsx files to JSON, so the TypeScript gates can compare values.

Usage: python3 scripts/dump-oracle-tables.py <out_dir> <file.xlsx>...
Writes <out_dir>/<parent_dir_name>__<file_stem>.json = {"<table name>": {"headers": [...], "rows": [[...], ...]}}.
Read-only on testcase/: it only reads the generated expected files.
"""
import json
import sys
from pathlib import Path

from openpyxl import load_workbook


def dump(path: Path) -> dict:
    wb = load_workbook(path, data_only=True)
    out = {}
    for ws in wb.worksheets:
        for name in ws.tables:
            cells = ws[ws.tables[name].ref]
            grid = [[c.value for c in row] for row in cells]
            out[name] = {"sheet": ws.title, "headers": grid[0], "rows": grid[1:]}
    return out


def main():
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    for f in map(Path, sys.argv[2:]):
        (out_dir / f"{f.parent.name}__{f.stem}.json").write_text(json.dumps(dump(f), ensure_ascii=False, default=str), encoding="utf-8")


if __name__ == "__main__":
    main()
