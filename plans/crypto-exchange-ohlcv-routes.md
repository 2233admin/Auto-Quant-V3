# Crypto exchange OHLCV routes

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/54
- Related design: [[docs/design/agent-native-market-data-acquisition]].

## Outcome

An Agent can acquire BTC and ETH spot OHLCV at 15m, 1h, 4h, and 1d from two
independent exchange routes, compare them, and package them through strict
intake, following one crypto market reference.

## Context

`acquire-market-ohlcv` requires at least two independently usable routes per
market. Crypto has one: `fetch-binance-ohlcv`, which is Binance Spot hourly
only. No crypto market reference exists. ai-edge.io uses Binance,
Binance.US, and Coinbase, and the Lorentzian factor
([[plans/lorentzian-knn-temporal-factor]]) and the Studio price chart
([[plans/studio-price-signal-chart]]) need trustworthy crypto bars.

## Scope

### In scope

- Extend `fetch-binance-ohlcv` beyond 1h to 15m, 4h, and 1d.
- Add `fetch-coinbase-ohlcv` (public Coinbase Exchange candles) and
  `fetch-binanceus-ohlcv`.
- Add a crypto spot market reference that names the independent pairs and
  states that USDT-quoted and USD-quoted series are different instruments.
  They may be compared for coverage, not numerically.
- Register skill hashes in `autoquant-skills.json` and keep the
  `.agents/skills/` and `.claude/skills/` copies in sync.

### Out of scope

- Live or streaming data, order books, futures, and order placement.
- Any network code in Core.
- ccxt or other new runtime dependencies.

## Acceptance

- [x] BTC and ETH at 1h and 1d are retrieved from two routes, with raw bytes
      and provider audits retained under Workspace staging.
- [x] The packaged dataset passes `package-autoquant-ohlcv` and strict intake.
- [x] `tests/test_workspace_skills.py` passes.
- [x] A field trial is recorded in
      [[docs/market-data-acquisition-field-trials]].

## Work

- [x] Add multi-interval support to the Binance route with tests.
- [x] Add the Coinbase route.
- [x] Add the Binance.US route.
- [x] Write the crypto market reference and register it in the router.
- [x] Run the field trial and update the design document.

## Findings and decisions

- 2026-11-30 — Same-quote numeric comparison: Coinbase `BTC-USD` against
  Binance.US `BTCUSD`. Binance `BTCUSDT` is compared for coverage only.
- 2026-11-30 — Measured provider contracts (raw probes retained under
  `staging/market-data/crypto-route-probes-2026-11-30/`). Binance and
  Binance.US: 1,000 rows per page with a larger `limit` silently capped,
  ascending open-time labels with `closeTime = open + interval - 1 ms`,
  forming last bar returned, zero-trade bars flat at the prior close,
  `x-mbx-used-weight-1m` of 2 per request. Coinbase: newest-first
  `[time, low, high, open, close, volume]`, at most 301 rows per request
  (`(end - start) / granularity` ≤ 300, both ends inclusive), no `4h` or
  `2h` granularity, no-trade candles usually omitted, a 300-second shared
  cache and no rate-limit headers.
- 2026-11-30 — Maintenance truncates a bar: Binance 2023-03-24 12:00 hour
  ended 12:39:41 and Binance.US 2026-08-31 03:00 hour ended 03:56:00, each
  followed by absent hours. Routes verify `closeTime` and fail on such a bar;
  only observed-only requests may pass the explicit, audited
  `--drop-truncated-bars` policy.
- 2026-11-30 — Coinbase halted 2026-05-08: `BTC-USD` omitted five hours while
  `ETH-USD` served five zero-volume flat rows. Both forms are counted, never
  filled.
- 2026-11-30 — Core has no continuous `1d` base, so native daily bars are
  observed-only V5; aligned requests at `15m`/`1h`/`4h` emit V3 (V2 in the
  unchanged Binance hourly default). The default Binance command still writes
  byte-identical output; raw pages are opt-in there with `--retain-raw`.
- 2026-11-30 — The comparison script accepted a numerical USDT-versus-USD
  comparison. It now refuses differing declared currencies outside
  coverage-only mode and reports `relativeDifferenceBps` p50/p99/max.
- 2026-11-30 — Route-pair decision by measurement: Coinbase–Binance.US
  hourly close differences were p50 3.39/4.85 bps, p99 31.6/42.3 bps, max
  70.6/105.6 bps (BTC/ETH); gaps were 5 Coinbase BTC hours and 10 Binance.US
  hours per asset. A Kraken spot check put Coinbase–Kraken at p50 0.8–0.9 bps
  and p99 4–6 bps while Binance.US–Kraken matched Coinbase–Binance.US, so the
  dispersion is Binance.US's. Keep Coinbase–Binance.US as the installed
  numeric pair with a quantile-based tolerance; Coinbase–Kraken is tighter
  but Kraken public OHLC serves only 720 bars.

### Open decision for the human

Which pairs and intervals ship first beyond BTC/ETH `1h`/`1d` (costs are
public requests per asset per year of history, measured page sizes):

1. Stop at BTC/ETH `1h` and `1d` (done). No further cost.
2. Add `15m` for BTC/ETH: 35,040 bars per asset-year, about 117 Coinbase,
   36 Binance.US, and 36 Binance requests per asset; at the trial's observed
   1.45 s per Coinbase request that is about three minutes per asset. `4h`
   costs nothing extra on Coinbase (derived from `1h`) and 3 requests per
   asset-year on each Binance route.
3. Add more USD pairs: about 30 Coinbase plus 9 Binance.US requests per
   asset-year at `1h`. Expect more Binance.US zero-trade placeholders on
   thinner pairs (ETH already had 110 of 8,760 hours).
4. Add a full-history Kraken route as the second numeric USD leg: a new
   Skill on a different endpoint (trades or bulk OHLCVT files), because
   public OHLC returns only the latest 720 bars.

## Verification

- `.venv/Scripts/python.exe -X utf8 -m unittest tests.test_workspace_skills`
  → exit 0, `Ran 45 tests`, OK.
- `.venv/Scripts/python.exe -X utf8 -m unittest tests.test_repository_workspace tests.test_workspace`
  → exit 0, `Ran 22 tests`, OK.
- Legacy byte check: the HEAD `fetch_binance_hourly.py` and the new script
  ran against one fake provider with a frozen clock; `BTC.csv`, `ETH.csv`,
  `dataset-package.json`, and `provider-audit.json` were byte-identical
  (1,416 rows per asset).
- `.venv/Scripts/python.exe -X utf8 scripts/materialize_workspace_skills.py . --replace-generated`
  → 19 Skills; `verify_materialized_workspace_skills('.')` passed with bundle
  `af0ba4e40f3f57fb5550d90cee8a4cb73cc016188f062ccf3f487d3c6bd42b1a`.
- `.venv/Scripts/python.exe -X utf8 scripts/check_doc_links.py` → exit 0.
- Field trial: six provider commands through `run_route_attempt.py`, two
  aligned `1h` failures with `provider-failure.json`, seven successful
  packages plus a `4h` V3 year, all passing `audit_ohlcv_package.py`; strict
  intake and `aq validate` passed for V5 `1h`, V5 `1d`, V2 `1h`, and V3 `4h`
  Projects in a throwaway Workspace. Numbers and hashes are in
  [[docs/market-data-acquisition-field-trials]].
- Not run: the full repository suite and `check_known_failures.py`, because
  another agent was editing Core files in the same checkout.

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Routes, reference, tests, and field trial completed; status
  and the PLANS index entry are left for the plan owner.

## Completion

Pending the plan owner's review; every acceptance item has evidence above.
