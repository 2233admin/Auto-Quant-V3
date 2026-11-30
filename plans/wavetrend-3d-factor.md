# WaveTrend 3D factor

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/59
- Related design: [[docs/design/ohlcv-factor-lab]],
  [[docs/design/panel-native-factor-api]], and
  [[docs/design/caller-owned-factor-outcomes]].

## Outcome

An `ohlcv-factor-lab` candidate computes the WaveTrend 3D (WT3D) oscillators
for each asset from causal OHLCV history. It exposes the three oscillators,
the kernel estimates, the overbought/oversold zone, and the crossover and
divergence states as declared components. It matches a bar-by-bar
reimplementation of the upstream Pine logic within `1e-9` and passes the
Factor runtime's prefix-cut and determinism audits.

## Context

The principal asked on 2026-11-30 for parity with the research indicators of
ai-edge.io (issue #59). WaveTrend 3D is jdehorty's redesign of the WaveTrend
oscillator. It replaces chained EMAs with:

1. the price derivative `src - src[2]`, divided by its 50-bar quadratic mean;
2. a `tanh` squashing to `(-1, 1)`;
3. an Ehlers dual-pole filter at three scaled lookbacks (fast, normal, slow).

The slow line is smoothed again by two endpoint Gaussian kernels. Crossovers
of the fast and normal lines, filtered by the kernel trend and a wave-size
rule, mark possible divergence "trigger waves".

AutoQuant already has the plug-in point used by
[[plans/lorentzian-knn-temporal-factor]]: a candidate exports
`compute_factor(panel)` and optionally `FACTOR_COMPONENTS` with
`compute_factor_components(panel)`. The runtime rejects lookahead with a
prefix-cut audit and rejects nondeterminism and input mutation. Runtime
dependencies stay pandas, numpy, and exchange-calendars.

## Scope

### In scope

- `examples/wavetrend_3d/candidate.py`: a pure numpy/pandas port, one
  self-contained file that can be copied to a Project's
  `factors/candidate.py`. It keeps the upstream default inputs as fixed
  constants.
- `examples/wavetrend_3d/pine_reference.py`: an independent bar-by-bar
  reimplementation of the Pine semantics (`na`, `nz`, division by zero,
  `math.sum`, `ta.crossover`, `ta.valuewhen`, `ta.barssince`, and the kernel
  loop), used only by tests and the evaluation script.
- 12 components with role `cross-sectional-score`.
- `examples/wavetrend_3d/evaluate.py`: a bounded rank-IC comparison on BTC
  hourly data against the momentum-sign and RSI-threshold baselines, with
  every evaluated variant counted.
- MPL-2.0 attribution in [[THIRD_PARTY_NOTICES]].

### Out of scope

- Parameter search over lengths, smoothing factors, kernel windows, or
  thresholds. Any change is a new counted trial.
- The Pine multi-timeframe `timeframe=""` mode, mirror mode, EMA and
  center-of-gravity pre-smoothing (all off by default), the oscillator
  separation offset (display only), colours, and gradients.
- A Factor Judge Run, Session, or Report in a Project. That needs a research
  brief and request and is a separate assignment.
- Pine Script parsing or execution.

## Acceptance

- [x] The upstream license is identified from the source header and the
      attribution is recorded.
- [x] On fixed fixtures every component and the factor match the bar-by-bar
      Pine reference within `1e-9`, with identical missing-value masks.
- [x] `evaluate_factor` reports no `factor.lookahead`,
      `factor.components-lookahead`, or `factor.nondeterministic` issue.
- [x] BTC hourly rank-IC by horizon is reported for the predeclared primary
      variant and both baselines, with the trial count.
- [ ] A BTC hourly Run through the Factor Judge, visible in CLI JSON and
      Studio (deferred; see Scope).

## Work

- [x] Fetch the upstream Pine sources into `D:\tmp\wt3d-upstream` and
      determine the license.
- [x] Port the oscillators, kernels, and signal states.
- [x] Write the independent bar-by-bar Pine reference and differential tests.
- [x] Prove causality and determinism with the runtime audit.
- [x] Evaluate on BTC hourly data against the baselines.
- [x] Record attribution.
- [ ] Index this plan in [[PLANS]] (parent).

## Findings and decisions

- 2026-11-30 — License. The TradingView script "WaveTrend 3D"
  (`PUB;ebb205ff839a4131b8bb2520d4bdd08f`, Pine v5, published 2023-02-19)
  starts with "This source code is subject to the terms of the Mozilla
  Public License 2.0" and "© jdehorty". Its kernel library
  `jdehorty/KernelFunctions/2` (`PUB;29ad3e11fa7447d3bb82247b5e09288c`)
  carries the same header. SHA-256 of the fetched sources:
  `52efa774f06eda088e6feaf77bbab8a2ce80597e8ca6fba1b5564e2a574641aa`
  (WaveTrend 3D) and
  `789b9405059a1ef3d306b18fe78b948344334559bcd56881b8f86caa31c90fce`
  (KernelFunctions v2). MPL-2.0 is file-level copyleft, so the port is
  allowed. The two ported files carry the MPL-2.0 notice and stay under
  MPL-2.0; the rest of the repository is unaffected. The only Python port
  found on GitHub (`artnaz/wavetrend-3d`) is GPL-3.0. It was not read or
  used.
- 2026-11-30 — Pine semantics that the port keeps. `math.sum` is `na` until
  50 values exist and while any window value is `na`. `nz()` then turns it
  into `0`, so the quadratic mean is `0` and `derivative / 0` is `na`; the
  first finite oscillator value is at bar 51. The dual-pole filter restarts
  from zero state after `na`. `KernelFunctions.gaussian` loops
  `i = 0 .. size + startAtBar` where `size = array.size(array.from(src)) = 1`,
  so `gaussian(x, 6, 6)` averages 8 bars and `gaussian(x, 3, 2)` 4 bars. Both
  are endpoint estimates and causal. `ta.crossover(a, b)` is
  `a > b and a[1] <= b[1]`. `ta.valuewhen(..., 1)` is the second most recent
  occurrence, counting the current bar.
- 2026-11-30 — The `na` rule for `math.sum` over a window that contains `na`
  follows the PineWASM runtime notes (marked there as an assumption). It
  changes only the warm-up. No TradingView-produced WT3D values were
  available, so parity is against the independent Pine reference, not
  against a TradingView export.
- 2026-11-30 — Exclusions for causality. Signal markers are stamped on the
  bar where they are computed; the upstream `offset=-1` only draws them one
  bar back. The higher-timeframe mode repaints on unconfirmed bars and is not
  ported.
- 2026-11-30 — Predeclared before evaluation: the primary variant
  `wt3d-normal` is the normal-speed oscillator `seriesNormal` (higher means
  more bullish normalized momentum). Baselines use the same definitions as
  the Lorentzian plan: `momentum-sign-4` is `sign(close - close[4])`;
  `rsi-threshold` is `+1` when Wilder RSI(14) < 30, `-1` when > 70, else `0`.
  Trials counted: 3. The 12 component ICs are diagnostics only and select
  nothing.
- 2026-11-30 — Component orientation. `wt3d_zone` is contrarian: `+2`/`+1`
  below `-0.75`/`-0.5`, `-1`/`-2` above `0.5`/`0.75`, else `0`. Event
  components are `+1` bullish, `-1` bearish, `0` none, and missing while the
  oscillators warm up. `wt3d_kernel_gap = yhat0 - seriesSlow`; upstream calls
  a positive gap a bullish kernel trend.

## Verification

- 2026-11-30 — `uv run python -X utf8 -m unittest tests.test_wavetrend_3d -v`:
  8 tests, exit 0. Covered: parity on a 1500-bar random walk and on a
  trend/chop/flat/crash fixture (all 12 components, identical missing masks,
  max |diff| about `2e-15`, tolerance `1e-9`); filter restart after a
  zero quadratic mean (bars 601-609 missing, 610 finite); unit DC gain;
  kernel windows of 8 and 4 bars; `evaluate_factor` on a two-asset panel
  for all 3 variants (3 prefix cuts each, deterministic, 12 components);
  panel components equal the per-asset reference; a centred-kernel variant is
  rejected with `factor.lookahead`; baseline definitions.
- 2026-11-30 — BTC hourly evaluation, exit 0:
  `uv run python -X utf8 examples/wavetrend_3d/evaluate.py --data
  D:/tmp/wt3d-eval/BTC.csv --asset BTC --output D:/tmp/wt3d-eval/btc-1h.json`.
  Data: a frozen copy of the Workspace-staged
  `staging/market-data/crypto-binance-1h-aligned-v1/BTC.csv` (Binance spot
  BTC/USDT, raw, 8760 bars, 2025-11-30T01:00Z to 2026-11-30T00:00Z, SHA-256
  `7f65f125e08746d36073c4dd9f4f5ce801765aa71f675cec0aae0c470384cd76`).
  Splits 60/20/20: train to 2026-07-07T00:00Z (5256 bars), validation to
  2026-09-18T00:00Z (1752), test to 2026-11-30T00:00Z (1752); targets that
  cross a boundary are purged. Pine reference parity on this data:
  max |diff| `3.0e-15`, masks equal. Counted trials: 3.

  | Variant | h | Train IC | Validation IC | Validation HAC t | Test IC | Test HAC t |
  | --- | ---: | ---: | ---: | ---: | ---: | ---: |
  | wt3d-normal | 1 | -0.0419 | -0.0335 | -1.38 | -0.0110 | -0.44 |
  | wt3d-normal | 5 | -0.0482 | -0.0411 | -0.96 | -0.0228 | -0.52 |
  | wt3d-normal | 10 | -0.0100 | -0.0056 | -0.10 | -0.0390 | -0.71 |
  | wt3d-normal | 24 | +0.0134 | -0.0003 | -0.01 | -0.0638 | -0.97 |
  | momentum-sign-4 | 1 | -0.0193 | -0.0055 | -0.24 | -0.0181 | -0.79 |
  | momentum-sign-4 | 5 | -0.0342 | -0.0350 | -1.12 | -0.0204 | -0.60 |
  | momentum-sign-4 | 10 | -0.0350 | -0.0179 | -0.51 | -0.0126 | -0.34 |
  | momentum-sign-4 | 24 | -0.0037 | +0.0161 | +0.47 | -0.0305 | -0.72 |
  | rsi-threshold | 1 | +0.0345 | +0.0065 | +0.24 | +0.0210 | +0.77 |
  | rsi-threshold | 5 | +0.0344 | -0.0160 | -0.36 | +0.0331 | +0.74 |
  | rsi-threshold | 10 | +0.0193 | -0.0270 | -0.42 | -0.0186 | -0.34 |
  | rsi-threshold | 24 | +0.0056 | -0.0344 | -0.37 | +0.0164 | +0.22 |

  Reading: the normal oscillator has a negative sign at 1-5 hours (short-term
  reversal of normalized momentum) in train and validation. No |HAC t| reaches
  1.5 in validation or test for any variant, so none of the three separates
  from noise on this year of data. The component diagnostics
  (48 validation looks, not selection) are largest for the slow kernel at
  24 hours (`wt3d_kernel_trend` -0.19, `wt3d_kernel_signal` -0.16,
  `wt3d_slow` -0.15). They are untested candidates for a later counted trial,
  not findings.
- 2026-11-30 — `uv run python -X utf8 scripts/check_doc_links.py`: exit 0,
  4356 links resolve. `uv run ruff check` on the new files: exit 0.

## Progress log

- 2026-11-30 — Plan created; upstream license confirmed as MPL-2.0.
- 2026-11-30 — Port, Pine reference, tests, BTC evaluation, and attribution
  done. Remaining: index in [[PLANS]] and an optional Factor Judge Run.

## Completion

Pending.
