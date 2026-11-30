# TradingView CSV intake adapter

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/61 (CSV half;
  Bar Replay is out of scope)
- Related design: [[docs/design/research-intake-and-dataset-snapshots]] and
  [[docs/design/agent-native-market-data-acquisition]].

## Outcome

A person or an Agent turns TradingView "Export chart data" CSV files into a
strict V3 continuous OHLCV dataset package. The package passes the existing
strict Project intake unchanged. The raw export bytes and a conversion audit
stay beside it, and every dropped column or row and every refused ambiguity
is disclosed by an exact code.

## Context

ai-edge.io imports TradingView chart exports directly (issue #61). AutoQuant
intake accepts only V1-V6 packages: exact `timestamp,open,high,low,close,volume`
columns, timezone-aware bar-close timestamps, and for V2/V3 a gap-free base
grid with strictly positive volume. TradingView exports differ in five ways:

1. `time` is the bar open, not the bar close.
2. `time` is UNIX seconds or ISO-8601 with the chart timezone offset
   (for example `2023-04-23T08:00:00+08:00`), depending on the export
   setting.
3. Volume is a separate `Volume` (older files: `volume`) column, may be
   absent, and may be `NaN`.
4. Every indicator on the chart adds columns (`Volume MA`, `RSI`, `Plot`,
   `CVD (High`, ...). Titles can repeat, and missing values are `NaN` or
   empty.
5. The last row can be the still-forming bar, sometimes with only `open`.

The adapter is a Core module, so the CLI-free Python entry, the Agent, and a
person read the same contract and audit.

## Scope

### In scope

- `autoquant/tradingview_csv.py`: parse, check, and convert one or more
  exports into one V3 package with `market = continuous / 24/7 / UTC`, plus
  `python -m autoquant.tradingview_csv` with a `--json` result.
- Bar-open to bar-close conversion as `close = open + baseInterval`. This is
  exact only for a continuous 24/7 market, so other markets are not offered.
- Raw bytes copied unchanged to `raw/<SYMBOL>.csv`, and
  `tradingview-conversion-audit.json` with hashes, header, time format,
  observed UTC offsets, dropped columns and rows, and row counts.
- Fixture exports in both time formats, malformed cases, and an end-to-end
  strict intake test.

### Out of scope

- Session markets (equities, FX with weekend gaps), daily bars, and gap-ful
  observed-only data. These need V1/V4/V5 contracts and calendar authority.
- Filling gaps, dropping duplicate rows, trimming assets to a common range,
  or repairing values. The adapter refuses instead.
- A top-level `aq` command and Studio upload UI. They would project the same
  module and belong to a later plan.
- Bar Replay (the other half of issue #61).

## Acceptance

- [x] UNIX-seconds and ISO-offset exports of the same bars convert to
      byte-identical normalized files.
- [x] The converted package passes `prepare_project_intake` and
      `create_project` for `ohlcv-factor-lab` unchanged.
- [x] Raw bytes are preserved and hashed; the audit discloses dropped
      indicator columns and the dropped final bar.
- [x] Naive timestamps, mixed time formats, millisecond epochs, duplicates,
      out-of-order rows, gaps, interval mismatch, off-boundary bars, missing
      or `NaN` volume, incomplete inner rows, an export time before completed
      bars, misaligned assets, and an occupied output are refused with exact
      codes and leave no partial package.
- [ ] Design documentation and CLI/Studio projection (parent decision).

## Work

- [x] Inspect real exports and fix the parsing contract.
- [x] Implement the adapter module and its `python -m` entry.
- [x] Add fixtures and tests, including strict intake end to end.
- [ ] Index this plan in [[PLANS]] and route the contract into
      [[docs/design/research-intake-and-dataset-snapshots]] (parent).

## Findings and decisions

- 2026-11-30 — Real export format, checked on public exports found by GitHub
  code search (no bytes were copied into the repository). The header starts
  `time,open,high,low,close`. `Volume` follows when the volume study is on
  the chart; an export ending in February 2020 used lowercase `volume`, and
  some files have no volume column. `time` is the bar open: crypto daily bars at 00:00 UTC,
  US equity daily bars at 13:30/14:30 UTC (session open). ISO exports carry
  the chart timezone offset (`+08:00`, `+03:00`, `+05:30`). Indicator cells
  use `NaN` or empty strings. One equity export ended with
  `1686576600,181.27,,,,,`, a forming bar with only `open`. Two hourly
  exports (BINANCE SOLUSDT, FOREXCOM USDJPY) had `Volume` equal to `NaN` on
  every row (2190 and 2206 rows).
- 2026-11-30 — The output is V3, not V2. V2 fixes `baseInterval = 1h`; V3
  continuous accepts every base below `1d` with the same 24/7 UTC authority.
- 2026-11-30 — Final-bar rule. The caller must pass `--exported-at` as a
  timezone-aware time or the literal `unknown`. With a time, a final bar
  whose close is after it is dropped, and any earlier such bar is refused as
  inconsistent. With `unknown`, completeness of the final bar cannot be
  shown, so it is dropped and `provider.retrievedAt` is JSON `null`. A final
  row with missing OHLC is always dropped as the forming bar; it is then the
  only dropped row.
- 2026-11-30 — Volume. V2/V3 require strictly positive volume, so an absent,
  `NaN`, or empty volume value is refused. It is not written as zero.
- 2026-11-30 — Numeric tokens are written to the normalized file exactly as
  exported (`77856.30` stays `77856.30`); the adapter never rounds.

## Verification

- 2026-11-30 — `uv run python -X utf8 -m unittest tests.test_tradingview_csv -v`:
  10 tests, exit 0. Fixtures `tests/fixtures/tradingview/binance-btcusdt-60-unix.csv`
  and `...-iso.csv` are synthetic (seed 61): 320 completed hourly bars plus a
  forming bar, in UNIX seconds and in `+08:00` ISO time, with indicator
  columns (`Volume MA`, `RSI`; duplicate `Plot`, `Plot`), `NaN` and empty
  cells. Covered:
  - both formats give byte-identical `BTC.csv`; dropped columns and the
    dropped final row are in the audit;
  - raw bytes, package, and audit hashes;
  - `exportedAt = unknown` drops the unverifiable final bar and writes
    `retrievedAt: null`; a TradingView file name with comma and space works;
  - refusals, each leaving no output or staging directory:
    `ambiguous-timezone`, `time-format-mixed`, `time-unit`,
    `duplicate-timestamp`, `order`, `gap`, `volume-missing`,
    `volume-unavailable`, `incomplete-row`, `header`, `numeric`,
    `interval-mismatch`, `boundary`, `export-time-inconsistent`,
    `exported-at`, `panel-misaligned`, `output-occupied` (caller file kept);
  - `prepare_project_intake` + `create_project` (`ohlcv-factor-lab`,
    single-asset decision-signal request) for both formats;
  - `python -m autoquant.tradingview_csv --json`: exit 0, then exit 2 with
    `tradingview.output-occupied`.
- 2026-11-30 — Public boundary by hand in `D:\tmp\tv-e2e-1` with the ISO
  fixture renamed `BINANCE_BTCUSDT, 60.csv`: module entry exit 0 (320 bars,
  `2026-05-01T01:00:00Z..2026-05-14T08:00:00Z`); `aq workspace init` exit 0;
  `aq project intake ... --template ohlcv-factor-lab` exit 0; `aq validate`
  exit 0; snapshot provider `tradingview-chart-export`, `retrievedAt`
  `2026-05-14T08:20:00+00:00`. The packaging Skill's
  `audit_ohlcv_package.py` on the package: exit 0, 320 rows, spacing 3600 s,
  0 zero-volume rows. Without `--template`, intake defaults to
  `ohlcv-research-desk` and refuses one asset (`dataset.breadth`), as it
  should.
- 2026-11-30 — `uv run python -X utf8 scripts/check_doc_links.py`: exit 0.
  `uv run ruff check` on the new files: exit 0.

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Adapter, fixtures, and tests done; strict intake passes end to
  end. Remaining: index in [[PLANS]], design-document routing, and a CLI or
  Studio projection.

## Completion

Pending.
