# Goals, one per phase

Paste one goal into a fresh Claude Code cloud session started from the latest `main` (after the previous phase's
pull request is merged). Each goal is under 4,000 characters. `/goal` shows status; `/goal clear` stops it.
Requires Claude Code v2.1.139 or later.

## Phase 0

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 0 task in PROGRESS.md (T0.1..T0.12). The goal is met only when ALL of these are visible as real command output in the conversation: (1) `npm run check` exit 0; (2) `npm run gate:g0` exit 0; (3) `testcase/expected/A/report_2025.xlsx`, `testcase/expected/B/report_2024.xlsx`, `testcase/expected/C/dashboard_expected.xlsx` exist after `npm run fixtures`, and `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (4) `docs/SPIKE.md` contains a measured number for each of the 6 spike items; (5) every Phase 0 task is ticked in PROGRESS.md; (6) a pull request titled "Phase 0: Foundation and spike" into main is open and its URL is printed in the final Evidence block. Each turn must end with the Evidence block from PROMPT.md. Stop early and treat the goal as ended if PROGRESS.md STATUS starts with BLOCKED and the Evidence block states the blocker. Do not exceed 60 turns; at turn 60 set STATUS: BLOCKED (turn cap) and stop.
```

## Phase 1

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 1 task in PROGRESS.md (T1.1..T1.10). The goal is met only when ALL of these are visible as real command output: (1) `npm run check` exit 0; (2) `npm run gate:g1` exit 0, which itself re-runs G0 and compares pipeline output for datasets A, B and C with testcase/expected/*/clean/*.csv; (3) `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (4) `grep -rn "NV0\|LUONG_\|NHANSU_" src functions public` finds nothing outside test files; (5) every Phase 1 task is ticked; (6) a pull request "Phase 1: Pipeline" into main is open and its URL is printed in the final Evidence block. End every turn with the Evidence block. Stop if PROGRESS.md STATUS starts with BLOCKED. Turn cap 60; at the cap set STATUS: BLOCKED (turn cap) and stop.
```

## Phase 2

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 2 task in PROGRESS.md (T2.1..T2.9). The goal is met only when ALL of these are visible as real command output: (1) `npm run check` exit 0; (2) `npm run gate:g2` exit 0, re-running G0 and G1 and comparing preset metrics and time windows with the oracle's tables for A, B and C; (3) a sandbox test shows `COPY`, `ATTACH`, `read_csv`, `INSTALL` and a second statement are refused; (4) `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (5) every Phase 2 task is ticked; (6) a pull request "Phase 2: Semantic layer" into main is open and its URL is printed in the final Evidence block. End every turn with the Evidence block. Stop if STATUS starts with BLOCKED. Turn cap 60.
```

## Phase 3

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 3 task in PROGRESS.md (T3.1..T3.7). The goal is met only when ALL of these are visible as real command output: (1) `npm run check` exit 0; (2) `npm run gate:g3` exit 0, re-running G0..G2 and running `python testcase/compare_report.py` with "REPORT OK" for A report_2025, B report_2024 and report_2025, C report_2023, report_2024 and report_2025, each built by month-by-month YTD runs; (3) the test that 12 monthly runs equal a one-run build passes; (4) `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (5) every Phase 3 task is ticked; (6) a pull request "Phase 3: Tool yearly report" into main is open and its URL is printed in the final Evidence block. End every turn with the Evidence block. Stop if STATUS starts with BLOCKED. Turn cap 60.
```

## Phase 4

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 4 task in PROGRESS.md (T4.1..T4.9). The goal is met only when ALL of these are visible as real command output: (1) `npm run check` exit 0; (2) `npm run acceptance` exit 0, running SPEC acceptance steps 1-9 headless and printing "REPORT OK" from compare_report.py for every expected file of A, B and C including dashboard_expected_alt_turnover.xlsx; (3) `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (4) `grep -rn "<select\|type=\"date\"\|type=\"checkbox\"\|window.prompt\|window.confirm" src` finds nothing; (5) every Phase 4 task is ticked; (6) a pull request "Phase 4: Dashboard" into main is open and its URL is printed in the final Evidence block. End every turn with the Evidence block. Stop if STATUS starts with BLOCKED. Turn cap 80.
```

## Phase 5

```
/goal Follow PROMPT.md exactly, one task per turn, starting with the first unticked Phase 5 task in PROGRESS.md. If the owner's past-error list is not in PROGRESS.md, set STATUS: BLOCKED (owner error list missing) and stop. The goal is met only when ALL of these are visible as real command output: (1) `npm run check` exit 0; (2) `npm run gate:g5` exit 0, re-running all earlier gates including acceptance, with `npm run ui:audit` reporting 0 violations at 1280 and 1440 px and axe reporting 0 serious or critical issues; (3) every item of the owner's list is ticked with the test that proves it; (4) `git diff --stat main -- testcase/*.py testcase/*.md testcase/config` is empty; (5) a pull request "Phase 5: UI/UX polish" into main is open and its URL is printed in the final Evidence block. End every turn with the Evidence block. Stop if STATUS starts with BLOCKED. Turn cap 60.
```
