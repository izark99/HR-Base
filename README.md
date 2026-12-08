# HR-Base

Configuration-driven HR analytics, built to be changed without code.

- **Tool:** each month, upload this year's report plus the new month's raw HR and payroll files; download the
  updated yearly Excel report (summary sheets + data sheets).
- **Dashboard:** load up to 5 yearly reports; compare year to date with the same period of earlier years; every
  chart, metric and formula is editable by the admin and versioned (Draft → Publish, rollback).

HR data never leaves the browser. Only sign-in and configuration are stored on Cloudflare (Pages Functions + D1 + R2).

## For builders

Start with `CLAUDE.md`, then `PROMPT.md` and `PROGRESS.md`. The spec is `docs/SPEC.md`; business rules and expected
results are in `testcase/TEST_RULES.md`. All data in `testcase/` is synthetic.

## Build with Claude Code (cloud)

1. At claude.ai/code, start a session on this repository from `main`.
2. Choose the permission mode that runs commands without asking.
3. Send `/model sonnet`, then `/advisor opus`.
4. Paste the current phase's goal from `GOALS.md`.
5. When it opens the phase pull request, review it with its "How to review" section, merge into `main`, then start a
   new session from `main` with the next goal.
