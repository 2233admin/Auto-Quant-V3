# Lorentzian KNN temporal factor

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/53
- Related design: [[docs/design/ohlcv-factor-lab]] and
  [[docs/design/caller-owned-factor-outcomes]].

## Outcome

An `ohlcv-factor-lab` candidate computes a causal Lorentzian-distance
k-nearest-neighbour direction score for one asset, exposes its features,
kernel estimate, and filters as declared components, and passes the existing
Factor Judge unchanged.

## Context

The principal asked on 2026-11-30 for parity with the research indicators of
ai-edge.io, excluding its parameter optimizer and Pine runtime. Its central
indicator, Lorentzian Classification, compares the current feature vector
(RSI, WaveTrend, CCI, ADX) with past bars under the distance
`sum(ln(1 + |x_i - y_i|))`, takes a direction vote among the nearest
neighbours, and filters the vote with volatility, regime, ADX, and
Nadaraya-Watson kernel conditions. The upstream repository
`artificial-intelligence-edge/lorentzian-classification` is MIT-licensed and
ships a Python port, so the algorithm can be ported with attribution.

AutoQuant already has the right plug-in point. A candidate exports
`compute_factor(panel)` and optionally `FACTOR_COMPONENTS` with
`compute_factor_components(panel)`. The runtime refuses lookahead with a
prefix-cut audit, refuses nondeterminism, and refuses mutation of the input
panel. Runtime dependencies are pandas, numpy, and exchange-calendars only.

## Scope

### In scope

- A pure numpy/pandas implementation of the features, Lorentzian distance,
  neighbour search, vote, and filters, usable as a candidate `compute_factor`.
- Neighbour search over strictly past bars with labels that are known at the
  decision bar (label horizon `h` means neighbour `j` is eligible only when
  `j + h <= t`). The upstream lookback cap and sampling stride stay as fixed,
  declared constants.
- A causal (endpoint-only) Nadaraya-Watson estimate. The upstream
  repainting variant is excluded because it fails the prefix audit.
- Up to 12 declared components: features, kernel estimate, and filter states,
  all with role `cross-sectional-score` (per-asset values are not
  `timestamp-context`).
- Third-party attribution in [[THIRD_PARTY_NOTICES]].
- One Run on a single crypto pair in `single-asset-temporal` mode.

### Out of scope

- Parameter search over neighbour count, features, or filters. The constants
  are fixed before the first Run. Any variant is a counted trial.
- A new Core model API or project template, unless the components contract
  cannot express a needed output. That would need its own plan.
- Pine Script parsing or execution.

## Acceptance

- [x] On a fixed fixture the factor and components match the upstream Python
      port within `1e-9`, or each difference is explained by a causality fix.
- [x] `evaluate_factor` reports no `factor.lookahead`,
      `factor.components-lookahead`, or `factor.nondeterministic` issue.
- [ ] One BTC hourly Run completes through the Factor Judge with its evidence
      visible in CLI JSON and Studio. CLI JSON verified; Studio not opened.
- [x] Attribution is recorded and the runtime dependency list is unchanged.

## Work

- [x] Port features and distance with unit tests against the upstream port.
- [x] Implement the causal neighbour search, vote, and filters.
- [x] Declare components and prove causality with the prefix audit.
- [x] Run on BTC hourly data (and ETH) from the Binance Spot route.
- [x] Update documentation and attribution.
- [ ] Human decisions below; close the two governed Sessions with a Report;
      check the Runs in Studio; completion audit.

## Findings and decisions

- 2026-11-30 — The upstream license is MIT. Kernel smoothing must be the
  endpoint estimate; the centred smoother leaks future bars.
- 2026-11-30 — Licence. The Python port is MIT (AI Edge, 2026); the Pine
  reference and its libraries keep MPL-2.0 (jdehorty). The port follows the
  MIT Python code; Pine was read only to verify semantics.
- 2026-11-30 — Module placement. The math lives in one self-contained file,
  `examples/lorentzian_knn/candidate.py`, copied unchanged into a Project's
  `factors/candidate.py`. A Factor Lab Study hashes exactly that file as its
  editable source, so a helper module would sit outside Run identity, and a
  Core module would let a Workbench edit silently change a Project's
  candidate. `VARIANT` selects the research variant; every change of it in a
  Session is a counted trial.
- 2026-11-30 — Label semantics (verified, Pine `src[4] < src[0] ? short :
  src[4] > src[0] ? long : neutral`). At array index j the label compares
  `close[j-4]` with `close[j]` and labels a rise `-1`. It is backward-looking
  and known at j, so upstream has no label lookahead and the `j + 4 <= t`
  eligibility rule does not apply to it. The port also implements forward
  labels `sign(close[j+4] - close[j])` with that rule (`label_mode="forward"`);
  the canary uses them.
- 2026-11-30 — Scan semantics. `i % 4 != 0` skips multiples of 4 and scans
  the other three of every four bars; it is not "every fourth bar" as the Pine
  comment says. The threshold only rises within a scan, so the final queue
  holds distant bars: mean within-window distance percentile 0.917 (BTC),
  0.910 (ETH), 0.964 (synthetic). With the inverted label the vote behaves
  like trend following.
- 2026-11-30 — Causality fixes. Upstream predicts only from
  `last_bar_index - 2000` and scans absolute indices `0..1999` (descending
  from `n-2001` when `n > 4000`), so values depend on history length. The
  port scans the latest 2000 bars ending at t and predicts on every bar. ADX
  tick quantisation (`price_scale`) is not applied; display, alert and trade
  statistics code is not ported; ADX, EMA and SMA filters are off by default
  upstream and are not ported.
- 2026-11-30 — Differential test (1e-9). Max absolute difference 0.0 for
  features f1-f5, both kernels, vote, direction, buy/sell and both filters at
  n = 1500 (causal and upstream-window modes) and n = 2600, 4500
  (upstream-window mode). Against TradingView exports shipped upstream,
  upstream-window mode gives 0 mismatches in prediction, direction, buy and
  sell on BTCUSD H1 (2063 bars) and COINBASE BTCUSD 1D (4155 bars); features
  within 2.2e-14, kernel within 5.1e-11 at prices near 60,000. Causal mode
  differs from upstream only after bar 2000: at n = 2600, 2236 of 2600 votes
  differ because upstream emits 0 before bar 599. The upstream-window mode
  fails `evaluate_factor` with `factor.lookahead`; the causal mode passes.
- 2026-11-30 — Label-alignment canary (forward labels, synthetic random
  walk, n = 1200, seeds 1-3, mean rank IC at 4 bars). Exact search: shift 0
  -0.011, shift 1 0.004, shift 2 0.051, shift 4 0.151. `evaluate_factor`
  flags shift 1 in 1/3 seeds, shift 2 in 1/3, shift 4 in 2/3. A dense audit
  over the last 39 bars (n = 800) flags shift 1 in all three seeds (1, 7, 3
  bars) and shift 0 never. Upstream scan: IC unchanged (-0.027 to -0.029) and
  never flagged, because the scan never accepts the most recent bars, so a
  leaked label there is unused.
- 2026-11-30 — Placebo (synthetic). Mean-reverting walk, exact search, n =
  1500: real rank IC at 4 bars 0.27, 0.22, 0.25; causal-shuffle placebo
  0.05, -0.004, 0.01. With the upstream scan the shuffle keeps a long-memory
  base-rate trend and is noisier (-0.07 to 0.19 on strongly trending
  synthetic walks).
- 2026-11-30 — Experiment (a), kernel. Train split only (first 60%, 19,374
  bars). Rank IC of the kernel slope sign at 1/4/12/24 bars: BTC endpoint
  -0.042/-0.044/-0.040/-0.049, centred 0.142/0.326/0.470/0.387, inflation
  +0.18/+0.37/+0.51/+0.44; ETH inflation +0.20/+0.38/+0.50/+0.42. The
  kernel-gated direction is inflated by +0.11 to +0.30. On the first 3,000 BTC
  bars the centred continuous rate fails the prefix audit; the centred slope
  sign passes it (no sign changes near any of the three cuts). Decision:
  endpoint kernel only.
- 2026-11-30 — Experiment (b), search. n = 35,000 synthetic:
  `lorentzian_frame` 4.07 s upstream scan versus 3.85 s exact;
  `evaluate_factor` 32.6 s versus 33.0 s. Real 32,290 bars: 3.24/3.36 s scan,
  3.80/3.16 s exact (BTC/ETH). Agreement: sign 18.1%/17.5% of bars, rank
  correlation of votes -0.653/-0.652. Train rank IC at 4 bars: scan
  -0.041/-0.034, exact +0.046/+0.017. Recommendation: keep the upstream scan
  as the shipped default, because it is the indicator ai-edge.io publishes
  and the port is bit-exact to it; approximating buys no speed, and the
  "approximation" is a different, anti-correlated signal, so the exact vote is
  a separate hypothesis and is only ever run as its own counted trial.
- 2026-11-30 — Data. Binance Spot has no bar closing 2023-03-24T14:00Z (both
  pairs); the V2 package refuses gaps, so the window is
  2023-03-24T15:00Z..2026-11-29T00:00Z, 32,290 bars per asset, not 35,000.
  The 35,000-bar runtime is measured on a synthetic series. One provider
  route only: no accepted second crypto route exists yet
  ([[plans/crypto-exchange-ohlcv-routes]]).
- 2026-11-30 — Harness. Other agents edited `autoquant/` in this checkout
  during the study, which made the first BTC Session stale after two
  Experiments. Research then ran on a frozen Harness (detached worktree of
  `94969b8`, `dirty: false`). The Factor Judge fixes one prediction asset per
  Project and times out at 60 s, so BTC and ETH are separate Projects with one
  asset each; a Judge Run on 32,290 bars takes 47 s.
- 2026-11-30 — Real-data results (Factor Judge, frozen Harness `94969b8`).
  Projects `lorentzian-knn-btc-1h` and `lorentzian-knn-eth-1h`, 32,290 bars
  each, splits 60/20/20, primary horizon 4 bars. Selection used validation
  only; test was read once, after all trials. Rank IC is the Judge's mean
  temporal Spearman IC; t is the Judge's Newey-West HAC t at 4 bars. "Rank
  turnover" is the Judge's `mean_rank_turnover`. Cost columns are an
  Agent-computed proxy (`experiments.py costs`): position = score clipped to
  [-1, 1], held one bar, net return in bps per bar at 0 and 5 bps per side;
  the Judge publishes no cost protocol in temporal mode.

  BTC validation:

  | Variant | Run | IC h1 | IC h4 | IC h12 | IC h24 | IC h48 | t h4 | Rank turnover | Proxy 0 / 5 bps |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | lorentzian-vote | `run-20261130T090032519565Z-8a68dc92fbf6` | -0.020 | -0.022 | -0.018 | -0.012 | -0.006 | -1.18 | 0.119 | 0.35 / -1.07 |
  | exact-knn-vote | `run-20261130T091007705259Z-cb0e8c9b5a3e` | 0.022 | 0.025 | 0.039 | 0.009 | -0.004 | 1.37 | 0.128 | -0.38 / -2.12 |
  | momentum-sign-4 | `run-20261130T090400961547Z-df898acec797` | -0.019 | -0.008 | -0.009 | 0.001 | 0.005 | -0.48 | 0.127 | 0.50 / -2.00 |
  | rsi-threshold | `run-20261130T090440240919Z-d67f57826cdd` | 0.023 | 0.018 | 0.012 | -0.006 | 0.013 | 0.91 | 0.028 | -0.10 / -0.41 |
  | random-feature-knn | `run-20261130T090515650394Z-ae2a686a0151` | 0.010 | 0.032 | 0.012 | -0.010 | 0.001 | 2.15 | 0.231 | 0.27 / -1.17 |
  | shuffle-label-placebo | `run-20261130T090619357855Z-063a14a4085d` | -0.004 | -0.016 | -0.036 | -0.029 | -0.048 | -0.87 | 0.150 | -0.18 / -1.29 |

  ETH validation:

  | Variant | Run | IC h1 | IC h4 | IC h12 | IC h24 | IC h48 | t h4 | Rank turnover | Proxy 0 / 5 bps |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | lorentzian-vote | `run-20261130T091127465253Z-fcb3bf479a59` | -0.023 | -0.013 | 0.011 | 0.027 | 0.020 | -0.71 | 0.117 | 1.01 / -0.35 |
  | exact-knn-vote | `run-20261130T091211795458Z-38560c953db2` | 0.021 | 0.014 | -0.001 | -0.032 | -0.024 | 0.77 | 0.126 | -1.03 / -2.72 |
  | momentum-sign-4 | `run-20261130T091308441178Z-384dff7730e9` | -0.019 | -0.017 | 0.002 | 0.020 | 0.018 | -1.02 | 0.126 | 1.22 / -1.25 |
  | rsi-threshold | `run-20261130T091343752852Z-f6b6efd06019` | 0.019 | 0.005 | -0.034 | -0.049 | 0.012 | 0.26 | 0.029 | -0.26 / -0.61 |
  | random-feature-knn | `run-20261130T091446453101Z-2ecc6276dc62` | 0.015 | 0.035 | 0.003 | 0.024 | 0.024 | 2.33 | 0.231 | 0.44 / -1.07 |
  | shuffle-label-placebo | `run-20261130T091545069513Z-3a795137bcf2` | 0.011 | 0.005 | 0.048 | 0.068 | 0.081 | 0.25 | 0.149 | 0.71 / -0.34 |

  Test, read once (IC h4 and HAC t): BTC lorentzian-vote -0.005 (-0.27),
  exact 0.042 (2.30), momentum -0.042 (-2.52), RSI 0.024 (1.17),
  random-feature 0.015 (0.95), placebo -0.024 (-1.27). ETH lorentzian-vote
  -0.040 (-2.11), exact 0.050 (2.74), momentum -0.049 (-3.04), RSI 0.041
  (2.03), random-feature 0.022 (1.42), placebo -0.008 (-0.47). Test proxy at
  5 bps is negative for every variant on both assets.

  Reading. H1 is not supported: the causal Lorentzian vote has negative
  validation IC at 4 bars on both assets (-0.022 BTC, -0.013 ETH, |t| <= 1.2)
  and negative test IC. H2 is not supported: the vote loses to the RSI
  threshold and to the random-feature KNN on both assets and beats the
  momentum sign only on ETH. The placebo stays near zero (validation t -0.87
  and 0.25) and was REVERT in both Sessions. The validation leader in both
  Sessions is the random-feature KNN, which measures the base rate of
  inverted 4-bar labels across the 2000-bar window rather than any Lorentzian
  similarity; its validation t (2.15, 2.33) is unadjusted for the six trials
  per family. The exact vote, the sign-opposite of the upstream scan, is
  positive on validation and test for both assets; it was not selected on
  validation and any claim for it needs an external holdout. At 5 bps per side
  no variant keeps a positive proxy return. Core trial counts: BTC family
  `tf-fc80e43d68dc9813` 7, ETH family `tf-bc6209ddbbb74ce3` 6.
- 2026-11-30 — BTC exact-knn-vote under the frozen Harness first failed with
  `judge.timeout` at 63.5 s (`run-20261130T090201874192Z-69d6b4589b80`,
  `repair-required`). The scan was restructured to compute distances only for
  eligible bars in a reused buffer (outputs identical to the previous code on
  real BTC data for all five model variants; parity tests unchanged) and the
  retry passed in 55.2 s with the same validation IC as the live-Harness Run
  `run-20261130T085414708021Z-5db03b9bcd48` (0.0251).

## Verification

Run from `D:\projects\Auto-Quant-V3` with the repository `.venv` unless
noted; `FA` is the frozen Harness
`D:\projects\.worktrees\aqv3-lorentzian-harness\.venv\Scripts\aq.exe`.

- `python -X utf8 -m unittest tests.test_lorentzian_knn -v`: exit 0, 11
  tests in 13.0 s (golden parity, upstream-window prefix failure, window
  eligibility, prefix audit past 2000 bars with 10 components, all 8 variants
  through `evaluate_factor`, Pine label expression, one-bar label leak
  flagged, future-label IC inflation, causal shuffle, placebo).
- Scratch `diff_upstream.py --bars 1500|2600|4500`, run with `python -I`
  against `D:\tmp\lc-upstream\ports\python` (commit `6ef4bdcf`): exit 0,
  max abs difference 0.0 in upstream-window mode at all three sizes.
- Scratch `diff_pine.py` on the two upstream TradingView exports: 0
  mismatches in prediction, direction, buy, sell.
- `python -I -X utf8 examples/lorentzian_knn/make_upstream_golden.py
  --upstream D:/tmp/lc-upstream/ports/python --output
  tests/fixtures/lorentzian_knn_upstream_golden.csv`: exit 0, 400 rows.
- `python -X utf8 examples/lorentzian_knn/experiments.py kernel|search
  staging/market-data/lorentzian-knn-{btc,eth}-1h-v1/{BTC,ETH}.csv`: exit 0
  (numbers above).
- `python -X utf8 examples/lorentzian_knn/experiments.py canary`: exit 0.
- `python -X utf8 examples/lorentzian_knn/experiments.py synthetic-runtime`
  (final code): 35,000 bars, `lorentzian_frame` 4.16 s scan / 4.13 s exact,
  `evaluate_factor` 26.9 s / 27.5 s. A Judge Run on 32,290 real bars took
  47.1 s (baseline) and 55.2 s (exact variant).
- `FA session start . --project lorentzian-knn-btc-1h --study
  ohlcv-factor-quality --json` and the ETH equivalent: exit 0, preflight
  passed; five `FA experiment evaluate` calls per Project: exit 0.
- `FA run factor . --project lorentzian-knn-btc-1h --run
  run-20261130T090032519565Z-8a68dc92fbf6 --json`: `ok: true` with
  `factorComponents`, `horizonProfile`, `stability`.
- `python -X utf8 scripts/check_doc_links.py`: exit 0.
- Not run: the full unittest suite and `scripts/check_known_failures.py`
  (other agents were editing `autoquant/` in this checkout); Studio was not
  opened.

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Port, golden fixture, tests and method experiments landed in
  `examples/lorentzian_knn/` and `tests/test_lorentzian_knn.py`; attribution
  in [[THIRD_PARTY_NOTICES]]. BTC and ETH Projects created through the
  Binance route and strict intake; Sessions
  `session-20261130T090119823119Z-534e43855010` (BTC) and
  `session-20261130T091208266091Z-d805816dc76d` (ETH) ran the trial list on
  the frozen Harness. The first BTC Session
  `session-20261130T085330878163Z-58a1b35ad693` went stale (see Findings).
  The two active Sessions are still open: closing them needs a published
  Report (`aq session complete --report`) run on the same frozen Harness.

## Open decisions for the principal

- Ship as an example candidate (current state: `examples/lorentzian_knn/`,
  no template or Core change, copied into a Project by hand) or as a separate
  `ohlcv-factor-lab` variant template (one more template to test and pin;
  needs its own plan per Scope).
- Whether to publish a Report although the vote loses to the baselines:
  publishing records a negative result together with the parity proof; not
  publishing leaves the evidence only in the Runs and this plan.

## Completion

Pending.
