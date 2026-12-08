# HR-Base design system (master)

Source: the owner's design system (cyan accent, Be Vietnam Pro), tokens copied into `tokens.css`
on 2026-12-08. `tokens.css` is the only file allowed to contain raw colors, font names or pixel sizes for
color, type, spacing, radius and shadow. Every component and screen uses `var(--…)`.

## Core choices

- Font: Be Vietnam Pro (bundled with `@fontsource/be-vietnam-pro`, never loaded from a CDN), JetBrains Mono for SQL and IDs.
- One action color: `--ux-accent` (deep cyan light, bright cyan dark). One primary button per screen.
- Status colors (`--ux-mint`, `--ux-warn`, `--ux-danger`) only for status, always with a word. Never used as chart series.
- Chart series: `--chart-1..4` for data, `--chart-5` for "Other" and de-emphasised bars. Max 5 series per chart; more becomes Top N + Other.
- Text contrast: `--ux-ink-3` passes 4.5:1 on page, surface and surface-2, not on surface-3 (do not put tertiary text on surface-3).
- Light and dark themes switch with `data-theme` on `<html>`; charts re-read tokens on theme change.

## Type scale (from tokens)

| Use | Token |
| --- | --- |
| Page title | `--text-h1` 28/38 700 |
| Card title | `--text-h3` 16/24 650 |
| KPI number | `--text-kpi` 32/40 800, tabular figures |
| Body | `--text-body` 15/23 |
| Controls, table cells | `--text-small` 13/19 |
| Labels, axis, captions | `--text-caption` 12/16 (minimum readable size) |
| SQL, IDs | `--text-mono` 13/20 |

## Changes from the source system

None to colors. Added app layout tokens in `tokens.css`: `--sidebar-w` 232, `--topbar-h` 56, `--row-h` 40,
`--row-h-dense` 32, `--panel-w` 360.
