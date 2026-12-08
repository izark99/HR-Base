# Phase 0 spike

Measured on 2026-12-08 by `node scripts/spike/run-spike.mjs` (two full runs; both are shown as a range). The
targets come from `docs/SPEC.md` "Limits and performance". Raw output of each run is saved to
`testcase/data/perf/spike/results.json` (git-ignored).

## 1. DuckDB-WASM size and first load via R2 + Function

**Measured:** `duckdb-eh.wasm` 34.2 MB raw, 7.7 MB gzip, 5.2 MB brotli; worker script 0.8 MB raw, 0.2 MB brotli.
Download at 20 Mbit/s: 14 s uncompressed, 3.2 s gzip, 2.2 s brotli. Instantiate and open an empty database on
localhost: 0.67-0.72 s first time, 0.60 s warm. Function JavaScript CPU: 0.024-0.025 ms per request
(2,000 requests, body streaming not included).
**Target:** engine first load under 10 s on 20 Mbit/s; Function CPU under 10 ms while streaming.
**Verdict:** Partial. Passes only if the wasm travels compressed. Uncompressed it misses by 1.4x.
The CPU number is a proxy from a fake R2 object; the real figure needs a deployed Worker (`wrangler tail`).
Whether Cloudflare compresses a Function response of type `application/wasm` is not known to us.

## 2. OPFS persistence across reload

**Measured:** after loading 5 yearly reports (302,349 HC rows, 300,000 pay rows, 4,319,770 unpivoted pay rows),
the database uses 64-65 MB in OPFS. After a page reload, open plus first count query took 0.78-0.91 s
(open 0.67-0.78 s, query 20 ms) and returned the same row counts, twice in a row. The e2e test
`e2e/persistence.spec.ts` also reads rows back after a reload and fails on an empty database.
**Target:** reload from OPFS under 3 s.
**Verdict:** Pass. Not tested: closing the tab during a write (WAL replay) and two tabs opening one file.

## 3. Load time and peak memory of 5 PERF yearly reports

**Measured:** 5 synthetic yearly reports of 14.0-14.1 MB each (5,000 people x 12 months, shaped like R27).
Sequential load: 55.0 s and 57.0 s in the two runs, of which SheetJS parsing is 45 s, CSV building 0.8 s,
DuckDB insert 7.2 s, unpivot and checkpoint 3.1 s. Peak memory 2.07 GB. Parsing in a pool of workers
(parse and insert only, the 3.1 s unpivot step is not included in these two figures):
2 workers 30.6 s (peak 3.6 GB), 4 workers 21.0 s (peak 4.3 GB). Adding the 3.1 s unpivot step gives an estimated 24 s for 4 workers (a sum of two measurements, not a measured run).
**Target:** under 20 s first time.
**Verdict:** Miss by 2.8x sequentially (more than 2x). With 4 parsing workers it is about 1.2x (24 s), at about twice the memory.
Peak memory is the sum of RSS over all Chromium processes, sampled every 250 ms; shared pages are counted once per
process, so it overstates real use.

## 4. Time of one monthly run

**Measured:** a lower bound of 22.3 s and 23.1 s: read the previous yearly report 11.6 s (parse, CSV, insert),
parse one month of raw files 0.8 s (6 files, 25,809 rows), extract rows from DuckDB 1.0-1.2 s, build the
workbook 0.7 s, write it 8.2-8.8 s. The pipeline (clean, lookup, derive) does not exist yet and is not included.
Peak memory 2.4-2.5 GB, measured over the raw parse and the write only; reading the previous report was measured earlier,
in the load phase, and is not in this figure.
**Target:** under 15 s including report write, UI responsive.
**Verdict:** Miss by 1.5x before the pipeline is counted. Responsiveness during this run was not measured; parsing in a worker keeps the UI thread free (max gap 17-23 ms, T0.8).
The two big costs are reading the previous report (SheetJS) and the ExcelJS write.

## 5. Query time of the heaviest metrics

**Measured:** five queries over 302k HC rows and 4.3 M unpivoted pay rows, median of 5 runs (first run in brackets):
headcount by month, dept and position group 18-27 ms (86-95); rolling 12-month turnover 11-13 ms (32-40);
YTD compensation per head by dept and grade 133-169 ms (188-229); total compensation percentiles by grade and
month 188-207 ms (287-288); same-window trend over 5 years 760-884 ms (768-907). The sum of the five medians is
1.16-1.25 s.
**Target:** dashboard refresh after a filter or time-control change under 1 s at full scale.
**Verdict:** Partial. Each query is under 1 s. The trend query is slow because of its correlated subquery, not
because of the engine; a dashboard page runs its cards one after another in one DuckDB worker, so the sum matters.

## 6. ExcelJS write time and size

**Measured:** one yearly report (60,479 HC rows x 23 columns and 60,000 pay rows x 22 columns as two Excel
tables, plus Meta) in a Web Worker: 8.2-8.8 s for `writeBuffer`, 0.7 s to build the tables, 12.4 MB file.
**Target:** a monthly run under 15 s in total, files under 30 MB.
**Verdict:** Partial. The size is fine. The write alone uses more than half of the monthly budget.

## Fallback decision

- **Engine download (item 1):** keep the files in R2 as brotli and answer with `Content-Encoding: br` when the
  request accepts it, plain otherwise. This removes the dependence on Cloudflare's own compression. Done in
  Phase 4 before the first deploy; the owner checks `curl -I -H 'accept-encoding: br'` after deploy.
- **First load of 5 reports (item 3):** parse reports in a pool of worker parsers (4 on machines with 6 or more
  cores, 2 otherwise) and insert into DuckDB one after another. Keep a manifest in OPFS (year, hash) so a report
  that has not changed is never parsed again; the 55 s cost is then paid once per report, and a reload takes under 1 s.
  If SheetJS is still the bottleneck in Phase 4, replace it for data sheets with a streaming reader (unzip plus XML
  parse); this is more work, so it waits for a measurement.
- **Monthly run (items 4 and 6):** do not parse the previous report again when its hash matches the one in OPFS;
  read it with the same worker pool otherwise. Measure again in T3.2 and T3.3 with the real pipeline. If the run
  is still above 30 s (2x), write the data sheets with a lighter writer instead of `ExcelJS.addTable`.
- **Queries (item 5):** write the trend query as a join, cache results per filter state, and re-measure in T4.2.
- **Memory:** pool size is a setting, not a constant, because 4 workers use about 4.3 GB.

## Conditions

Machine: 4 vCPU, 15 GiB RAM, headless Chromium, `vite preview` on localhost, no network throttling. Data are
synthetic and random, shaped like the R27 data sheets (`scripts/spike/make-reports.mjs`); the PERF raw files come
from `testcase/make_fixtures.py --dataset PERF`. DuckDB-WASM 1.32.0 (engine v1.4.3), SheetJS 0.20.3, ExcelJS 4.4.0.
Times are wall clock in the browser. A real deployment adds network time and a slower or faster machine.
