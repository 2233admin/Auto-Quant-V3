# Binance asset inventory

Provide:

```json
[
  {
    "symbol": "BTC",
    "providerSymbol": "BTCUSDT",
    "venue": "BINANCE-SPOT",
    "currency": "USDT"
  }
]
```

`symbol` is the AutoQuant research identifier. `providerSymbol` is the exact
Binance Spot pair. Keep quote currency and venue explicit. Do not use a Spot
pair as a futures, perpetual, index, or executable-account proxy.

`currency` must be the pair's quote asset. `USDT` is a stablecoin quote, not
`USD`; never relabel it to make a numerical comparison with a USD route
possible.

## Measured K-line contract (2026-11-30)

Endpoint `https://data-api.binance.vision/api/v3/klines`, no key.

| Property | Observed |
| --- | --- |
| Row | `[openTime ms, open, high, low, close, volume, closeTime ms, quoteVolume, trades, takerBase, takerQuote, ignore]`, prices as strings |
| Order | ascending open time |
| Rows per request | default 500; `limit` above 1,000 is silently capped at 1,000 |
| Range | `startTime`/`endTime` filter open times, both inclusive; a mid-bar `startTime` starts at the next open |
| Intervals used | `15m`, `1h`, `4h`, `1d` (UTC); an unknown interval returns HTTP 400 `-1120` |
| Forming bar | returned whenever its open is in range; `closeTime` is in the future |
| No-trade bar | present, zero volume and zero trades, OHLC flat at the prior close |
| Maintenance | truncated bar (early `closeTime`) then absent bars |
| Rate headers | `x-mbx-used-weight`, `x-mbx-used-weight-1m`; 2 weight per request |
| Unknown symbol | HTTP 400 `{"code":-1121,"msg":"Invalid symbol."}` |
