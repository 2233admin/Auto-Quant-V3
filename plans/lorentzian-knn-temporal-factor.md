# Lorentzian KNN temporal factor

- Status: `proposed`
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

- [ ] On a fixed fixture the factor and components match the upstream Python
      port within `1e-9`, or each difference is explained by a causality fix.
- [ ] `evaluate_factor` reports no `factor.lookahead`,
      `factor.components-lookahead`, or `factor.nondeterministic` issue.
- [ ] One BTC hourly Run completes through the Factor Judge with its evidence
      visible in CLI JSON and Studio.
- [ ] Attribution is recorded and the runtime dependency list is unchanged.

## Work

- [ ] Port features and distance with unit tests against the upstream port.
- [ ] Implement the causal neighbour search, vote, and filters.
- [ ] Declare components and prove causality with the prefix audit.
- [ ] Run on BTC hourly data from [[plans/crypto-exchange-ohlcv-routes]].
- [ ] Update documentation and attribution, then audit completion.

## Findings and decisions

- 2026-11-30 — The upstream license is MIT. Kernel smoothing must be the
  endpoint estimate; the centred smoother leaks future bars.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
