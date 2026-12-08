# Decisions

One line each: date · decision · reason.

- 2026-12-08 · Two stages: Tool writes one yearly report per year (YTD), Dashboard reads up to 5 · owner's workflow.
- 2026-12-08 · Tool YTD input = previous yearly report + new raw month; raw files are not kept · no raw archive needed.
- 2026-12-08 · Yearly report carries Data_HC / Data_Pay (wide, raw pay item names) / Meta · dashboard recomputes all years with current config.
- 2026-12-08 · Dashboard recomputes old years with the current published config · like-for-like 5-year comparison.
- 2026-12-08 · Time controls: As of, Month/QTD/YTD/12M/Year, compare same period last year by default · market practice, partial windows never compared.
- 2026-12-08 · DuckDB-WASM served from R2 through a same-origin Pages Function · wasm exceeds the 25 MiB Pages asset limit; CSP stays self-only.
- 2026-12-08 · SQL (DuckDB) is the formula language in three tiers · AI assistants write SQL reliably.
- 2026-12-08 · HR data stays in the browser (OPFS); config on D1 with Draft → Publish, 50 versions · privacy and free tier.
- 2026-12-08 · Names kept and small groups not hidden by default, both switchable · owner's choice.
- 2026-12-08 · Scale 5,000 employees x 60 months; desktop only ≥1280 px; Chrome and Edge · owner's answers.
- 2026-12-08 · Hires counted by hire date in the period (any status); blank reason = Unspecified + warning · robust to old reasons left in later months.
- 2026-12-08 · Person in both payrolls in a month: both amounts counted + warning; unmapped pay items excluded from COMP + fail check · owner's answers.
- 2026-12-08 · Owner's design-system tokens (cyan accent, Be Vietnam Pro); Metabase/Looker Studio interaction pattern · owner's choice.
- 2026-12-08 · ExcelJS for writing, SheetJS official pinned build for reading; never npm `xlsx` 0.18.x · old package unmaintained with published vulnerabilities.
- 2026-12-08: @fontsource/be-vietnam-pro is in the fixed stack. Static weights 400-800 imported; token weight 650 renders as 600/700 (font has no 650 static file).
- 2026-12-08: @cloudflare/workers-types added as devDependency (types only) for functions/. Tests use node:sqlite as a D1 stand-in, so no miniflare dependency.
- 2026-12-08: Config draft is one D1 row with base_version (published version it derives from) and revision (save counter). Save, import and publish must send both; any mismatch returns 409. Publish and rollback also bump revision. Audit log is pruned to 365 days on each write.
- 2026-12-08: ajv is used in standalone mode only. scripts/build-schemas.mjs compiles public/schema/*.json into src/config/validators.gen.js (committed, checked by a test), because runtime ajv uses new Function, which Workers and the CSP forbid. Run `npm run schemas` after editing a schema.
- 2026-12-08: SheetJS pinned to https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz (reachable from the cloud session); comlink for worker RPC. CSV is decoded to UTF-8 text with TextDecoder before SheetJS because the ESM build has no codepage tables. probe.html is a test-only page built only with HRBASE_PROBE=1.
- 2026-12-08: @duckdb/duckdb-wasm pinned exactly to 1.32.0 (latest stable). The npm "latest" tag points to a 1.33.1-dev build, which we do not ship. Only the eh bundle (duckdb-eh.wasm and duckdb-browser-eh.worker.js) is served, from /engine/<version>/.
- 2026-12-08: exceljs 4.4.0 is used write-only (report worker). npm audit flags its transitive unzipper/glob/uuid (read/CLI paths we never call). Revisit if a fixed ExcelJS release appears.
- 2026-12-08: Spike fallback decisions are in docs/SPIKE.md: serve the engine as brotli from R2; parse yearly reports in a worker pool with an OPFS hash manifest; re-measure the monthly run in T3.2/T3.3.
- 2026-12-08: Advisor (Opus) review of PR 1 found two blocking issues, both fixed: the draft lock is now part of the UPDATE and the publish insert (tests race two requests; the D1 test double now yields like a network call and runs batches atomically), and SPIKE.md compared parse-only and full-load times. Also fixed: rollback needs the lock, bundle limit is 900 KB in UTF-8 bytes, failed-login counter is incremented in SQL, engine allowlist uses hasOwn, /assets/* detaches no-store.
- 2026-12-08: wrangler (devDependency, local dev and deploy tool) added for `npm run pages:dev`; `npm run check` = `check:fast` (typecheck, lint, unit) + finished gates; gates call `check:fast` so they never recurse.
- 2026-12-08: The default preset pipeline may hold the input layout's column headers (header aliases, never-pay lists, header row counts) but never file-name prefixes, employee IDs, pay item names or amounts. Sources are detected by header signature; the period comes from a generic `YYYYMM` file-name pattern with the title cell as fallback. Gate G1 runs the default preset plus the imported testcase CSVs, the same path as acceptance.
- 2026-12-08: Pipeline source = ordered typed steps (detect, header, period, columns, clean, then lookup/derive/filter/unpivot/pii in any order, then target). Lookup tables live in `semantic.lookups` and are referenced by id; each lookup output has a default or the row is rejected. A target replaces rows by `replace_by` columns (R12), never by row upsert. Schema discriminator on `type`; ajv option `discriminator: true`.
- 2026-12-08: Pipeline derive and filter run in DuckDB behind a `SqlEngine` interface (exec, query). T1.5 only has the minimal expression guard (json_serialize_sql: one SELECT of one expression, no subquery, blocked file and system functions); the full sandbox (views, statement allowlist, timeout, row cap) lands in T2.1. Age and service years use the explicit month/day comparison, not `date_sub('year')`, which differs from the oracle on 29 February.
- 2026-12-08: `unpivot` skips zero and empty values unless `skip_zero` / `skip_empty` are false (R10 default). `pii` drops its columns only when the step's `drop` or the global PII switch is true; the global switch wins.
- 2026-12-08: Replacement unit is (source id, period) inside the target table, never a row upsert; rows keep lineage (source, period) outside their columns; a byte-identical file is compared against the current load only. Dedupe keys of the default preset: hc (period, employee_id), pay_items (period, employee_id, source, raw_item), grade (period, employee_id): the expected tables have no duplicates under them. A repeated key inside one file rejects the later row; nothing is summed. `target.columns` lists the output columns so intermediate columns never reach the clean tables.

