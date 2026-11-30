---
name: fetch-binanceus-ohlcv
description: Acquire bounded closed Binance.US Spot public K-lines at 15m, 1h, 4h, or 1d for USD-quoted pairs, preserve every raw page and request receipt, reconcile the UTC bar-close grid, and emit an auditable AutoQuant V3 aligned or V5 observed-only staging package. Use as an independent USD crypto spot route, for example as the same-quote peer of Coinbase Exchange.
---

# Fetch Binance.US OHLCV

Binance.US runs its own order book. Its `BTCUSD` is a different, much thinner
market than Binance Spot `BTCUSDT`: in the 2026-11-30 field trial its median
hourly BTC volume was about 1/735 of Coinbase `BTC-USD`. Treat it as an
independent USD venue, not as a Binance mirror.

## Prepare

1. Read `$acquire-market-ohlcv`, its crypto spot reference, and
   [provider-route.md](references/provider-route.md).
2. Choose the base interval (`15m`, `1h`, `4h`, `1d`), the inclusive first and
   last completed bar closes in UTC on that grid (the last close must not be
   later than retrieval time), and the panel:
   - `aligned` emits V3 continuous and requires every expected bar;
   - `observed-only` emits Factor-only V5 and keeps missing bars absent.
   Native `1d` bars are observed-only.
3. Pass the applicable access/terms understanding explicitly.

## Fetch

```bash
aq-python scripts/fetch_binanceus_klines.py \
  --output <workspace>/staging/market-data/<dataset-id> \
  --assets /absolute/path/assets.json \
  --dataset-id <dataset-id> \
  --start-close 2025-11-30T01:00:00Z \
  --end-close 2026-11-30T00:00:00Z \
  --interval 1h \
  --panel aligned \
  --feature-intervals 4h,1d \
  --terms "caller-authorized research retrieval; Binance.US terms apply"
```

The output directory must be absent or empty. Wrap the command with the
router's `run_route_attempt.py`. The script pages at most 1,000 K-lines,
keeps every raw page under `raw/<symbol>/`, verifies
`closeTime = openTime + interval - 1 ms`, and reconciles the close grid. A
gap in an aligned request, a truncated or off-grid bar, or invalid OHLCV
writes `provider-failure.json` and exits nonzero without a package.

Binance.US maintenance on 2026-08-31 ended the 03:00 hour at 03:56 and omitted
the next nine hours for every pair. The aligned year therefore fails. For an
observed-only request, `--drop-truncated-bars` explicitly removes such a bar
as absent and records its exact provider row; nothing is filled or relabelled.

## Verify and hand off

- Inspect `gridReconciliation`: missing ranges, zero-trade flat placeholder
  rows (110 of 8,760 ETH hours in the trial), and truncated bars dropped.
- Confirm the quote currency is `USD` before any numerical comparison.
- Compare with `$fetch-coinbase-ohlcv` in numerical mode only for matching
  quote currencies; compare with Binance Spot USDT pairs in coverage-only
  mode.
- Invoke `$package-autoquant-ohlcv` and strict Project intake.
- Spot OHLCV carries no order-book, fill, or account authority.
