# Crypto spot

- Name the venue and the exact pair, including its quote asset: Coinbase
  `BTC-USD`, Binance.US `BTCUSD`, and Binance Spot `BTCUSDT` are three
  different markets. Use one canonical research symbol (for example `BTC`)
  across peer packages and keep each provider pair in its own field.
- USDT-quoted and USD-quoted series are different instruments. Compare them
  for coverage only, never numerically. The packaging comparison refuses a
  numerical comparison of common symbols with different declared currencies;
  never relabel `USDT` as `USD` to get past it.
- Crypto trades 24/7 on a UTC grid. Bars are completed bar closes; providers
  label bar opens, so every route adds exactly one interval and verifies the
  grid. Reject the forming last bar: every route refuses a last close later
  than retrieval time.
- Choose the panel before retrieval. Aligned V2/V3 continuous packages need
  every expected bar and support derived higher intervals for Factor,
  Portfolio, and RL. Observed-only V5 keeps gaps absent and is Factor-only.
  AutoQuant has no continuous `1d` base: native daily bars are observed-only;
  derive daily context from an aligned `15m`, `1h`, or `4h` base otherwise.
- Expect provider gaps and placeholders. Binance-family routes emit
  zero-trade bars flat at the prior close and truncate a bar at a maintenance
  halt; Coinbase usually omits no-trade candles but has also served flat
  zero-volume candles during a halt. Count both; never fill or synthesize
  either.
- Spot OHLCV is not order-book, futures, funding, fill, or account evidence.

## Routes

- `$fetch-coinbase-ohlcv`: Coinbase Exchange public candles, USD products,
  `15m`, `1h`, `1d` (no `4h`; derive it from `1h`). Deepest USD book of the
  three; omits no-trade candles; cached for up to 300 seconds.
- `$fetch-binanceus-ohlcv`: Binance.US public K-lines, USD pairs, `15m`,
  `1h`, `4h`, `1d`. Independent USD venue, but thin: Coinbase's median hourly
  volume was 433 (ETH) to 735 (BTC) times larger over the 2026 trial year,
  and ETH had 110 zero-trade placeholder hours.
- `$fetch-binance-ohlcv`: Binance Spot public K-lines, mostly USDT pairs,
  `15m`, `1h`, `4h`, `1d`. Deepest book overall, but USDT-quoted, so it is a
  coverage and freshness peer of the USD routes, not a numerical one.

Coinbase and Binance.US are the installed same-quote pair. In the 2026-11-30
field trial (one year, BTC and ETH) their hourly closes differed by a median
of 3.4 and 4.9 bps, a p99 of 32 and 42 bps, and a maximum of 71 and 106 bps.
A Kraken spot check showed that dispersion comes from Binance.US: Coinbase
and Kraken differed by a median of 0.8 to 0.9 bps. Set any numerical
tolerance from measured quantiles, not from zero, and investigate a breach
before choosing a route. Agreement between two venues is consistency
evidence, not a consolidated price.
