---
name: fetch-binance-ohlcv
description: Acquire bounded closed paginated Binance Spot public K-lines at 15m, 1h, 4h, or 1d, preserve exact request, raw-page and file hashes, reconcile the UTC bar-close grid, and emit an auditable AutoQuant V2/V3 aligned or V5 observed-only staging package. Use for USDT-quoted crypto spot OHLCV research when Binance Spot is an authorized provider route.
---

# Fetch Binance OHLCV

Use the public Spot K-line route for bounded research input. Keep provider
instrument identity, quote asset, access terms, and venue claims explicit.
Binance Spot pairs are mostly USDT-quoted; a USDT series is a different
instrument from a USD series and is compared with USD routes for coverage
only.

## Prepare

1. Read `$acquire-market-ohlcv`, its crypto spot reference, and
   [assets-format.md](references/assets-format.md).
2. Choose the base interval (`15m`, `1h`, `4h`, `1d`) and the inclusive first
   and last completed bar-close timestamps in UTC, on that interval's grid.
   The last close must not be later than the retrieval time.
3. Choose the panel: `aligned` needs every expected bar and derives the exact
   higher feature intervals AutoQuant should compute; `observed-only` keeps
   missing bars absent and emits Factor-only V5. Native `1d` bars are
   observed-only, because AutoQuant has no continuous `1d` base; derive daily
   context from an aligned `15m`/`1h`/`4h` base instead when a Portfolio or RL
   Study needs it.
4. Pass the applicable access/terms understanding explicitly.

## Fetch

The default mode is the original hourly V2 package:

```bash
aq-python scripts/fetch_binance_hourly.py \
  --output <workspace>/staging/market-data/<dataset-id> \
  --assets /absolute/path/assets.json \
  --dataset-id <dataset-id> \
  --start-close 2025-01-01T01:00:00Z \
  --end-close 2026-01-01T00:00:00Z \
  --feature-intervals 3h,4h,6h,12h,1d \
  --retain-raw \
  --terms "caller-authorized research retrieval; Binance terms apply"
```

Without `--retain-raw` this mode writes byte-for-byte the same package, CSVs
and audit as before; pass it to keep every raw page. Other modes always keep
raw pages:

```bash
# aligned V3 with a 15m or 4h base
aq-python scripts/fetch_binance_hourly.py ... --interval 15m \
  --panel aligned --feature-intervals 1h,4h,1d
# observed-only V5, including native daily bars
aq-python scripts/fetch_binance_hourly.py ... --interval 1d --panel observed-only
```

The output directory must be absent or empty. The script requests at most
1,000 K-lines per page (Binance silently caps larger limits), converts each
open time to a bar close, verifies `closeTime = openTime + interval - 1 ms`,
de-duplicates, and reconciles the expected close grid. Any gap in an aligned
request, an off-grid or out-of-contract row, or invalid OHLCV writes
`provider-failure.json` with the raw pages and exits nonzero without a
package. Wrap it with the router's `run_route_attempt.py`.

A maintenance halt can end a K-line early (2023-03-24: the 12:00 hour closed
at 12:39:41 with zero trades and the 13:00 hour is absent). Such a bar always
fails an aligned request. For an observed-only request only, the explicit
`--drop-truncated-bars` policy removes it as an absent observation and
records its exact provider row in the audit; it never repairs or relabels a
bar.

## Verify and hand off

- Inspect `provider-audit.json`: request window, every page receipt with
  `x-mbx-used-weight-1m`, raw hashes, `gridReconciliation` (expected, actual,
  missing ranges, zero-trade flat placeholder rows, truncated bars dropped),
  and CSV hashes.
- Zero-trade rows are provider placeholders flat at the prior close, not
  trades. They are kept and counted; decide explicitly whether the research
  treats them as observations.
- Confirm every provider symbol and quote currency.
- Invoke `$package-autoquant-ohlcv` and strict Project intake.
- Do not infer order-book liquidity, futures funding, margin, fill, Broker, or
  account authority from Spot OHLCV.
