# Progress

STATUS: PHASE 2 DONE - merged https://github.com/izark99/HR-Base/pull/3

## Phase 0: Foundation and spike (gate G0)

- [x] T0.1 Scaffold Vite + React + TS strict, ESLint, Vitest, Playwright; `npm run check` runs typecheck + lint + tests
- [x] T0.2 `npm run fixtures`: install openpyxl, run `make_fixtures.py` for A, B, C and `reference_oracle.py` for A, B, C; commit `testcase/data/{A,B,C}` and `testcase/expected/*` (PERF stays git-ignored). If any script fails: BLOCKED
- [x] T0.3 Copy `design/design-system/tokens.css` into `src/styles/`, base CSS, font via @fontsource; lint rule or test that rejects raw colors outside tokens.css
- [x] T0.4 Port auth from `reference/legacy-auth/` into `functions/` + migration 0001 (users, sessions); port its tests (login, lockout, last-admin rules)
- [x] T0.5 Migration 0002: `config_draft`, `config_versions`, `audit_log`; API: get published, get/save draft (optimistic lock 409), publish (prune to 50), list versions, get version, rollback to draft, export/import JSON; tests for every rule in SPEC "Versioning rules"
- [x] T0.6 Config bundle TypeScript types + JSON Schemas in `public/schema/*.json` (pipeline, semantic, report, dashboard, i18n) + ajv validation shared by client and Functions
- [x] T0.7 i18n layer (vi default, en), label objects `{vi,en}`, money display unit switch (đồng/nghìn/triệu/tỷ) with formatting tests
- [x] T0.8 Data worker skeleton (Comlink), SheetJS pinned build reading xlsx/csv off the main thread, with a test that the UI thread stays responsive
- [x] T0.9 `/engine/*` Pages Function streaming DuckDB-WASM from R2 with immutable cache headers; local dev fallback serves from `node_modules`
- [x] T0.10 DuckDB in the worker with OPFS persistence; test: data survives reload
- [x] T0.11 Spike: measure every item of SPEC "Spike" with the PERF dataset; write `docs/SPIKE.md` with numbers and the fallback decision
- [x] T0.12 `npm run gate:g0`; open PR "Phase 0: Foundation and spike"

## Phase 1: Pipeline (gate G1)

- [x] T1.1 Pipeline config model + step registry; unknown step type fails validation
- [x] T1.2 `detect` (file-name regex, header aliases) and `period` (file name, title cell) per R18
- [x] T1.3 `header` locate by ID alias, multi-row merge "last non-empty wins", merged cells (R6, R8)
- [x] T1.4 `columns` + `clean`: typing, dd/mm/yyyy and Excel serial dates (R19), text amounts and parentheses negatives (R7)
- [x] T1.5 `lookup` with inline tables and CSV import; `derive` and `filter` with SQL tier 2 in the sandbox
- [x] T1.6 `unpivot` wide pay columns except the never-pay-item list, skip zeros (R10); `pii` switch
- [x] T1.7 `target` with dedupe key, replace-and-notify (R12), same-hash no-op (R13)
- [x] T1.8 Default preset pipeline for the six sample source types (generic names only, no fixture values)
- [x] T1.9 Pipeline builder UI: sources list, steps, step settings panel, preview with rejected rows (DESIGN.md screen #pipeline)
- [x] T1.10 `npm run gate:g1`: clean CSV export equals `testcase/expected/*/clean`; open PR "Phase 1: Pipeline"

## Phase 2: Semantic layer (gate G2)

- [x] T2.1 SQL sandbox: single SELECT/WITH via `json_serialize_sql`, blocked functions, external access off, timeout, row cap
- [x] T2.2 Datasets (table or tier-3 view), dimensions with bins and sort order
- [x] T2.3 Metrics tier 1 form → SQL generator; tier 2 expressions with `{{metric}}` and `[[dim]]` references; cycle detection
- [x] T2.4 Time behaviour (flow, stock, rate, average) and time windows: As of, Month/QTD/YTD/12M/Year, compare SPLY/previous/none (R29, R30)
- [x] T2.5 Preset metrics: headcount, hires (R3), leavers, turnover (R4, R5), COMP 1–5 (R9, R11), benchmark (R23, R24)
- [x] T2.6 Data-quality rules as config (R14–R17, R22, R25)
- [x] T2.7 Metric editor UI with Run test and "Copy context for AI"; `docs/AI_GUIDE.md`
- [x] T2.8 Publish dry-runs all SQL; error list UI
- [x] T2.9 `npm run gate:g2`; open PR "Phase 2: Semantic layer"

## Phase 3: Tool: yearly report (gate G3)

- [x] T3.1 Yearly report reader: data sheets → tables (R27); refuse files without a valid Meta table
- [x] T3.2 Monthly YTD run: previous report + new raw month, month replace with notice (R28), year boundaries (R26)
- [x] T3.3 Report writer (ExcelJS, report worker): summary sheets from report config, data sheets, Meta, formats, "Confidential" header
- [x] T3.4 Report layout editor UI (screen #report)
- [ ] T3.5 Monthly update UI (screen #data): previous report, raw drop zone, progress, result, download
- [ ] T3.6 Test: 12 monthly runs equal one-run build for A; per-year split for B and C
- [ ] T3.7 `npm run gate:g3`; open PR "Phase 3: Tool yearly report"

## Phase 4: Dashboard (gate G4)

- [ ] T4.1 Report library (screen #reports): load up to 5 yearly reports, replace same year, persist in OPFS, recompute on config change
- [ ] T4.2 Dashboard renderer: 12-column grid, KPI/Chart/Table/Text cards from config, ECharts with token colours, legend never overlapping, themed dual axes
- [ ] T4.3 Time controls row and KPI comparisons per DESIGN.md "Dashboard time controls"
- [ ] T4.4 Global filters (searchable multi-select dropdown, Esc closes, "All" when none selected)
- [ ] T4.5 Dashboard builder (screen #builder): drag, drop, resize, card property panel, add/remove pages
- [ ] T4.6 Versions screen: draft badge, publish, diff, rollback (screen #versions); users screen ported
- [ ] T4.7 Dashboard Excel/CSV export incl. "Time comparison" sheet
- [ ] T4.8 Default preset dashboards rebuilding the previous app's pages
- [ ] T4.9 `npm run acceptance` (Playwright, SPEC steps 1–9 for A, B, C); open PR "Phase 4: Dashboard"

## Phase 5: UI/UX polish (gate G5) — starts after the owner sends the past-error list

- [ ] T5.1 Import the owner's list into this file as tasks T5.x
- [ ] T5.2 `npm run ui:audit` (Playwright): button heights 32/40 only, title y and first block y equal across screens, row heights, no native controls, no horizontal overflow, no clipped text, no wrapped subtitles, ≤1 primary button
- [ ] T5.3 axe-core pass, keyboard paths for every builder
- [ ] T5.4 Render every screen to `design/screens/png/` and compare with the reference screens
- [ ] T5.5 `npm run gate:g5`; open PR "Phase 5: UI/UX polish"

## Needs owner (defaults apply unless changed)

| Item | Default the build uses |
| --- | --- |
| Cloudflare account, R2 bucket `hr-base-engine`, D1 `hr-base-db` | Owner creates them before deploy; build and tests run locally with Miniflare/wrangler dev until then |
| Past UI/UX error list | Required before Phase 5 starts |
| Hide data sheets in yearly report | No |
| Protect report sheets with a password | No |
| Reporting year | Calendar year |
| Default UI language | Vietnamese |
| Turnover alert | 20% annualised |
| Compensation preset | Mercer TRS COMP 1–5 |
| Audit log retention | 365 days |
| Browsers | Chrome and Edge only |
| Yearly reports in dashboard | 5 |

## Blockers

None blocking. Non-blocking items from the Opus advisor review, carried to later tasks:
- Done in T2.8: publish prune DELETE guarded (a lost race prunes nothing); non-race batch errors return 500.
- Done after PR 3 (carried items closed): dry run stops at once after an interrupt (`stoppable`); grouped `{{count:prev}}` is 0 for a group missing from a loaded month; editor problems and aggregation names go through i18n; settings defaults have one source (the preset); login reserves an attempt before comparing, so only the first five parallel guesses are checked; the last-admin rule is part of the UPDATE/DELETE; audit rows are written in the same batch as the change and only if it took effect.
- Open from the PR 4 review (non-blocking): the reserved login attempt is not given back if the request fails before the compare; `{{expr:prev}}` of a non-leaf metric stays NULL for a missing group and the help text does not say so; grouped `:prev` EXISTS is not timed on 5 years of data (could point at s0); `problem.*` messages still insert English ids (numerator, aggregation); tests for DELETE/role races, success-vs-failure login race, stale save/rollback audit, and `:prev` of sum/count_distinct are missing; D1 `changes()` was checked on local wrangler D1, not production.
- Open, decide in Phase 4: the `employees` dataset (annual COMP and benchmark) is timeless and pools every loaded year. The oracle for B and C expects the pooled result, so it cannot change until the dashboard defines how annual metrics follow the selected year (R26 gives each yearly report its own year).
- Open: sandbox and dry-run messages that come from DuckDB stay English (our own messages are translated).
- Done at the start of Phase 1: wrangler config and `npm run pages:dev`; `npm run check` = `check:fast` + finished gates (gates call `check:fast` to avoid recursion). Functions still never ran in real Cloudflare (owner deploy).

## Log

- 2026-12-08 kit created: spec, test rules R1–R30, fixtures/oracle scripts (not yet run), UI reference screens, design tokens.
- 2026-12-08 env: 4 vCPU, 15 GiB RAM, Node 22.23, Python 3.13; npm registry reachable.
- 2026-12-08 T0.1 scaffold Vite 8 + React 18 + TS strict, ESLint (typescript-eslint strict), Vitest (jsdom), Playwright 1.63.0 pinned to the preinstalled Chromium; `npm run check` = typecheck + lint + unit; 1 unit + 1 e2e passed.
- 2026-12-08 T0.2 `npm run fixtures` (scripts/fixtures.sh): openpyxl 3.1.5, make_fixtures + reference_oracle for A, B, C all ORACLE OK; data and expected committed; 8 unit tests passed.
- 2026-12-08 T0.3 tokens.css copied to src/styles (test enforces identical copy), base.css, Be Vietnam Pro via @fontsource, test rejects raw colors in src outside tokens.css; 12 unit tests passed, build ok.
- 2026-12-08 T0.4 auth ported to functions/_lib + functions/api/[[path]].ts, migrations/0001_init.sql (users, sessions), public/_headers, scripts/make-admin-sql.mjs; 14 auth tests (login, lockout, csrf, forced change, last-admin rules); 26 unit tests passed.
- 2026-12-08 T0.5 migration 0002 (config_draft, config_versions, audit_log); config API in functions/_lib/config-routes.ts (published, draft get/save with 409, publish with prune to 50, versions, rollback, export/import, audit); 12 config tests; 38 unit tests passed.
- 2026-12-08 T0.6 config types (src/config/types.ts), 6 JSON Schemas + common in public/schema, ajv standalone validators shared by client and Functions, duplicate-id and cross-reference checks; publish/save use it; 52 unit tests passed, build ok.
- 2026-12-08 T0.7 i18n layer (src/i18n: messages, translate with config overrides, resolveLabel, I18nProvider with vi default and persisted choice), money unit switch dong/thousand/million/billion with vi/en number formatting; 13 new tests; 65 unit tests passed.
- 2026-12-08 T0.8 data worker (Comlink) with SheetJS 0.20.3 reading xlsx/csv: 6 unit tests; e2e on 60k x 10 workbook: worker max UI gap 17-23 ms vs 1547-1709 ms when parsed on the main thread; 71 unit + 2 e2e passed.
- 2026-12-08 T0.9 /engine/<version>/<file> Pages Function (R2 binding ENGINE, allowlist, immutable cache, ETag/304, HEAD), local fallback from node_modules via Vite dev/preview plugin, scripts/upload-engine.mjs for the owner, CSP allows wasm-unsafe-eval and worker-src blob; duckdb-wasm pinned 1.32.0; 85 unit + 3 e2e passed.
- 2026-12-08 T0.10 DuckDB-WASM 1.32.0 in the data worker (src/workers/engine.ts, nested duckdb worker from /engine/), OPFS persistence via opfs://<name>; e2e writes, checkpoints, reloads the page and reads the rows back (negative control: empty OPFS gives a table-not-found error); 89 unit + 4 e2e passed.
- 2026-12-08 T0.11 spike (scripts/spike, docs/SPIKE.md): engine 5.4 MB brotli / 14 s at 20 Mbit uncompressed; OPFS reload 0.8-0.9 s; 5 reports load 55-57 s sequential vs an estimated 24 s with 4 parser workers including unpivot (target 20 s); monthly run lower bound 22-23 s (target 15 s); heavy queries 11-884 ms; ExcelJS write 8.2-8.8 s, 12.4 MB; 94 unit tests passed.
- 2026-12-08 T0.12 gate:g0 (scripts/gate-g0.mjs): check, build, fixtures, fixtures reproducible cell by cell, testcase protected files unchanged, 4 e2e, expected files, SPIKE.md; GATE G0: PASSED; PR opened.
- 2026-12-08 advisor review fixes: atomic draft lock, rollback lock, 900 KB byte limit, atomic login counter, engine hasOwn, _headers detach; SPIKE.md corrected; 100 unit tests passed.
- 2026-12-08 Phase 1 start: wrangler 4 devDependency, wrangler.toml (local D1/R2 simulators), `npm run pages:dev` (Functions answer under `wrangler pages dev`, 401 without a session), `check:fast` split so `npm run check` includes gate G0 without recursion; 100 unit tests passed.
- 2026-12-08 T1.1 pipeline config model: a source is `{id,label,steps[]}` with 11 typed steps (per-type JSON Schema via ajv discriminator, unknown type or parameter fails), step registry in src/pipeline/registry.ts (order, once-only, required, column and lookup cross checks); 18 new tests, 118 unit tests passed, gate G0 passed.
- 2026-12-08 T1.2 detect (header signatures, file-name regex, headers_all/any/none, ambiguity reported) and period (file name, title cell, column; named groups year/month, invalid months skipped); the six sample source types match exactly one signature in all 3 datasets (incl. the file without a period in its name); 15 new tests, 133 unit tests passed, gate G0 passed.
- 2026-12-08 T1.3 header: readTable locates the header by ID alias within the scan window, merges multi-row headers (last non-empty wins; merged cells need no merge info because only the top-left cell holds a value), reports duplicates and missing headers; tested on synthetic tables and the real merged payroll, title-row and BOM csv samples; 11 new tests, 144 unit tests passed, gate G0 passed.
- 2026-12-08 T1.4 columns + clean: typed parsers (amount R7, date R19 incl. Excel serial and Date cells read by local day, verified in 4 time zones, ISO and dd/mm/yyyy text, integer, number, boolean, text), applyColumns (first matching alias, defaults, per-row issues, raw rest for unpivot), applyClean (skip rows without ID R8 counted, trim, empty to null); 24 new tests, 168 unit tests passed also under TZ=Asia/Ho_Chi_Minh, gate G0 passed.
- 2026-12-08 T1.5 lookup (inline table rows or CSV via parseCsv; exact trimmed key, default or reject on miss), derive and filter in DuckDB through a SqlEngine interface (Node adapter for tests and gates; json extension is built in, external access off); minimal guard via json_serialize_sql (one plain expression, no subquery, no read_/glob/getenv-type functions); finding: date_sub('year') counts 29 Feb birthdays a year early, so age uses the explicit month/day rule of the oracle; 37 new tests, 205 unit tests passed, gate G0 passed.
- 2026-12-08 T1.6 unpivot (undeclared columns to rows, exclude list on normalised names, zero and empty skipped by default per R10, amount/number/text values, rows with issues pass through for rejection) and pii (drop listed columns; global override beats the step); checked on the real wide payroll sheet; 12 new tests, 217 unit tests passed, gate G0 passed.
- 2026-12-08 T1.6 follow-up: commit 558f8a6 was pushed with a lint error in pii.ts (my command chain did not stop on the failed check); fixed in the next commit, `npm run check` exit 0 with 217 unit tests.
- 2026-12-08 T1.7 target + runner: runFile runs a file through its source steps (detect, header, period, columns, clean, lookup/derive/filter/unpivot/pii, target) and returns clean rows, rejected rows with reasons and file-level errors; target gained `columns` (output order); duplicate dedupe key rejects the later row; CleanStore keeps lineage, replaces by source and period only (R12, notice with replaced file and counts), byte-identical hash is a no-op (R13), exports CSV in target column order sorted by dedupe key; 20 new tests, 237 unit tests passed, gate G0 passed.
- 2026-12-08 T1.8 default preset (src/config/presets/pipeline.ts): six sources detected by header signature, no file-name prefixes, IDs or item names; lookups by id (maps imported from CSV); age and service by the explicit month/day rule; with the testcase CSVs imported, clean hc, pay_items and grade of datasets A, B and C equal testcase/expected/*/clean cell by cell (negative control: a wrong recruit-reason map fails the comparison); compareCsv added; 13 new tests, 250 unit tests passed, gate G0 passed, testcase diff against main empty, grep for NV0/LUONG_/NHANSU_ empty outside tests.
- 2026-12-08 T1.9 pipeline builder UI: shared components in src/ui (Button 32/40, Checkbox, TextField/AreaField, Dropdown listbox with keyboard, Card, Badge, Banner, DataTable, Dialog), app shell with sidebar and top bar, PipelineScreen (sources list with status, ordered steps with add/move/remove keeping registry order, spec-driven settings panel for all 11 step types, lookup CSV import, 'Run on my file' through the data worker with 50-row preview, counts and rejected rows with reasons, remove-source dialog that needs the typed id); worker API pipelinePreview runs the real runFile with in-memory DuckDB; measured title y=89, first block y=172, no horizontal overflow at 1280 and 1440; 45 new unit tests, 4 new e2e through the real worker; 295 unit and 8 e2e passed, gate G0 passed.
- 2026-12-08 T1.10 gate G1 (scripts/gate-g1.mjs): runs G0, then the default preset plus imported testcase CSVs over every raw file of datasets A, B and C and compares hc, pay_items and grade with testcase/expected/*/clean cell by cell, in TZ=UTC and TZ=Asia/Ho_Chi_Minh, then scans src, functions and public for NV0, LUONG_ and NHANSU_ outside test files; `npm run check` now equals `npm run gate:g1`; GATE G1: PASSED; 295 unit tests, 8 e2e.
- 2026-12-08 T2.1 SQL sandbox (src/semantic/sandbox.ts): validateSelect/runSelect with json_serialize_sql statement check, table allowlist plus CTE names, table-function allowlist, function blocklist shared with the pipeline guard, row cap with newline-wrapped query, timeout with engine.interrupt; engines locked down (Node adapter and browser `lock` sessions, scratch engine always locked; adapter errors now reject instead of throwing); tests named `refuses COPY/ATTACH/read_csv/INSTALL/a second statement`; timeout is proved with a fake engine in unit tests and with a real worker termination in e2e (Node cannot interrupt itself); found that WASM does not refuse INSTALL and cannot re-enable external access (see DECISIONS); 49 sandbox tests, 345 unit tests passed, 6 e2e engine/pipeline tests passed.
- 2026-12-08 T2.2 datasets and dimensions (src/semantic/datasets.ts): createDatasets makes one temp view per dataset (table datasets over base tables, tier-3 SQL views through the sandbox, dependencies in any order, cycle, unknown table and base-table clash reported per dataset id); dimensionSql builds the select and an `orderBy(ref)` (column or expression, bins with min inclusive and max exclusive, explicit sort list, nulls last, language labels, quoting); checkDimension validates shape, bins, expression guard and a dry run; 19 new tests, 364 unit tests expected to pass in `npm run check`.
- 2026-12-08 T2.3 metrics (src/semantic/rules.ts, metrics.ts): schema gains dataset `period_column` (null = timeless), `median`, typed literal filters, ratio form without dataset; pure rules (shape, time behaviour rate/average must be a tier 1 ratio, cycles with path, `{{id:prev}}` counted as a dependency) now run in publish validation; compileMetrics builds one monthly SELECT (leaf CTEs grouped by period and dimensions, keys union, one stage per ratio/expression, previous month by date arithmetic so HC gaps give NULL, zero denominator gives 0, count/sum 0 inside an existing month) and runMonthly runs it through the sandbox; expressions go through the guard; 33 new tests (12 rules, 21 compiler) + 4 in validate; 399 unit tests and 9 e2e passed in `npm run check`.
- 2026-12-08 T2.4 time windows (src/semantic/windows.ts): monthsOfWindow (month/as_of, QTD, YTD, 12M, year), compareWindow (same period last year, previous window of equal length, none), trendWindows, windowValue by time behaviour (flow sum, stock last month with data, rate = sum(num) / mean(den) x 12 / months with data, average = sum(num) / sum(den); 0 for a zero denominator; months and complete reported), compareValues (R30: partial prior gives no comparison, point difference and no percent for rates, no percent for a zero prior), groupSeries per dimension group; hand-computed tests plus an end-to-end test through runMonthly with a missing month; 27 new tests; 426 unit tests and 9 e2e passed in `npm run check`.
- 2026-12-08 T2.5 preset metrics (src/config/presets/semantic.ts, src/semantic/load.ts, oracle-tables.ts, oracle.test.ts, scripts/dump-oracle-tables.py): three datasets (people with is_hire per R3, pay with the bucket joined from the pay item map at query time, employees = annual per-employee COMP 1-5 with R24 attributes, R21 grade, R23 job match), 7 dimensions with age and service bins, 41 metrics (headcount, hires by reason, leavers by reason, begin headcount via {{headcount:prev}}, editable turnover denominator, COMP 1-5 costs and per-head averages, annual averages, P50, compa-ratio); tables are built from metrics and windows and compared with the oracle's xlsx tables (dumped with openpyxl, tolerance 0.5 / 0.0001, rows by first column) for A, B, C: overview, headcount monthly/sector/age/service, movement, comp monthly/sector, benchmark, YTD compare and trend all equal; dataset A with the denominator metric changed to `{{headcount}}` equals dashboard_expected_alt_turnover.xlsx (acceptance step 9 is a config edit); 6 negative controls (wrong status, wrong denominator, guaranteed months 11, remapped items, wrong time behaviour) fail the comparison; data quality table waits for T2.6; 481 unit tests and 9 e2e passed in `npm run check`.
- 2026-12-08 T2.6 data-quality rules as config (src/semantic/quality.ts, preset DATA_QUALITY): schema severity is now `fail|warn|info` (status `pass` at count 0, `error` when a rule cannot run); runDataQuality validates each rule through the sandbox, counts offending rows, returns a sample and the bilingual message, and reports a broken rule without stopping the others; eight preset rules (unmapped pay items R9, pay without HC R14, double payroll R15, negative amounts R16, leaver and hire missing reason R17, age out of range R22, HC month gaps R25) as SQL; tbl_data_quality equals the oracle for A, B, C, the designed counts of TEST_RULES (1,1,1,1,1,1,7,0) are asserted for A and B, and a wrong threshold is caught; 6 + 3 new tests; 493 unit tests (1 skipped by design) and 9 e2e passed in `npm run check`.
- 2026-12-08 T2.7 metric editor (src/screens/metrics/MetricsScreen.tsx, src/semantic/editor.ts, src/semantic/test-run.ts, docs/AI_GUIDE.md): `#metrics` screen with metric list, form or SQL-expression editor, settings (names vi/en, format, time behaviour, direction), typed-id removal, problems list that blocks Run test, Run test through the data worker (`metricTest`: tables into the locked scratch engine, then the same compiler and sandbox as reports; errors come back as text), and Copy context for AI (syntax rules, datasets, dimensions, metrics, the metric being edited; a blocked clipboard is reported). The app has no clean tables until Phase 3, so Run test shows the missing-data hint and the engine's error; 510 unit tests (1 skipped by design) and 10 e2e passed in `npm run check`.
- 2026-12-08 T2.8 publish dry run (src/semantic/dryrun.ts, worker `dryRun`, Check config card on #metrics): every dataset, dimension, metric (with the dimensions it needs) and data-quality SQL runs on EMPTY tables whose columns and types come from the pipeline (columns, lookup, unpivot, derive typed by DuckDB, dates stored as text) in a fresh locked engine, so no HR data is needed; result is a flat error list (kind, id, message) with Open for a metric; the default pipeline + semantic preset dry-runs with no errors, and wrong column, bad expression, forbidden function, missing dataset table, broken data-quality rule and bad dimension are each reported. Lookups may declare `columns` (schema + preset) so an empty lookup can be checked. Server: prune DELETE runs only if this publish's own row exists (test proves a lost race prunes nothing; fails without the guard), non-race batch errors return 500, unique-conflict stays 409. 521 unit tests (1 skipped by design) and 11 e2e passed in `npm run check`.
- 2026-12-08 T2.9 gate G2 (scripts/gate-g2.mjs, `npm run gate:g2`; `npm run check` now runs it): G1 (which re-runs G0), the sandbox refusal tests (COPY, ATTACH, read_csv, INSTALL, a second statement), the oracle table comparison for A, B, C and the alternative turnover in TZ=UTC and TZ=Asia/Ho_Chi_Minh, and the fixture-value scan all pass; `GATE G2: PASSED`.
- 2026-12-08 post-PR 3 review items: scoped CTE check was already merged; dry run `stoppable`, grouped `:prev` (0 for a missing group in a loaded month, expression checked before the lookup is added), i18n of editor problems, settings defaults from the preset, login attempt reserved before the password compare, last-admin rule inside the SQL, audit rows in the same batch as the change; new tests for each (the last-admin race test fails on the old code).
- 2026-12-09 T3.1 yearly report reader (src/report/contract.ts, year-data.ts, read.ts): `YearData` contract, pipeline output to year data and back to base tables, reader that finds tables by header row and refuses files without a valid Meta (format, version, year, months); proved on the oracle's own report files for A, B, C: year data from the pipeline equals the data sheets, each report read back gives its own summary tables incl. data quality, all years together equal dashboard_expected (and alt turnover for A); double payroll rule is now a membership test on the "+" source list; 22 new tests; 650 unit tests (1 skipped by design) passed in `npm run check`, GATE G2: PASSED.
- 2026-12-09 T3.2 monthly YTD run (src/report/ytd.ts `runYtd`): previous year data + raw files through the pipeline in file-name order, month replaced per data sheet with notices (added, unchanged, replaced with the source ids before and after), previous report of another year refused (YEAR_MISMATCH, returned unchanged), file errors reported without stopping the rest, one report per year without a previous report; one-run build equals the oracle data sheets for A, B, C and chained monthly runs equal the one-run build for A and B; 11 new tests; 661 unit tests (1 skipped by design) passed in `npm run check`, GATE G2: PASSED.
- 2026-12-09 T3.3 report writer: report schema extended (summary_table with table name and monthly/groups/items layouts, data_quality block; `npm run schemas`), default report preset (src/config/presets/report.ts), `renderReport` (src/report/tables.ts), ExcelJS `writeReport` (src/report/write.ts: README, summary sheets, Data_HC, Data_Pay with code-point item columns, 4-row Meta, number formats, frozen headers, Confidential print header on every sheet), `buildReportModel`, data worker `reportModel` and report worker `write`; every oracle report of A, B, C rebuilt from its data sheets and written by the app gives `REPORT OK` from `python testcase/compare_report.py`, reads back into identical year data, a wrong amount is rejected (negative control); browser e2e of both workers; 85 new unit tests + 1 e2e; 746 unit tests (1 skipped by design) and 12 e2e passed in `npm run check`, GATE G2: PASSED.
- 2026-12-09 T3.4 report layout editor (src/screens/report: model.ts, BlockEditor.tsx, ReportScreen.tsx, route `#report` and nav link): sheets list with order, add and typed-id remove, blocks per sheet (summary table, data quality, KPI list, title, notes) with add, order and remove, block editor for table name, layout switch (monthly, groups, items keeps the metrics), period metric, first and value headers, dimensions, columns and rows with metric and value, skip-empty and all-bands switches, report language and Confidential label, problem list (schema, references, sheet and table names) that disables Preview, Preview through the data worker (explains a missing year until T3.5 loads one); 45 new unit tests (17 model, 11 screen, 17 new i18n/other) and 3 e2e (title and first block y equal to the metrics screen at 1280 and 1440, no overflow, 32/40 buttons, no native controls); 774 unit tests (1 skipped by design) passed in `npm run check`, GATE G2: PASSED.
