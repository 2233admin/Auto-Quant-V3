# Governed model factor lab (XGBoost walk-forward)

- Status: `proposed`
- Updated: `2026-12-10`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/143
- Related design: [[docs/design/model-factor-lab]],
  [[docs/design/rl-factor-policy-lab]] and [[docs/design/ohlcv-factor-lab]].

## Outcome

An Agent creates an `ohlcv-model-factor-lab` Study, edits only features and
bounded XGBoost params, and gets a Run whose out-of-sample, walk-forward
predictions are judged as a factor on the same basis as hand-written factors,
reported beside ridge and best-feature baselines, and usable by a Portfolio
Study as a frozen dependency.

## Context

On 2026-12-10 the owner asked whether AutoQuant can do XGBoost and
unsupervised learning. It cannot: Core depends on pandas, NumPy and
exchange-calendars only, and no template trains a supervised model. A model
written inside `compute_factor` either leaks (full-sample fit, rejected by the
prefix audit) or refits every bar (too slow). The RL lab already shows the
right split: the candidate owns representation, the Judge owns learning.

## Scope

### In scope

- Optional `ml` extra, preflight and dependency error.
- Template, candidate contract, fixed Judge with walk-forward refits, purge,
  budget, evidence, synthetic fixture.
- Ridge and best-feature baselines on the same schedule.
- Model Run predictions as a frozen Portfolio dependency.
- Studio projection of a model Run.

### Out of scope

- Learned market states: [[plans/learned-market-states]].
- Other model families, classification or ranking objectives, hyperparameter
  search, deep learning.

## Acceptance

- [ ] Without the `ml` extra, Study creation and preflight name the missing
  extra and the install command; Core tests pass without XGBoost installed.
- [ ] On a synthetic fixture with a nonlinear interaction, the model beats the
  ridge baseline on validation IC; on a pure-noise fixture it does not pass
  the existing integrity rules.
- [ ] A feature with a negative shift fails the prefix audit; a prediction at
  `t` never uses a row with `row_time + primaryForwardBars > t` (test asserts
  every refit window).
- [ ] Rerunning one refit gives byte-identical predictions.
- [ ] The synthetic template Run finishes under 120 s and intake Studies use
  the row-scaled Factor timeout; an over-budget
  request fails with the named knob.
- [ ] A Portfolio Study consumes a Model Run's predictions; a changed Model Run
  hash makes it stale; train-block rows are refused.
- [ ] CLI and Studio show validation IC, model-minus-ridge, model-minus-best
  feature, refit timeline and feature gain, with test labelled audit.

## Work

- [ ] `ml` extra, dependency check, version recording.
- [ ] Template, candidate contract and allow-list validation.
- [ ] Judge walk-forward training, purge, budget, evidence artifacts.
- [ ] Baselines and comparison metrics.
- [ ] Portfolio frozen-artifact dependency.
- [ ] Studio model Run view.
- [ ] Docs: PROJECT_FORMAT, CLI, capability map; completion audit.

## Findings and decisions

- 2026-12-10 — The Judge owns learning; the candidate owns features and a
  bounded param set (same split as the RL lab).
- 2026-12-10 — Predictions reuse the Factor Judge's evaluation code so model
  and hand-written factors share one objective.

## Verification

- Pending.

## Progress log

- 2026-12-10 — Plan created.
