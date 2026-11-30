---
name: fetch-coinbase-ohlcv
description: Acquire bounded closed Coinbase Exchange public candles at 15m, 1h, or 1d for USD-quoted products, map the newest-first [time, low, high, open, close, volume] rows to ascending bar closes, keep omitted no-trade candles absent, guard against cached forming bars, preserve every raw page, and emit an auditable AutoQuant V3 aligned or V5 observed-only staging package. Use as an independent USD crypto spot route.
---

# Fetch Coinbase OHLCV

Use the public Coinbase Exchange candles endpoint for bounded research input.
It needs no key. It is not the Advanced Trade API and carries no account
authority.

## Prepare

1. Read `$acquire-market-ohlcv`, its crypto spot reference, and
   [provider-route.md](references/provider-route.md).
2. Choose the base interval: `15m`, `1h`, or `1d`. Coinbase has no `4h`
   granularity; request an aligned `1h` base with a `4h` feature interval.
3. Choose inclusive first and last completed bar closes in UTC on that grid.
   The last close must not be later than retrieval time; the endpoint is
   cached (`Cache-Control: public, max-age=300`), so also allow five minutes
   after the last close.
4. Choose the panel. `aligned` emits V3 continuous and fails on any omitted
   candle. `observed-only` emits Factor-only V5 and keeps omitted candles
   absent. Native `1d` bars are observed-only.
5. Pass the applicable access/terms understanding explicitly.

## Fetch

```bash
aq-python scripts/fetch_coinbase_candles.py \
  --output <workspace>/staging/market-data/<dataset-id> \
  --assets /absolute/path/assets.json \
  --dataset-id <dataset-id> \
  --start-close 2025-11-30T01:00:00Z \
  --end-close 2026-11-30T00:00:00Z \
  --interval 1h \
  --panel observed-only \
  --terms "caller-authorized research retrieval; Coinbase Exchange terms apply"
```

The output directory must be absent or empty. Wrap the command with the
router's `run_route_attempt.py`. The script requests fixed inclusive windows
of 300 candles about three times per second, keeps every raw page under
`raw/<symbol>/`, re-sorts rows ascending, maps bucket starts to closes, and
reconciles the close grid. It records each response's `Date` and `Age`
headers and fails when a cached response was generated before the window's
last bar closed. Omitted candles fail an aligned request; off-grid or
out-of-window rows, invalid OHLCV, or a cached forming bar fail any request.
A failure writes `provider-failure.json` and exits nonzero without a package.

## Verify and hand off

- Inspect `gridReconciliation`: expected versus actual bars, missing ranges,
  zero-volume flat placeholder rows, and every page receipt.
- Coinbase normally omits no-trade candles, but during the 2026-05-08 halt it
  omitted five `BTC-USD` hours while serving five zero-volume `ETH-USD` hours
  flat at the prior close. Report both forms; never fill either.
- Compare numerically only with another USD-quoted package (for example
  `$fetch-binanceus-ohlcv`); compare with USDT-quoted Binance Spot in
  coverage-only mode.
- Invoke `$package-autoquant-ohlcv` and strict Project intake.
