---
name: package-autoquant-cross-section-table
description: Compose an offline Factor cross-section table from caller-supplied membership intervals, dated constituent snapshots, status intervals, listing dates or group labels. Use for staging declared Factor eligibility data, not for fetching constituents or packaging OHLCV.
---

# Compose a Factor cross-section table

Use local files from one identified source. Obtain the source name, retrieval date, URI, terms and inclusive coverage from the caller. Keep the original CSVs and the manifest in staging. The URI is attribution text: the composer never opens it. Do not infer membership, listing dates or status from symbols, gaps, calendars or prices.

Create a UTF-8 JSON manifest beside the source CSVs. For example, the following manifest describes two **complete** membership snapshots and a status series whose coverage starts later:

```json
{
  "name": "Caller membership and suspensions",
  "source": {"name": "Caller archive", "retrievedAt": "2026-02-02", "sourceUri": "urn:example:caller-archive", "terms": "Internal research"},
  "coverage": {"start": "2026-01-01", "end": "2026-01-31"},
  "universes": {"basket": {"snapshots": {"2026-01-05": "first.csv", "2026-01-19": "second.csv"}}},
  "status": {"suspended": {"coverage": {"start": "2026-01-12", "end": "2026-01-31"}, "intervals": "suspensions.csv"}}
}
```

Supply at least one section. Each path is relative to the manifest directory and must stay inside it. Headers are exact (order is immaterial); keep identifiers such as `000001` as text. Dates are `YYYY-MM-DD` calendar dates.

| Manifest field | CSV header | Meaning |
| --- | --- | --- |
| `universes.<name>.members` | `asset,from,to` | Inclusive membership intervals, instead of `snapshots`. |
| `universes.<name>.snapshots.<date>` | `asset` | All members on that date, **not** additions or removals. A header-only CSV explicitly means no members. |
| `status.<reason>.intervals` | `asset,from,to` | Dated `suspended`, `special-treatment` or `limit-locked` intervals. |
| `groups.<name>.labels` | `asset,label,from,to` | Caller group intervals; the section may also declare `asOf`. |
| `listed` | `asset,listed` | One listing date per named asset. |

Set section `coverage` when a universe, reason or label set covers less than the table. For snapshots the first file sets the earliest known membership; explicit section coverage must start on that date. Each snapshot takes effect on its own date. An omitted member leaves at the end of the previous calendar day; unchanged membership continues without splitting the interval, and the final snapshot holds through the declared coverage end. This does not establish change dates between snapshots or authenticate historical membership. Never stretch a present-day list into earlier years.

Run from the Workspace, with a new output filename in an existing staging directory:

```sh
aq-python .agents/skills/package-autoquant-cross-section-table/scripts/compose_table.py --manifest staging/table-inputs.json --output staging/factor-cross-section.json
```

The script writes Core's canonical table bytes only after validating all sections. Fix invalid dates, overlapping or touching interval rows, unexpected columns, or duplicate facts at their source; do not drop rejected rows to force a result. The staged table is not a Study, a dataset, or proof that the dataset contains every member.
