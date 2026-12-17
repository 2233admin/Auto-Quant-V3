# Mine a causal OHLCV factor

## Research question

Can one causal transformation of ordinary OHLCV history produce stable
information about the caller-bound future outcome across the fixed
prediction-eligible universe and both held-out chronological periods?

## Editable API

Edit only `factors/candidate.py` and preserve:

```python
def compute_factor(panel: pandas.DataFrame) -> pandas.Series:
    ...
```

`panel` is the observed Study universe in long form, with one row per available
`asset`/`timestamp` and base plus available completed higher-interval OHLCV.
The complete research universe remains available for causal cross-asset
features. The fixed Judge, not candidate code, selects target observations:
`decision-signal` evaluates caller-owned `factorPolicy.predictionAssets`, while
`novel-factor` and `known-style-validation` evaluate the complete research
universe. Core freezes that evaluation-only authority in
`strategies/factor-population.json`; this Factor Lab has no Portfolio Mandate.
Inspect `predictionUniverse.evaluationMode` in Factor diagnostics.
A decision signal with exactly one eligible asset uses within-split temporal
Spearman/Pearson evidence for that asset. Exactly two eligible assets use
within-split temporal evidence between the first-minus-second factor contrast
and matching forward-return contrast. A later Portfolio lane must separately
prove a symmetric two-sided dollar-neutral Mandate before monetization. Four
or more eligible assets use the cross-sectional contract. Three require
explicit caller-owned relative-basket contrast weights. No mode may borrow
context-only target observations.
The fixed Factor Claim also binds `outcome`. `forward-return` uses the simple
close-to-close return from signal close `t` to `t+h`. `forward-realized-
volatility` uses the unannualized square root of summed squared close-to-close
log returns over the next `h` observed base bars. The latter supports one
temporal prediction asset or at least four cross-sectional assets, and a
higher score means higher predicted risk—not positive expected return. It has
no Portfolio or RL admission path. Do not invert, monetize, or relabel it.
Aligned inputs are rectangular; V4 daily and V5 observed-bar input is ragged and
does not invent, fill, or globally intersect missing/pre-listing/closed-market
rows. V5 temporal targets, split boundaries, and purge counts follow the one
prediction asset's observed bars, not context-only union timestamps.
For asynchronous V5 context, explicitly use a backward as-of operation and
accept only source rows whose completed timestamp is at or before the target
row. Core never fills an absent context observation or aligns civil dates.
Use ordinary `groupby("asset")` for rolling time-series features and
`groupby("timestamp")` for contemporaneous cross-sectional context. The
returned Series must align exactly with the input index. Missing warm-up values
are allowed. Future timestamps, centered windows, negative shifts, global
full-sample normalization, external data, and mutation of the input are not.

Missing input is not the same state as an observed false condition or a neutral
score. When the candidate branches on a required regime, filter, denominator,
or other component, preserve `NaN` until that input exists unless the Research
Request explicitly predeclares a different missing-data policy. In particular,
`Series.where(condition, other=0)` treats an unavailable/`NaN` predicate as
false; mask the unavailable predicate separately before returning the factor.
Reconcile final-factor coverage against every required component before
execution and explain any intentional excess coverage in `research.md`.

A sparse binary event indicator is still evaluated as a temporal association
score; it does not create an event population or estimate a conditional event
return. If the caller instead froze an OHLCV-observable price event, delayed
entry/exit clock, overlap policy, unconditional history, and matched reference,
use `ohlcv-event-study-lab`. Do not disguise that descriptive question as a
Factor merely to obtain a Run. When the fixed primary temporal population has
too few finite pairs or no candidate/target variation, preserve the structured
failed Run as the truthful `scientific-limit`, report that exact bounded
answer, and change the hypothesis or route only as separately declared
work—not the missing values or Judge. Do not repeat the unchanged Run.

When a hypothesis has meaningful sub-signals, also export
`FACTOR_COMPONENTS` and
`compute_factor_components(panel) -> pandas.DataFrame`. Declare one causal
column per falsifiable source component, including its label, role, claimed
`base`/3h/4h/6h/12h/1d intervals, and hypothesis. Use
`cross-sectional-score` for values meant to rank assets and
`timestamp-context` for one market/regime value shared by every asset at a
timestamp. Context components must be exactly cross-sectionally constant;
Core evaluates their train-tertile occupancy and transitions. Cross-sectional
Runs measure score components with per-date rank IC and context with
conditional final-factor IC. Single-asset and two-asset relative-value Runs
measure score components and context with within-split temporal rank-
correlation contributions. The component table must remain aligned,
deterministic, numeric, immutable, and prefix causal. Do not declare
presentation-only duplicates or imply that Core inferred column use. Temporal
quantile attribution remains unavailable; do not treat that explicit protocol
boundary as positive evidence.

## Iteration protocol

Before this protocol begins on a new caller assignment, replace the generic
scaffold candidate with the first predeclared caller-relevant candidate
without executing the scaffold. Start the governed Session only after that
source is fixed; its baseline Run is the first visible audit. Never rewrite
Core's `testGuidanceObservability=not-observable` as a factual claim that test
evidence was unused.

1. Run `aq orient . --json` and read the current immutable leader's
   `researchAgenda`. Treat its ordered moves as validation-only scientific
   priorities, not executable actions or permission to inspect test for
   selection.
2. Read `strategies/factor-claim.json`,
   `strategies/factor-population.json`, the current candidate, and immutable
   leader evidence. The request-bound `decision-signal`, `novel-factor`, or
   `known-style-validation` claim, outcome, and prediction population are
   fixed evidence authority, not editable strategy metadata.
3. State one falsifiable hypothesis about price or volume behavior.
4. Make one coherent code change inside the editable closure.
5. Run the bounded Experiment command supplied by the Session.
6. Inspect validation/test primary-horizon IC, HAC strength, diagnostic
   horizon decay, tertile monotonicity/spread, train-selected dominant style,
   style-neutral residual
   primary-horizon association, equal-blend uplift, declared-component
   raw/residual association, pairwise
   redundancy, fixed diagnostic-blend leave-one-out delta, residual fold
   stability, asset/regime stability, observed input/factor/target-pair
   availability, coverage, turnover, errors, verdict, Project-family trial
   count, and family-wise adjusted HAC significance.
7. KEEP only when the fixed objective improves; otherwise accept restoration
   and form a different hypothesis.

The fixed objective is validation mean IC only. Test IC is visible diagnostic
evidence and never enters KEEP/REVERT. Changing a candidate after inspecting
test evidence consumes its holdout value; obtain a new external period or
dataset before a production-grade claim.

Starting a new Session does not create a fresh statistical search. Core counts
unique editable source hashes across every Run with the same fixed Study,
Judge, data, dependencies, and objective. Treat the Bonferroni-HAC result as a
selection-risk diagnostic, not permission to hide failed attempts or override
the immutable verdict.

Session construction reuses an exact successful current baseline Run. It
executes a new baseline only when Study, program, candidate, Judge, dataset,
dependency, or Harness identity differs.

The Judge fixes dataset-derived split dates and purges each declared diagnostic
horizon before a boundary. Treat sparse regimes, one weak fold, one dominant
asset, fast decay, or near-perfect overlap with a familiar OHLCV style as
findings to explain—not fields to hide or alternate scores to optimize
opportunistically.

For a `decision-signal` claim, validation requires statistically supported
positive raw IC and positive raw IC in both fixed chronological folds. The
train-selected style, residual, and blend remain disclosure without creating
a novelty hurdle. For a `novel-factor` claim, the dominant comparison style is chosen on train
overlap only. Validation asks whether raw and style-neutral IC are positive
with fixed HAC t at least 1.96, whether an equal rank blend improves the
selected style, and whether both residual folds remain positive. For a
`known-style-validation` claim, the request fixes the comparison style before
research; validation instead requires at least 0.95 train rank identity,
positive statistically supported raw IC, and positive raw IC in both fixed
chronological folds. This prioritizes the next research lane; it does not
change KEEP/REVERT, replace Project-family selection adjustment, or
automatically admit the source into Portfolio or RL.

When the fixed outcome is `forward-realized-volatility`, a positive funnel is
terminal risk-model evidence for this in-sample Study. Freeze, report, and seek
a fresh external holdout; never treat the result as an expected-return signal
or open Portfolio/RL work merely because the association is positive.

Component leave-one-out applies only to the Judge's fixed equal-rank
diagnostic blend. It is not an ablation of arbitrary `compute_factor` code.
Component validation evidence may prioritize the next hypothesis, but it never
changes `validation_mean_ic`, KEEP/REVERT, Portfolio mechanics, or the
governed RL action set. Test component evidence remains visible audit only.

Do not modify the Study, Judge, program, dataset, or AutoQuant Core to improve a
candidate. These historical provider-supplied bars are research evidence, not proof of
future alpha.

## External dataset authority

- Dataset: `ashare200-vipday-2016-2020@1`
- Research universe: 000002.SZ, 000049.SZ, 000166.SZ, 000419.SZ, 000543.SZ, 000595.SZ, 000628.SZ, 000669.SZ, 000727.SZ, 000733.SZ, 000750.SZ, 000799.SZ, 000826.SZ, 000909.SZ, 000935.SZ, 000948.SZ, 002021.SZ, 002037.SZ, 002060.SZ, 002076.SZ, 002078.SZ, 002096.SZ, 002130.SZ, 002133.SZ, 002144.SZ, 002152.SZ, 002156.SZ, 002165.SZ, 002188.SZ, 002232.SZ, 002243.SZ, 002261.SZ, 002264.SZ, 002278.SZ, 002350.SZ, 002364.SZ, 002376.SZ, 002377.SZ, 002378.SZ, 002431.SZ, 002450.SZ, 002463.SZ, 002470.SZ, 002473.SZ, 002501.SZ, 002505.SZ, 002507.SZ, 002516.SZ, 002520.SZ, 002529.SZ, 002546.SZ, 002551.SZ, 002553.SZ, 002555.SZ, 002579.SZ, 002583.SZ, 002588.SZ, 002595.SZ, 002685.SZ, 002711.SZ, 002730.SZ, 002740.SZ, 002752.SZ, 002761.SZ, 002763.SZ, 002780.SZ, 002817.SZ, 002823.SZ, 002829.SZ, 002885.SZ, 002923.SZ, 002932.SZ, 002943.SZ, 002948.SZ, 300011.SZ, 300017.SZ, 300020.SZ, 300035.SZ, 300042.SZ, 300055.SZ, 300059.SZ, 300080.SZ, 300097.SZ, 300108.SZ, 300128.SZ, 300145.SZ, 300159.SZ, 300184.SZ, 300200.SZ, 300205.SZ, 300221.SZ, 300253.SZ, 300270.SZ, 300273.SZ, 300306.SZ, 300385.SZ, 300394.SZ, 300403.SZ, 300416.SZ, 300426.SZ, 300434.SZ, 300461.SZ, 300480.SZ, 300509.SZ, 300546.SZ, 300559.SZ, 300578.SZ, 300583.SZ, 300589.SZ, 300602.SZ, 300622.SZ, 300653.SZ, 300658.SZ, 300663.SZ, 300672.SZ, 300735.SZ, 300762.SZ, 300768.SZ, 600035.SH, 600059.SH, 600128.SH, 600172.SH, 600202.SH, 600209.SH, 600233.SH, 600240.SH, 600247.SH, 600261.SH, 600320.SH, 600321.SH, 600382.SH, 600397.SH, 600403.SH, 600418.SH, 600468.SH, 600470.SH, 600475.SH, 600486.SH, 600499.SH, 600501.SH, 600508.SH, 600523.SH, 600530.SH, 600537.SH, 600609.SH, 600615.SH, 600622.SH, 600652.SH, 600663.SH, 600703.SH, 600708.SH, 600732.SH, 600748.SH, 600803.SH, 600804.SH, 600824.SH, 600835.SH, 600845.SH, 600848.SH, 600876.SH, 600879.SH, 600900.SH, 600959.SH, 600967.SH, 601007.SH, 601229.SH, 601336.SH, 601699.SH, 601890.SH, 603007.SH, 603023.SH, 603027.SH, 603032.SH, 603035.SH, 603076.SH, 603078.SH, 603089.SH, 603167.SH, 603192.SH, 603220.SH, 603226.SH, 603239.SH, 603301.SH, 603359.SH, 603399.SH, 603533.SH, 603567.SH, 603600.SH, 603617.SH, 603679.SH, 603728.SH, 603779.SH, 603808.SH, 603856.SH, 603871.SH, 603887.SH, 603922.SH, 603938.SH, 603939.SH, 603963.SH
- Coverage: `2016-01-04` through `2020-12-31`
- Provider claim(s): `vipday parquet (local katana-lab scratchpad)`
- Adjustment claim: `raw`

The Study hashes canonical Project-local bytes. Do not add newer rows or replace the
snapshot during one Session; create a new intake/Study identity for a fresh holdout.
