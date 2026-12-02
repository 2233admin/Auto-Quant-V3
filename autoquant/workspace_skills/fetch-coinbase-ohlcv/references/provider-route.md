# Coinbase Exchange candle route

## Asset inventory

```json
[
  {
    "symbol": "BTC",
    "providerSymbol": "BTC-USD",
    "venue": "COINBASE-EXCHANGE",
    "currency": "USD"
  }
]
```

`providerSymbol` is the exact Coinbase product id `BASE-QUOTE`; the script
rejects an inventory whose `currency` differs from the product's quote.
`GET /products/BTC-USD` returned `status: online`, base `BTC`, quote `USD` on
2026-11-30.

## Measured candle contract (2026-11-30)

Endpoint `https://api.exchange.coinbase.com/products/{product}/candles`, no
key.

| Property | Observed |
| --- | --- |
| Row | `[time s, low, high, open, close, volume]`, JSON numbers; note low/high precede open/close |
| Time | bucket start, Unix seconds, UTC grid |
| Order | newest first |
| Granularity | 60, 300, 900, 3600, 21600, 86400 seconds accepted; 7200 and 14400 (`4h`) return HTTP 400 `Unsupported granularity` |
| Rows per request | `(end - start) / granularity` may be at most 300; both ends inclusive, so one request returns at most 301 rows; without `start`/`end` it returns the latest 350 |
| Too-wide range | HTTP 400 `granularity too small for the requested time range. Count of aggregations requested exceeds 300` |
| Forming bar | the current bucket is returned |
| No-trade bucket | usually omitted (BTC-GBP 1m on 2026-11-29: 133 of 301 buckets) |
| Halt 2026-05-08 | `BTC-USD` opens 02:00–06:00 omitted; `ETH-USD` five zero-volume rows flat at 2282.42 |
| Caching | `Cache-Control: public, max-age=300`, `cf-cache-status`, `Age`; no rate-limit headers |
| Unknown product | HTTP 404 `{"message":"NotFound"}` |

A cached response can be up to 300 seconds older than its `Date`; the
script treats `Date - Age` as the generation time and rejects a page whose
last bar closed after it. These are observations from one dated field trial,
not a provider guarantee. Re-measure when a page, header, or row shape
differs.
