# AI guide for metrics

Use this when you ask an AI assistant to write or fix a metric. The metric editor has a button, **Copy context for AI**,
that copies the current datasets, dimensions, metrics and the rules below. Paste it into the chat, then describe what you want.

## What a metric is

A metric is one formula. The tool computes it per month (and per group when a dimension is chosen). Reports and the
dashboard then combine months into windows (month, YTD, 12 months and so on).

Two kinds:

1. **Form** (tier 1): pick a calculation (count, count distinct, sum, avg, min, max, median) over a dataset column, with
   optional filters. A `ratio` divides one metric by another.
2. **SQL expression** (tier 2): one scalar SQL expression that combines other metrics.

## Expression syntax

- Another metric: `{{metric_id}}`.
- The same metric one calendar month earlier: `{{metric_id:prev}}`. It is empty (NULL) when that month is not loaded.
- A dimension value: `[[dimension_id]]`. The dimension must be part of the query.
- Guard every division: `x / NULLIF(y, 0)`.
- Allowed: one expression. Not allowed: statements, `COPY`, `ATTACH`, `INSTALL`, file or network functions, a second statement.

## Meaning of numbers

- Empty (NULL) means the month is not loaded. It is not zero.
- Count and sum are 0 in a loaded month with no matching rows.
- A ratio with a zero denominator is 0.

## Time behaviour

| Value | Window result |
| --- | --- |
| `flow` | Sum over the months that have data (hires, leavers, cost) |
| `stock` | Last month with data (headcount) |
| `rate` | Sum of numerator / mean of denominator, times 12 / months with data (turnover) |
| `average` | Sum of numerator / sum of denominator (cost per head) |

`rate` and `average` metrics must be form `ratio` metrics. An expression cannot have these two behaviours.

## Checking the answer

Press **Run test** in the editor. It runs the metric on the loaded data through the same engine as reports and shows the
monthly values. Compare one or two months by hand before you publish.
