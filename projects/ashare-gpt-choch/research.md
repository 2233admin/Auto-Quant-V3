# OHLCV Factor Lab

## Research brief and clarification

Before downloading data, editing `factors/candidate.py`, or running an
evaluation, rewrite the incoming assignment in this file as a bounded English
research brief. Make the decision to support, question, motivation, universe,
horizon, evidence, material constraints, evaluation meaning, expected
deliverable, assumptions, open questions, and proposed route explicit.

Use researcher judgment for factor design and diagnostics, but do not invent
caller-owned intent. If an ambiguity could materially change the research,
record it here and ask the delegating Agent or user. Repeat until the question
is falsifiable and safe to bind into fixed Study authority. The caller may use
any language; English is the internal working language of the AutoQuant desk.

This Project is a self-contained construction site for causal, vectorized
factor research on local OHLCV data. This Project was transactionally constructed from a caller-supplied, content-locked
daily OHLCV snapshot. Provider, calendar, and price-adjustment metadata are
disclosed claims, not authenticated by AutoQuant.

## Workbench contract

- The Agent edits only `factors/candidate.py`.
- The fixed Study is `ohlcv-factor-quality`.
- `strategies/factor-claim.json` binds the prediction outcome. New delegated
  requests should state `factorPolicy.outcome` as `forward-return` or
  `forward-realized-volatility`; historical omission means forward return.
- `strategies/factor-population.json` fixes prediction versus context assets
  and grants Factor evaluation only. This standalone Lab does not create a
  Portfolio Mandate or position-construction authority.
- The fixed Judge reads the immutable Horizon Mandate and computes
  purge-aware primary/diagnostic outcome panels, chronological splits,
  HAC/decay/tertile/style/stability diagnostics, a train-selected
  style-neutral qualification funnel, optional candidate-declared component
  quality/redundancy/fixed-blend ablation, and the causality audit.
- Dataset bytes under `data/ohlcv/**` participate in Study and Run identity.
- A V4 intake may supply an observed-only ragged daily panel. Missing and
  pre-listing asset/timestamp rows remain absent; the Run and Factor Explorer
  expose input, finite-factor, and forward-target-pair availability.
- A V5 intake may supply one close-time-aware observed base-bar panel through
  `1d`, potentially with mixed asset classes, and with
  exactly one `factorPolicy.predictionAssets` temporal target. Market closures stay absent;
  target horizons and purge boundaries advance only on that asset's observed
  completed bars. Context-only assets never contribute target observations.
  Candidate code must explicitly backward-as-of any asynchronous context and
  may use only rows whose close timestamp is no later than the target close.
- A `known-style-validation` intake seeds `factors/candidate.py` from the exact
  requested style before Study identity is created. Inspect it, but do not
  replace it with the generic exploratory baseline.
- A `decision-signal` intake is appropriate for an allocation, ranking, or
  timing question that needs robust raw predictive evidence without claiming
  novelty. Style overlap remains required disclosure.
- `forward-realized-volatility` means the unannualized square root of summed
  squared close-to-close log returns over the next fixed `h` observed base
  bars. A higher factor predicts higher future risk. It is Factor-only and
  grants no expected-return, target-weight, Portfolio, RL, or trading meaning.
- Every candidate is evaluated through `aq experiment evaluate`; never call the
  Judge directly or optimize against the test target outside that contract.
- Quantitative evidence describes historical behavior. It is not an order,
  Broker integration, or live-trading instruction.

Successful declaring Runs include a complete JSON tear sheet plus exact daily
IC/regime, quantile-outcome, observed-input availability,
candidate/style/residual/blend qualification, and candidate-declared component
artifacts.
Use `aq run factor --run <id> --json` and Studio for the verified summary; read
artifacts when a conclusion depends on a specific date or slice.

## First commands

For a real incoming assignment, this scaffold candidate only demonstrates the
API. Do not execute it as the caller's baseline. Complete this brief and
intake, inspect the contract, author the first predeclared caller-relevant
candidate before any evaluation, and let `session start` create or reuse its
baseline Run. On a fresh candidate it runs the fixed fast preflight first; a
failure creates no Run or Session, while a pass only permits the complete
baseline and grants no selection authority. Do not run `session check` until a
later worktree edit. Once any Run's test audit is visible, a later source edit
cannot be described as test-blind and requires fresh external holdout evidence
for a new production-grade claim.

```bash
aq orient . --json
aq study inspect . --study ohlcv-factor-quality --json
aq session start . --study ohlcv-factor-quality --request request.json --json
```

## External dataset authority

- Dataset: `ashare200-vipday-2016-2020@1`
- Research universe: 000002.SZ, 000049.SZ, 000166.SZ, 000419.SZ, 000543.SZ, 000595.SZ, 000628.SZ, 000669.SZ, 000727.SZ, 000733.SZ, 000750.SZ, 000799.SZ, 000826.SZ, 000909.SZ, 000935.SZ, 000948.SZ, 002021.SZ, 002037.SZ, 002060.SZ, 002076.SZ, 002078.SZ, 002096.SZ, 002130.SZ, 002133.SZ, 002144.SZ, 002152.SZ, 002156.SZ, 002165.SZ, 002188.SZ, 002232.SZ, 002243.SZ, 002261.SZ, 002264.SZ, 002278.SZ, 002350.SZ, 002364.SZ, 002376.SZ, 002377.SZ, 002378.SZ, 002431.SZ, 002450.SZ, 002463.SZ, 002470.SZ, 002473.SZ, 002501.SZ, 002505.SZ, 002507.SZ, 002516.SZ, 002520.SZ, 002529.SZ, 002546.SZ, 002551.SZ, 002553.SZ, 002555.SZ, 002579.SZ, 002583.SZ, 002588.SZ, 002595.SZ, 002685.SZ, 002711.SZ, 002730.SZ, 002740.SZ, 002752.SZ, 002761.SZ, 002763.SZ, 002780.SZ, 002817.SZ, 002823.SZ, 002829.SZ, 002885.SZ, 002923.SZ, 002932.SZ, 002943.SZ, 002948.SZ, 300011.SZ, 300017.SZ, 300020.SZ, 300035.SZ, 300042.SZ, 300055.SZ, 300059.SZ, 300080.SZ, 300097.SZ, 300108.SZ, 300128.SZ, 300145.SZ, 300159.SZ, 300184.SZ, 300200.SZ, 300205.SZ, 300221.SZ, 300253.SZ, 300270.SZ, 300273.SZ, 300306.SZ, 300385.SZ, 300394.SZ, 300403.SZ, 300416.SZ, 300426.SZ, 300434.SZ, 300461.SZ, 300480.SZ, 300509.SZ, 300546.SZ, 300559.SZ, 300578.SZ, 300583.SZ, 300589.SZ, 300602.SZ, 300622.SZ, 300653.SZ, 300658.SZ, 300663.SZ, 300672.SZ, 300735.SZ, 300762.SZ, 300768.SZ, 600035.SH, 600059.SH, 600128.SH, 600172.SH, 600202.SH, 600209.SH, 600233.SH, 600240.SH, 600247.SH, 600261.SH, 600320.SH, 600321.SH, 600382.SH, 600397.SH, 600403.SH, 600418.SH, 600468.SH, 600470.SH, 600475.SH, 600486.SH, 600499.SH, 600501.SH, 600508.SH, 600523.SH, 600530.SH, 600537.SH, 600609.SH, 600615.SH, 600622.SH, 600652.SH, 600663.SH, 600703.SH, 600708.SH, 600732.SH, 600748.SH, 600803.SH, 600804.SH, 600824.SH, 600835.SH, 600845.SH, 600848.SH, 600876.SH, 600879.SH, 600900.SH, 600959.SH, 600967.SH, 601007.SH, 601229.SH, 601336.SH, 601699.SH, 601890.SH, 603007.SH, 603023.SH, 603027.SH, 603032.SH, 603035.SH, 603076.SH, 603078.SH, 603089.SH, 603167.SH, 603192.SH, 603220.SH, 603226.SH, 603239.SH, 603301.SH, 603359.SH, 603399.SH, 603533.SH, 603567.SH, 603600.SH, 603617.SH, 603679.SH, 603728.SH, 603779.SH, 603808.SH, 603856.SH, 603871.SH, 603887.SH, 603922.SH, 603938.SH, 603939.SH, 603963.SH
- Coverage: `2016-01-04` through `2020-12-31`
- Provider claim(s): `vipday parquet (local katana-lab scratchpad)`
- Adjustment claim: `raw`

The Study hashes canonical Project-local bytes. Do not add newer rows or replace the
snapshot during one Session; create a new intake/Study identity for a fresh holdout.
