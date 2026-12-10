# Governed model factor lab and learned market states

Status: proposed. Plans: [[plans/model-factor-lab]] and
[[plans/learned-market-states]].

Related: [[docs/design/ohlcv-factor-lab]],
[[docs/design/panel-native-factor-api]],
[[docs/design/rl-factor-policy-lab]],
[[docs/design/cross-study-factor-dependencies]],
[[docs/design/factor-to-portfolio-conversion]],
[[docs/design/declared-factor-cross-section]],
[[docs/design/factor-diagnostics]],
[[docs/design/research-selection-integrity]], and
[[docs/design/quant-research-lifecycle]].

## Scope

This document owns two learned research inputs:

1. a **model factor**: a supervised model (first family: gradient-boosted trees
   through XGBoost) whose out-of-sample predictions are judged as a factor;
2. a **learned market state**: an unsupervised fit (regime mixture, principal
   components, asset clusters) whose causal output conditions or feeds other
   Studies.

It does not own deep learning, hyperparameter search services, online
learning in production, live orders, or any claim that a learned model is
preferable to a hand-written factor.

## Why a new lab instead of a model inside `compute_factor`

A Factor Study candidate is arbitrary Python, so it can already import a
learner. That route is wrong for supervised models:

- The candidate would own label construction, training windows and refits.
  Those are evaluation authority, the same reason the RL lab keeps Q-learning,
  folds and seeds in the Judge.
- A model fit once on the full panel is a future leak. The Factor Judge's
  prefix audit ([[docs/design/ohlcv-factor-lab]] step 3) rejects it, which is
  correct, but the only causal alternative inside a candidate is refitting at
  every bar. The Lorentzian KNN candidate does this because KNN has no fit
  step; a boosted model refit at every bar does not fit the Judge timeout.
- Refit cadence, purge gap and training budget would differ per candidate, so
  two model factors would not be judged on one basis.

The model lab therefore follows [[docs/design/rl-factor-policy-lab]]: the
candidate owns the **representation**, and the fixed Judge owns **learning**.

## Authority split

```text
models/features.py ──────────── editable features + bounded model params ──► Model Judge
strategies/factor-population.json ─ fixed dependency ─────────────────────► Model Judge
strategies/factor-claim.json +
strategies/research-horizon.json ── fixed dependency (label, horizon) ─────► Model Judge
judges/** ──────────────────────── fixed authority: labels, splits, refits,
                                    purge, seeds, threads, budget, baselines,
                                    objective ────────────────────────────► result
```

### Candidate contract

```python
FEATURE_NAMES: list[str]                       # 1..64 names, unique

def compute_features(panel: pandas.DataFrame) -> pandas.DataFrame:
    """Same panel-v2 input as compute_factor; returns one column per name,
    indexed like the panel. Pure, deterministic, causal."""

MODEL = {
    "family": "xgboost",                      # V1: xgboost only
    "params": {"max_depth": 3, "n_estimators": 200, "learning_rate": 0.05,
               "subsample": 0.8, "colsample_bytree": 0.8,
               "min_child_weight": 20, "reg_lambda": 1.0},
}
```

- `compute_features` passes the existing runtime checks unchanged: input
  immutability, determinism, finite-or-missing values, index alignment and the
  whole-panel prefix audit, applied to every feature column.
- `MODEL.params` may only name keys in the Judge's allow-list, each inside a
  fixed range (for example `max_depth` 1–6, `n_estimators` 10–400,
  `learning_rate` 0.01–0.3, `min_child_weight` ≥ 5). Unknown keys, objective,
  `tree_method`, seed, thread count, early stopping and evaluation sets are
  refused: the Judge sets them.
- Changing features or params is a new candidate and a counted trial under
  [[docs/design/research-selection-integrity]].

### Fixed Judge semantics

1. Compute features once on the full panel and run the prefix audit.
2. Build the label from the bound Factor Claim and Research Horizon primary forward outcome,
   exactly as the Factor Judge does. Cross-sectional populations train on the
   per-timestamp rank of the forward outcome scaled to [−0.5, 0.5]; temporal
   populations train on the forward outcome itself.
3. Keep the Factor Judge's 60/20/20 dataset boundaries.
4. **Walk-forward refits.** The first model trains on the train block. The
   Judge then refits on an expanding window every `R` decision bars through
   validation and test, with `R` fixed so a Run has at most 24 refits. A model
   used at bar `t` trains only on rows whose label is fully known at `t`:
   `row_time + primaryForwardBars ≤ t` (purge = label horizon). Each
   prediction row records the id of the model that produced it.
5. Train with `objective="reg:squarederror"`, `tree_method="hist"`, fixed seed,
   `nthread=1`, and no early stopping. Rows with a missing label are dropped;
   missing feature values stay missing (XGBoost routes them).
6. The out-of-sample prediction series is the factor. It enters the **same**
   evaluation code as the Factor Judge (IC, tear sheet, cross-section
   declaration, diagnostics). Primary objective: `validation_mean_ic`. Train
   rows are always in-sample and are never scored.
7. Fail the Run with a stable code when the dependency is missing, a refit
   window has fewer than the minimum rows, the budget is exceeded, or any
   prediction is non-finite.

### Baselines

Every Run also fits, on the same refit schedule and the same rows:

- a ridge regression on the standardized candidate features (fixed alpha);
- the single candidate feature with the best train-block IC, used as is.

The report publishes model-minus-ridge and model-minus-best-feature validation
IC. A positive model IC alone is not evidence that the nonlinear model added
value; the Studio and the report must show both differences beside it.

### Evidence

Successful Runs declare, beside the Factor Judge's artifacts:

- `model-report.json`: params as applied, allow-list, refit schedule, each
  refit's train window and row count, baseline comparisons, and the XGBoost,
  NumPy and pandas versions;
- `model-predictions.csv`: timestamp, asset, split, model id, prediction,
  ridge prediction;
- `feature-importance.json`: total gain per feature per refit, labelled
  diagnostic (gain is not causal importance and never enters selection);
- `models/<id>.json`: the booster of every refit in XGBoost JSON format, under
  a fixed total size bound.

### Dependency and determinism

XGBoost is an optional extra (`ml = ["xgboost>=2,<4"]`), consistent with
[[docs/design/quant-research-lifecycle]] (heavy frameworks are optional
adapters). Core keeps importing pandas, NumPy and exchange-calendars only.
Study creation and preflight report a missing extra with the install command.
Determinism: fixed seed, `nthread=1`, `hist`; the Judge records versions, and a
test reruns one refit and requires byte-identical predictions.

### Budget

The Judge timeout follows the Factor Study rule in `autoquant/templates.py`
(`_factor_intake_timeouts`: 60 s floor, scaled by written rows, 600 s cap),
plus a fixed multiplier for training; the synthetic template fixture stays
under 120 s, as the RL lab does. Before training the Judge estimates `rows × features × refits` and refuses a
Run above a fixed ceiling with a message that names the knob to reduce
(features, universe, or `n_estimators`). Refit count is fixed by the Judge,
not reduced to fit the budget.

### Use downstream

A model factor has no pure `compute_factor`, so the Portfolio lab cannot import
it as source. It is consumed as a **frozen Run artifact**: a Portfolio Study
declares the Model Run id as a fixed dependency, and its Judge reads the
hash-verified `model-predictions.csv` as the factor panel. Validation and test
rows only; train-block rows are refused because they are in-sample. The
dependency is stale when the Model Run's hash changes.

## Learned market states (unsupervised)

Unsupervised fits produce inputs, not objectives. Each kind has a fixed Judge
procedure with the same walk-forward and purge discipline; the candidate edits
only the state features and a bounded config.

| Kind | Fit | Output | First consumer |
| --- | --- | --- | --- |
| Regime | Gaussian mixture (V1), Gaussian HMM (V2) on candidate state features | per-timestamp regime label and probabilities (`timestamp-context`) | Factor tear sheet: regime-conditional IC beside the fixed `up/down × calm/stressed` regimes; RL and model lab state features |
| Statistical factors | rolling PCA of asset returns (NumPy) | per-asset loadings and residual returns per timestamp | model-lab features; residual-return outcome option |
| Asset groups | clustering of trailing return correlation | a dated group label set | `judge.cross_section` group neutralization ([[docs/design/declared-factor-cross-section]]) |

Rules shared by all three:

1. A label at `t` comes from a model fitted on data through `t` only; refits
   are expanding or rolling on a fixed schedule, never full-sample.
2. **Label alignment.** Mixture and cluster ids permute between refits. The
   Judge orders regimes by a fixed statistic (mean trailing volatility of the
   state) and matches clusters to the previous refit by maximum overlap, so a
   label means the same thing across refits. Unmatched groups get new ids.
3. Asset group labels are published as a cross-section table whose each
   interval starts after the data its fit used (`asOf`), so group
   neutralization stays causal.
4. Learned states never become a promotion objective. Their quality is shown
   as descriptive diagnostics (state persistence, size, separation), not as a
   score.

Dependencies: PCA in NumPy; Gaussian mixture and clustering through the same
`ml` extra with `scikit-learn`; HMM decided in V2 (own NumPy implementation
versus `hmmlearn`).

## Invariants

1. A model or state used at bar `t` was fitted only on rows whose labels were
   known at `t`.
2. Candidate code owns features and bounded params, never labels, splits,
   refits, seeds, baselines, budget or objective.
3. Validation alone determines the objective; test is visible audit.
4. Every refit is represented in evidence, including failures.
5. A model factor is always reported beside its ridge and best-feature
   baselines.
6. Learned outputs are research inputs with no trading authority.
7. The `ml` extra stays optional; Core runs without it.

## Known gaps

- One model family and one objective in V1; no classification target, no
  ranking objective, no per-asset models.
- No hyperparameter search: params are a counted candidate choice.
- Walk-forward refits during test still let iterative test inspection leak
  into choices; a production claim needs a new external holdout.
- Learned regimes on short samples are unstable; V1 reports this, it does not
  fix it.
