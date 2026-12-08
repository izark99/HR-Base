# HR-Base UI design rules

Tokens: `design/design-system/tokens.css` (only source of colors, type, spacing, radius, shadow).
Principles: `design/design-system/MASTER.md`. Reference screens: `design/screens/index.html`
(one generator file; open `#data` (Tool: monthly update), `#reports` (Dashboard: yearly reports),
`#dashboard`, `#quality`, `#pipeline`, `#metrics`, `#report` (report layout), `#builder`, `#versions`,
`#users`, `#components`). Layout and interaction follow a Metabase / Looker
Studio pattern (structure only, no branding).

## Layout numbers (desktop only, 1280 px and wider)

| Element | Value |
| --- | --- |
| Sidebar | 232 px, sticky, nav items 40 px high, grouped: Workspace / Configure (admin) |
| Top bar | 56 px: config status badge (Published vN or Editing draft), VI/EN switch, money unit dropdown, theme |
| Page padding | 32 px |
| Page header | title (h1) top at y = 89 px, first content block at y = 172 px on every screen |
| Grid | 12 columns, 22 px gap; KPI tiles span 3 (span 6 inside builder canvas) |
| Card | radius 22, padding 22, `--shadow-sm`, header row min 32 px |
| Side panel (builders) | 360 px fixed, right side; canvas takes the rest |
| Pipeline screen | sources 260 px · steps flexible · step settings 360 px |
| Table rows | 40 px; dense tables 32 px; header row same height; numbers right-aligned, tabular |

## Dashboard time controls

One filter row, one line at 1280 px, all 40 px high: As of (month dropdown, 140) · View (segmented: Month, QTD,
YTD, 12M, Year; default YTD) · Compare to (210; default "Same period last year") · dimension filters · Reset.
The page subtitle states the window in words ("Jan–Sep 2025 vs Jan–Sep 2024"). KPI captions state the comparison
("+3 vs Sep 2024", "0.8 pt below 2024"). A "Year to date, 5 years" card compares the same window across years;
partial years are marked, never silently compared.

## Components (one implementation each, in `src/ui/`)

- **Button**: exactly two sizes, 40 px (`md`) and 32 px (`sm`). Variants: default, primary, ghost, danger. One primary per screen.
- **Dropdown**: custom listbox (no `<select>`), optional search field and multi-select with "Select all / Clear", keyboard: arrows, Enter, Esc closes, type-ahead; shows "All" when nothing is selected, never "N selected" for all.
- **Month range picker**: custom (no `input[type=date]`), year arrows, 4 x 3 month grid, Apply.
- **Checkbox**: custom (no `input[type=checkbox]`), role="checkbox", Space toggles.
- **Search field**: custom (no `input[type=search]`), icon left, clear button when not empty.
- **Text field**: label above, error text below in `--ux-danger`.
- **Table**: sticky header, skeleton rows keep the 40 px row height while loading.
- **Dialog**: modal, focus trapped, Esc closes; destructive confirm needs the object name typed. Never `window.prompt` or `window.confirm`.
- **Toast** for saved/undo; **Banner** for replace notices and blocking errors.
- **Chart card**: title says what the chart shows; legend above the plot, never overlapping it (grid top computed from legend height); dual axes both styled from tokens; negative values only when the measure is signed (leavers are shown as positive bars).
- **KPI tile**: delta colour chosen by the metric's "higher is better" setting, not by the sign.

## States every data view implements

Empty (with the next action), loading (skeleton), loaded, error (message + link to the failing config object),
stale (config newer than local data: banner with "Re-run pipeline"), and filtered-to-nothing.

## Known past mistakes to avoid (from the previous app)

1. Chart legend overlapping the plot when labels wrap.
2. Leavers drawn as negative bars with negative tooltips.
3. Secondary axis not themed in dark mode.
4. Status colours reused as chart series colours.
5. Native `prompt()` / `confirm()` dialogs.
6. File parsing on the main thread freezing the UI.
7. Multi-select without search or Esc, showing "N selected" when all are selected.
8. Data lost on reload or when the store remounts.
The owner will add a list of further past errors before Phase 5.

## Visual polish rules (from the 2026-12-08 review)

- `html { scrollbar-gutter: stable }`: content never shifts sideways between short and long pages.
- Everything in the top bar is 32 px high (segmented control included).
- Subtitles, banners, KPI captions and step descriptions fit on one line; details live in the panel they describe, not repeated in a banner.
- KPI captions are parallel across a row (period or comparison), never a breakdown that wraps.
- Chart text is 12 px at the card's real width; y-axis ticks are round numbers (0, ½ max, max with max in 1/2/2.5/5 x 10^n); month labels are three letters.
- Open dropdowns and pickers never appear in a screen's resting state; only in Components.
- Tables never scroll sideways at 1280 px: drop or merge columns, or show money in the selected unit.
- A button inside a card keeps its own width; it never stretches to the card.
- No duplicate actions on one screen (one upload entry point per screen).

## Self-audit of the reference screens (2026-12-08, Chromium, Be Vietnam Pro loaded)

| Check | Before fixes | After fixes (1280 and 1440 px) |
| --- | --- | --- |
| Button heights | 32 / 40 | 32 / 40 |
| Title top / first block top | 89 / 172 on all screens | 89 / 172 on all screens |
| Table row height | 40 (32 dense) | 40 (32 dense) |
| Native select/date/checkbox/search | 0 | 0 |
| Horizontal overflow | none | none |
| Clipped text | 7 (builder KPI tiles at 1280, one file name) | 0 |
| Side panel placement | broken on report, metrics, builder, versions (card span inside 2-column grid) | fixed |
| Semantic errors | legend named a series that was not drawn; falling turnover shown red | fixed |
| Primary buttons per screen | ≤ 1 | ≤ 1 (dialogs excluded) |
| Top bar control heights | 22 badge / 36 / 32 / 32 | 22 badge / 32 / 32 / 32 |
| Sideways content shift between pages | 15 px | 0 |
| Wrapped subtitles and KPI captions | 3 | 0 |
| Tables scrolling sideways at 1280 | 3 (Data, Report, Versions) | 0 |
| Chart text size | 6 to 19 px (scaled with card) | 12 px everywhere |
| Open popovers covering forms on resting screens | 2 | 0 |

PNG exports of the screens were not produced on the authoring machine (no Playwright); Phase 3 task T3.10
renders them with Playwright into `design/screens/png/`.
