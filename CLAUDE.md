# CLAUDE.md

HR-Base: configuration-driven HR analytics. Tool (monthly raw files → yearly Excel report, YTD) + Dashboard
(up to 5 yearly reports). Build loop rules: `PROMPT.md`. Status and tasks: `PROGRESS.md`.

## Where things are

| Path | What |
| --- | --- |
| `docs/SPEC.md` | Product spec (scope, architecture, data model, phases) |
| `testcase/TEST_RULES.md` | Business rules R1–R30, input layout, expected files. Wins over SPEC on rule details |
| `testcase/` | Fixture generator, independent oracle, report comparer, mapping CSVs. READ-ONLY except generated `data/` and `expected/` |
| `docs/DESIGN.md` | Layout numbers, component rules, states, past mistakes, visual polish rules |
| `design/design-system/tokens.css` | The only source of colors, type, spacing, radius, shadow |
| `design/screens/index.html` | Reference screens (open with any static server; `#data`, `#reports`, `#dashboard`, ...) |
| `docs/DECISIONS.md` | Decisions already made; append one line per new decision |
| `reference/legacy-auth/` | Auth code from the previous app to port in T0.4 |
| `src/` | App (React). `src/ui/` shared components, `src/workers/` data and report workers, `src/config/` bundle types and schemas |
| `functions/` | Cloudflare Pages Functions: `/api/*` auth + config, `/engine/*` DuckDB files from R2 |
| `migrations/` | D1 migrations |
| `public/schema/` | Published JSON Schemas of the config bundle |

## Commands (created in Phase 0; keep these names)

| Command | Does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run pages:dev` | Build + `wrangler pages dev` with local D1 |
| `npm run check` | Typecheck, lint, unit tests, gates of finished phases |
| `npm run fixtures` | `pip install openpyxl==3.1.5` then the testcase Python scripts for A, B, C |
| `npm run gate:g0` .. `gate:g3`, `gate:g5` | Phase gates (each runs the earlier ones) |
| `npm run acceptance` | Gate G4, Playwright end to end |
| `npm run ui:audit` | Layout audit at 1280 and 1440 px |

## Rules that never change

- HR data stays in the browser. The server stores users, sessions, config and audit only.
- Everything a business user might change is config with a JSON Schema, never a constant in code.
- Re-uploading a source/period replaces and notifies; never sums twice.
- Parsing and queries run in Web Workers, never on the UI thread.
- Tokens only for visual values; custom controls only; one primary button per screen; two button sizes (32/40).
- No fixture values in app code or default config. Never edit `testcase/` scripts, rules or config.
- English for code, comments, commits and docs; UI strings via i18n (vi default, en).

## Cloud session notes

- Push after every commit; the session VM can be recycled.
- Docker and PostgreSQL are installed but not running; this project needs neither.
- Only allowlisted domains are reachable. If npm, PyPI, cdn.sheetjs.com or Cloudflare are blocked, record the host
  in PROGRESS.md Blockers and stop; never look for mirrors.
- Cloudflare deploy needs owner credentials; until then use `wrangler pages dev` with local D1 and a local folder
  standing in for R2.
- Check `nproc` and `free -h` once per session and note them in the Log if the spike numbers depend on them.
- Advisor: `/advisor` sets a stronger model that must rank at or above the main model; use it only at the points
  listed in PROMPT.md.

## Conventions

- TypeScript strict, no `any` in `src/` except at worker boundaries with a runtime check.
- Config object ids: lowercase slug; labels `{ vi, en }`.
- Tests next to code as `*.test.ts`; end-to-end in `e2e/`.
- Commit messages: `T<phase>.<n>: <summary>`.
