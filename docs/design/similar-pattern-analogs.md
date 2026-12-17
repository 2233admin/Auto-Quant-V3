# Similar-pattern analogs

Status: implemented (Core search, CLI, JSON Schema, Studio GET route, chart
brushing and side panel); see [[plans/similar-pattern-analogs]].

Related: [[docs/design/strategy-report]],
[[docs/design/ohlcv-factor-lab]],
[[docs/design/external-researcher-driver]], and
[[plans/lorentzian-knn-temporal-factor]].

## Scope

This document owns the read-only analog search over one asset's frozen bars:
the selection, the candidate and match rules, the distance seam, the
forward-path summary, the payload, and its authority.

It does not own factor evaluation, the causal analog-forecast factor
candidate (`examples/similar_pattern_analogs/candidate.py`, judged like any
other candidate), price-chart rendering, or any trading decision. An analog
result never enters selection, a verdict, or a trial count.

## Authoritative locations

- Search, forward summary, sources, JSON Schema: `autoquant/factor/analogs.py`
  (`search_analogs`, `forward_summary`, `build_analog_search`,
  `ANALOG_SEARCH_JSON_SCHEMA`)
- CLI: `aq analogs` in `autoquant/cli/analog_commands.py`; schema through
  `aq schema analog-search`
- Base-bars resolution shared with the price chart: `base_bars_key` in
  `autoquant/evidence/run_chart.py`
- Studio route: `GET /api/v1/run-analogs` in `autoquant/studio/studio_charts.py`
- Studio view: `studio-app/src/pages/chart/analogs.ts` and `AnalogPanel.tsx`
  on the single-Run price chart (`?view=chart`)
- Distance experiment: `examples/similar_pattern_analogs/distance_experiment.py`
- Tests: `tests/test_analogs.py`, `studio-app/tests/analogs.test.tsx`

## Authority flow

```text
source: a Run's hash-verified frozen base-interval bars (--run)
        or the Project snapshot's hash-verified base bars
→ strict OHLCV parse, strictly increasing bar times
→ selection [start, end] mapped to bar indices (3..1024 bars)
→ z-normalized close windows, distance to every earlier window
→ greedy non-overlapping top k, forward paths, summary
→ payload (one Core contract)
→ CLI text/JSON, Studio GET route (drawn, never recomputed)
```

## Search rules

1. A candidate window ends strictly before the selection starts. No match
   reads a bar at or after the selection start.
2. Windows are compared on close prices z-normalized inside each window, so
   only shape counts, not level or scale. A flat or non-finite window is
   unusable and counted in `candidates.unusable`.
3. Matches are picked greedily by rank and overlap neither each other nor the
   selection.
4. Ties break by distance, then by the earlier end bar.
5. Forward path of a match ending at bar `e`: `close[e + i] / close[e]` for
   `i = 0..h`, so every path starts at 1.0. A match whose forward window
   would reach the selection start stays in the list with status
   `excluded-reaches-selection`, is counted, and is left out of the summary.
6. Forward summary over included paths: per-step median and interquartile
   band (`q25`, `q75`), hit rate (share of final returns above 0), mean and
   median final return. With no included path, every summary value is null.

Bounds: window 3..1024 bars, `k` 1..50 (default 10), forward bars 1..1000
(default 24). A request outside them fails with an `analogs.*` issue code.

## Distance seam

`ROW_DISTANCES` maps a public distance id to
`(candidates_z (n, w), query_z (w,)) -> (n,)`, deterministic, non-negative
and finite for finite input.

- `znorm-euclidean` (default).
- `lorentzian`: `sum(ln(1 + |a - b|))`, a local stand-in. When the shared
  Lorentzian module from [[plans/lorentzian-knn-temporal-factor]] lands, its
  row distance is registered under the same id; search, payload and tests
  do not change.

The default was chosen by experiment (planted-repeat recall@5 over 16 seeds,
35,000 bars; numbers in [[plans/similar-pattern-analogs]]). z-norm Euclidean
ties or leads under Gaussian noise and is fastest (15 ms at w=32). Lorentzian
recalls far better under one-bar spikes (0.600 vs 0.275) at 1.4-1.6x the
cost. DTW was dropped: 3-19x slower and worst under noise and spikes.

## Payload

`aq analogs --json` and `GET /api/v1/run-analogs` return one payload,
`kind: "autoquant-analog-search"`, `schemaVersion: 1`, validated by
`aq schema analog-search`:

| Field | Content |
| --- | --- |
| `projectId`, `asset`, `totalBars` | what was searched |
| `source` | `kind` (`run`, `dataset-snapshot`, `project-data`), Run and dataset ids, path, SHA-256, `verified` |
| `parameters` | window, `k`, forward bars, distance, and the fixed normalization, overlap and tie-break rules |
| `candidates` | windows compared, eligible, unusable |
| `selection` | bar indices, epoch-millisecond and ISO times, anchor close |
| `matches[]` | rank, bar span, distance, forward status, final return, path |
| `forward` | included and excluded counts, steps, median, `q25`, `q75`, hit rate, mean and median final return |
| `authority` | `evidence: descriptive-analog-paths`; `forecast`, `selection`, `trading`: `none` |

`project-data` is the only source with `verified: false`: Project data
outside a frozen snapshot, read for exploration only.

## Studio

On a single-Run price chart, Shift-drag (or `[` then `]` on the focused
chart, or the side-panel fields) selects a range and requests at once.
Studio places Core's matches by bar time, keys each overlay by Core's
`rank`, and marks a match outside a truncated chart window as off-chart.
It searches, ranks and summarizes nothing itself.

- A brush is clamped to the replay cursor, and a result whose selection ends
  after the cursor is hidden.
- Changing the Run, asset or dataset clears the brush, the result and any
  pending request. A result whose `asset` differs from the chart is never
  shown.
- Copy presents earlier windows and what followed them as history, not a
  forecast, and shows Core's distance with "lower distance means a closer
  shape". Studio derives no similarity score.

## Invariants

1. No match or included forward bar is at or after the selection start.
2. Same bars and parameters give the same payload.
3. Matches do not overlap each other or the selection.
4. Every source file is hash-verified, except `project-data`, which says so.
5. The payload carries no forecast, selection or trading authority, and no
   analog result enters a verdict or a trial count.
6. Studio and CLI JSON are one payload; Studio derives no analog value.

## Evidence on record

On BTC hourly (32,290 bars, Session
`session-20261130T091523626153Z-5e88031b9e6d`), the causal analog-forecast
factor showed no predictive rank IC at any horizon and did not beat a
shuffled-label placebo on validation. This is why the search is labelled
descriptive history. The placebo Experiment was marked KEEP by validation
IC; it is a control and must not be promoted.

## Known limits

- One asset per search; no cross-asset analogs.
- Close shape only; volume and other fields do not enter the distance.
- `aq analogs` searches full history at stride 1. The factor candidate uses a
  one-year lookback and stride 4, so the two are not interchangeable.
