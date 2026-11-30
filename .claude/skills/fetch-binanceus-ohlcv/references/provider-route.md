# Binance.US K-line route

## Asset inventory

```json
[
  {
    "symbol": "BTC",
    "providerSymbol": "BTCUSD",
    "venue": "BINANCE-US-SPOT",
    "currency": "USD"
  }
]
```

`providerSymbol` is the exact Binance.US pair; `currency` is its quote asset.
Binance.US also lists `BTCUSDT`; a USDT pair is a different instrument from
the USD pair. `GET /api/v3/exchangeInfo?symbols=["BTCUSD"]` returned status
`TRADING`, base `BTC`, quote `USD` on 2026-11-30.

## Measured K-line contract (2026-11-30)

Endpoint `https://api.binance.us/api/v3/klines`, no key. The response shape is
the Binance Spot shape.

| Property | Observed |
| --- | --- |
| Row | `[openTime ms, open, high, low, close, volume, closeTime ms, quoteVolume, trades, takerBase, takerQuote, ignore]`, prices as strings |
| Order | ascending open time |
| Rows per request | `limit` above 1,000 is silently capped at 1,000 |
| Range | `startTime`/`endTime` filter open times, both inclusive |
| Forming bar | returned whenever its open is in range |
| No-trade bar | present, zero volume and zero trades, OHLC flat at the prior close (54 of 300 BTCUSD minutes on 2026-11-29) |
| Maintenance | 2026-08-31: 03:00 hour truncated at 03:56:00, opens 04:00–12:00 absent |
| Binance Spot outage 2023-03-24 | not shared: Binance.US BTCUSD has every hour |
| Rate headers | `x-mbx-used-weight`, `x-mbx-used-weight-1m`; 2 weight per request; exchangeInfo states 6,000 weight per minute |
| Unknown symbol | HTTP 400 `{"code":-1121,"msg":"Invalid symbol."}` |

These are observations from one dated field trial, not a provider guarantee.
Re-measure when a page, header, or row shape differs.
