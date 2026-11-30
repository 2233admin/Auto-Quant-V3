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

- [ ] BTC and ETH at 1h and 1d are retrieved from two routes, with raw bytes
      and provider audits retained under Workspace staging.
- [ ] The packaged dataset passes `package-autoquant-ohlcv` and strict intake.
- [ ] `tests/test_workspace_skills.py` passes.
- [ ] A field trial is recorded in
      [[docs/market-data-acquisition-field-trials]].

## Work

- [ ] Add multi-interval support to the Binance route with tests.
- [ ] Add the Coinbase route.
- [ ] Add the Binance.US route.
- [ ] Write the crypto market reference and register it in the router.
- [ ] Run the field trial and update the design document.

## Findings and decisions

- 2026-11-30 — Same-quote numeric comparison: Coinbase `BTC-USD` against
  Binance.US `BTCUSD`. Binance `BTCUSDT` is compared for coverage only.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
