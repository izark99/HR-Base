# HR-Base MVP Specification

As of 2026-12-08. Source of truth for the build; the owner's review copy is a shared doc. `testcase/TEST_RULES.md`
defines the exact business rules (R1–R30) and wins over this file on any rule detail.

## Summary

HR-Base is a configuration-driven HR analytics framework in two stages: a **Tool** turns each month's raw HR and
payroll exports into one formatted Excel report per year (updated year to date), and a **Dashboard** reads up to 5
of those yearly reports. Every rule, formula, chart and report block lives in versioned configuration that an admin
edits without code.

| Topic | Decision |
| --- | --- |
| Product shape | Long-lived framework. Every rule is configuration with a published JSON Schema, so an AI can write it |
| Layers | 1 Pipeline (raw to clean tables) · 2 Semantic layer (metrics, dimensions) · 3 Yearly report (Tool) · 4 Dashboard builder |
| Query engine | DuckDB-WASM in a Web Worker; the ~31 MB wasm is stored in R2 and served same-origin by a Pages Function |
| Formula language | SQL (DuckDB dialect) in three tiers: form builder, SQL expression, full SQL view |
| HR data location | Browser only, persisted locally (OPFS); never sent to the server |
| Config location | Cloudflare D1; Draft then Publish; newest 50 published versions kept, rollback and diff |
| Re-upload of the same source and period | Replace earlier rows and show a notice (no double counting) |
| Users | Admin configures. User runs the Tool, loads reports, views dashboards, exports |
| Privacy defaults | Names kept, small groups not hidden (owner's choice); both are config switches |
| Scale target | 5,000 employees x 60 months (5 yearly reports); 30 MB per raw file, 100 files per run (one run can hold a whole year of one dataset) |
| Devices | Desktop only, 1280 px and wider, Chrome and Edge |
| Languages | UI in Vietnamese (default) and English; money display unit switch (đồng, nghìn, triệu, tỷ) |
| Stack | React + Vite + TypeScript, ECharts, ExcelJS, SheetJS (reading, pinned official build), DuckDB-WASM, Cloudflare Pages Functions + D1 + R2 |
| Auth | Reused from the previous app: PBKDF2 passwords, hashed session tokens, lockout after 5 failures |
| Build | Claude Code cloud sessions with `/goal`, one GitHub pull request per phase |
| Acceptance | Monthly YTD runs on synthetic raw files produce yearly reports, and the dashboard export over them equals an independent oracle, on datasets A, B (two years) and C (time comparisons) |

## Data flow

The yearly Excel report is the contract between the two stages: people read its summary sheets, the dashboard
reads its data sheets.

1. **Monthly, in the Tool:** upload this year's report from last month (none in January) plus the new month's raw
   files. The Tool reads the report's data sheets as the earlier months, runs the published pipeline on the new raw
   files, and writes `report_<YYYY>.xlsx`. A month already in the report is replaced, with a notice.
2. **Yearly report contents:** README, Overview, Headcount, Movement, Compensation, Benchmark, Data quality
   (computed within that year), then `Data_HC` (one row per employee-month with attributes and grade), `Data_Pay`
   (one row per employee-month, one column per raw pay item name, so a later mapping change applies to old years
   too) and `Meta` (format, schema version, year, months). Exact layout: TEST_RULES R27.
3. **In the Dashboard:** upload up to 5 yearly reports (one per year; a newer file for the same year replaces the
   older one). The dashboard loads only the data sheets and recomputes every metric with the currently published
   config, so all years use the same formulas. It can export its own Excel view.

Raw files are not kept after a monthly run. One year at 5,000 employees is about 60,000 rows per data sheet, under
Excel's 1,048,576-row limit, which is why pay items are columns, not rows.

## Time comparisons

When the current year has data to September, every comparison uses January to September of earlier years.

| Control | Options | Default |
| --- | --- | --- |
| As of | Any loaded month | Latest loaded month |
| View | Month, Quarter to date, Year to date, Rolling 12 months, Full year | Year to date |
| Compare to | Same period last year, Previous period, None | Same period last year |

- Flow metrics (hires, leavers, costs) are summed over the window; stock metrics (headcount) take the window's last
  month; rates (turnover) are annualised by the window's month count.
- Monthly values are computed across all loaded years first, so a January window uses December of the year before.
- The 5-year trend shows the same window for every loaded year, each marked complete or partial; a partial prior
  window gives no comparison.
- KPI tiles show value, comparison value and change: absolute and % for counts and costs, a point change for rates;
  colour follows the metric's "higher is better" setting.
- Every metric declares its time behaviour (flow, stock, rate, average) in the semantic layer.

## Scope

**In scope**

- Upload of .xlsx, .xlsm and .csv raw exports, including title rows and merged multi-row headers.
- Pipeline builder: source detection, header location, column mapping, typing, lookups, derived columns, unpivot,
  filters, PII-drop switch, dedupe key with replace-and-notify.
- Semantic layer: datasets, dimensions (bins, sort order), metrics as SQL with time behaviour, data-quality rules.
- Tool: monthly YTD run writing one yearly report per year (summary sheets, README, data sheets, number formats,
  conditional formats, freeze panes, a "Confidential" header). Report layout of the summary sheets is configurable.
- Dashboard: loads up to 5 yearly reports, time controls above, builder with pages, 12-column grid with drag, drop
  and resize, cards (KPI, chart, table, text), global filters, Excel/CSV export.
- Config store: Draft and Publish, 50 versions, rollback, diff, JSON import/export, JSON Schema at `/schema/*.json`,
  lookup tables importable from CSV.
- Default preset rebuilding the previous app: Overview, Headcount, Movement, Compensation (Mercer TRS COMP 1–5),
  Mercer benchmark, Data quality.
- Users and auth: sign-in, forced password change, admin user management, audit log.
- Bilingual UI and money display unit switch.
- Synthetic sample data (`testcase/`). No real people, no real company.

**Out of scope for the MVP**

- HR data on the server or shared between users. Mobile layouts. Native Excel charts in reports. Scheduled or
  emailed reports. HRIS/payroll connectors. Currency conversion. Per-user dashboards.

## Architecture

All data work runs in the browser; the server signs users in and stores configuration.

```
Browser (HR data stays here)                         Cloudflare (users and rules)
┌──────────────────────────────┐   config JSON    ┌──────────────────────────┐
│ UI thread (React)            │ ◄──────────────► │ Functions /api           │──► D1 (users, sessions,
│  builders, dashboards        │                  │  auth, config, versions  │       config, versions, audit)
└──────────────▲───────────────┘                  ├──────────────────────────┤
               │ queries/results                  │ Functions /engine        │──► R2 (DuckDB-WASM, cached 1 year)
┌──────────────┴───────────────┐   wasm, once     │  streams the engine      │
│ Data worker                  │ ◄──────────────► └──────────────────────────┘
│  SheetJS read, pipeline,     │
│  DuckDB-WASM                 │──► Local store (OPFS: DuckDB file + manifest)
└──────────────┬───────────────┘
               ▼ rows
        Report worker (ExcelJS)
```

| Service | Free-tier limit | Consequence |
| --- | --- | --- |
| Workers / Pages Functions | 100,000 requests/day, 10 ms CPU/request | No data processing on the server |
| D1 | 5 M rows read, 100,000 rows written per day; queries fail when exceeded (from 2026-09-01) | Config stored as one JSON document per version |
| Pages assets | 25 MiB per file, 20,000 files | DuckDB wasm (~31 MB) lives in R2 |
| R2 | 10 GB-month, 1 M Class A, 10 M Class B ops/month | Engine cached for a year; a payment method may be requested before the first bucket |

Sources (checked 2026-12-08): developers.cloudflare.com/workers/platform/pricing, /d1/platform/pricing,
/changelog/post/2026-09-01-d1-free-tier-limit-enforcement, /pages/platform/limits, /r2/platform/pricing.
CSP stays `connect-src 'self'`; nothing external is contacted at run time.

## Data model and versioning

| Config section | Holds | Schema |
| --- | --- | --- |
| `pipeline` | Sources: detection, header rules, column map, steps, dedupe key, target table | `/schema/pipeline.json` |
| `semantic` | Datasets, dimensions, metrics (with time behaviour and "higher is better"), data-quality rules, lookup tables, settings | `/schema/semantic.json` |
| `report` | Summary sheets, blocks, formats (data sheets are fixed by R27) | `/schema/report.json` |
| `dashboard` | Pages, grid layout, cards, filters, time-control defaults | `/schema/dashboard.json` |
| `i18n` | Label overrides, vi and en | `/schema/i18n.json` |

Every object has a stable `id`; every user-facing label is `{ "vi": "...", "en": "..." }`.

D1 tables: `users`, `sessions` (as before), `config_draft` (bundle JSON, `base_version`, `updated_by`,
`updated_at`), `config_versions` (`version`, bundle, `note`, `published_by`, `published_at`, `schema_version`),
`audit_log`.

Versioning rules: (1) edits touch the draft only; (2) Publish validates schema, cross references and dry-runs every
SQL, refusing with a list of errors; (3) Publish writes N+1 and prunes to 50 in one transaction; (4) Rollback copies
a version into the draft; (5) Diff by object id; (6) optimistic lock on `base_version`, stale save gets 409;
(7) JSON import replaces the draft after validation; (8) bundles carry `schema_version` and are migrated on load.

Local data: the Tool holds raw rows only during a run. The dashboard keeps loaded reports' data sheets in OPFS with
a manifest (year, months, file name, hash, config version it was built with); a newer published config recomputes
from them without re-upload. Same file hash twice = no-op with notice.

## Feature catalog

Pipeline steps: `detect`, `header`, `columns`, `clean`, `lookup`, `derive` (SQL tier 2), `filter`, `unpivot`,
`period`, `pii`, `target`. Every source has a preview (50 rows, counts in/out, rejected rows with reasons).

Semantic layer: dataset (table or SQL view), dimension (column or expression, label, sort, bins), metric (SQL,
format, time behaviour, higher-is-better, thresholds), data-quality rule (SQL returning offending rows, severity,
message), settings (min group size default 1 = off, months guaranteed 12, PII switch off, turnover alert 20%).

Dashboard cards: KPI (metric, comparison, sparkline, tone), Chart (bar, stacked, horizontal, line, area, combo two
axes, donut, heatmap table; metrics, category dimension, series dimension, top N + Others, sort, grain), Table
(rows dimension, metric columns or pivot, totals, CSV), Text (bilingual markdown).

Report blocks: title block (name, period, generated at, config version, "Confidential"), summary table, KPI block,
notes. Sheet order fixed by TEST_RULES "Report comparison".

## Formula language

| Tier | Admin writes | Example |
| --- | --- | --- |
| 1 Form | Dataset, aggregation, column, filters, ratio of metrics; the form shows the SQL it generates | Leavers = count of `hc` where status = 'Inactive' |
| 2 Expression | One SQL expression; `{{metric_id}}`, `[[dim_id]]` references | `{{leavers}} / NULLIF(({{hc_begin}} + {{hc_end}}) / 2, 0)` |
| 3 View | One `SELECT` (CTEs allowed) defining a dataset | `SELECT period, employee_id, SUM(amount) FILTER (WHERE bucket='BASE') AS comp1 FROM pay_items GROUP BY ALL` |

Sandbox: one statement, SELECT/WITH only (checked via `json_serialize_sql`); no `read_*`, `httpfs`, `ATTACH`,
`COPY`, `INSTALL`, `LOAD`, `PRAGMA`, `SET`; `enable_external_access=false`; 10 s timeout; 100,000 preview rows;
"Run test" in every editor; Publish dry-runs all SQL. `docs/AI_GUIDE.md` plus "Copy context for AI" let the owner
get formulas written by any AI assistant. Standard formulas ship as editable metrics in the preset, not as code.

## Permissions

| Action | Admin | User |
| --- | --- | --- |
| Sign in, change own password | Yes | Yes |
| Run the Tool, load yearly reports, view dashboards, export | Yes | Yes |
| Clear own local data | Yes | Yes |
| Read published config | Yes | Yes |
| Edit draft, preview draft on own data | Yes | No |
| Publish, rollback, import/export config, version history | Yes | No |
| Manage users, view audit log | Yes | No |

Kept server rules: last active admin cannot be removed or locked; admins cannot delete themselves; non-GET requests
must be same-origin JSON; `must_change` users can only change their password.

## Limits and performance

| Limit or target | Value |
| --- | --- |
| Raw file size / files per upload / rows per file | 30 MB / 50 / 200,000 (refused with a message naming the file) |
| Yearly reports in the dashboard | 5 by default (configurable); a 6th asks which year to drop |
| One monthly Tool run (all sources, 5,000 people) | under 15 s including report write, UI responsive |
| Load 5 yearly reports at full scale | under 20 s first time; reload from OPFS under 3 s |
| Dashboard refresh after a filter or time-control change | under 1 s at full scale |
| Engine first load | under 10 s on 20 Mbit/s, then cached |
| Config bundle | under 900 KB |
| SQL query | 10 s timeout, 100,000 preview rows |

Spike (Phase 0) records in `docs/SPIKE.md`: DuckDB-WASM size and first load via R2 + Function (CPU under 10 ms while
streaming); OPFS persistence across reload; load time and peak memory of 5 PERF yearly reports; time of one monthly
run; query time of the five heaviest metrics; ExcelJS write time and size; fallback decision if a target misses by
more than 2x.

## Acceptance use case

1. Empty browser profile; import `testcase/config/*` into the draft; publish.
2. Tool, month by month over dataset A: previous `report_2025.xlsx` (none in January) + that month's raw files.
3. March: `LUONG_KD_202503.xlsx` then `_v2` replaces it with a notice; the same HC file twice is a no-op.
4. Final `report_2025.xlsx` equals `expected/A/report_2025.xlsx` (all tables incl. data sheets); a one-run build of
   the year gives the same file.
5. Dashboard over the report(s): export equals `expected/A/dashboard_expected.xlsx`; Data quality shows the seeded
   issues.
6. Dataset B (2024-07..2025-06): `report_2024.xlsx`, `report_2025.xlsx` and the dashboard export each equal their
   expected files; January 2025 uses December 2024 as begin headcount in the dashboard only.
7. Dataset C (2023-01..2025-09): dashboard export as of 2025-09, YTD vs same period last year, equals
   `expected/C/dashboard_expected.xlsx` including the "Time comparison" sheet.
8. Reload: loaded reports and dashboard restored without re-upload.
9. Change the turnover denominator to end-of-month headcount, publish: export equals
   `expected/A/dashboard_expected_alt_turnover.xlsx` without re-running the Tool; rollback restores it.

## Delivery phases

| Phase | Builds | Gate |
| --- | --- | --- |
| 0 Foundation and spike | Repo, auth port, config store with versions, i18n, DuckDB via R2, OPFS, fixtures generated | G0: `npm run check` green; `docs/SPIKE.md` filled |
| 1 Pipeline | Source builder, 11 step types, preview, replace-on-reload | G1: clean tables equal `expected/*/clean` for A, B, C |
| 2 Semantic layer | Datasets, dimensions, 3-tier metrics, SQL sandbox, DQ rules, time windows | G2: metrics equal the oracle's tables for A, B, C |
| 3 Tool: yearly report | Monthly YTD run, ExcelJS report with summary and data sheets, report layout editor | G3: every `report_<YYYY>.xlsx` equals expected; YTD equals one run |
| 4 Dashboard | Report library, time controls, builder, cards, filters, export | G4: `npm run acceptance` (all 9 steps) |
| 5 UI/UX polish | Owner's past-error list, accessibility | G5: owner list closed; axe 0 serious; UI audit 0 violations |

Every gate re-runs earlier gates. Each phase ends in a pull request `Phase N: <name>`.

## Open items (defaults apply unless the owner changes them)

| Question | Default |
| --- | --- |
| Will the owner enable R2 (a payment method may be requested)? | Yes |
| Hide Data_HC and Data_Pay sheets in the yearly report? | No, visible at the end |
| Password-protect report sheets? | No |
| Reporting year = calendar year? | Yes |
| Vietnamese default UI language? | Yes |
| 20% annualised turnover alert? | Yes |
| Mercer TRS COMP 1–5 as default compensation preset? | Yes |
| Audit log kept 365 days? | Yes |
| Chrome and Edge only? | Yes |
