# Learned market states (unsupervised regimes, PCA, asset groups)

- Status: `proposed`
- Updated: `2026-12-10`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/149
- Related design: [[docs/design/model-factor-lab]],
  [[docs/design/factor-diagnostics]] and
  [[docs/design/declared-factor-cross-section]].

## Outcome

A Study can fit causal, walk-forward unsupervised states (regime mixture,
rolling PCA, correlation clusters) whose outputs condition factor diagnostics,
feed model-lab and RL features, and drive group neutralization, without ever
becoming a promotion objective.

## Context

Factor diagnostics already condition on fixed `up/down × calm/stressed`
regimes. Learned states replace hand-set thresholds with fitted ones, but bring
two new failure modes: full-sample fits leak, and cluster ids permute between
refits. Depends on the `ml` extra from [[plans/model-factor-lab]].

## Scope

### In scope

- Regime: Gaussian mixture on candidate state features; labels and
  probabilities; regime-conditional IC in the tear sheet.
- Statistical factors: rolling PCA loadings and residual returns (NumPy).
- Asset groups: correlation clustering published as a dated group label set.
- Label alignment across refits.

### Out of scope

- HMM until the mixture regime has shipped (decide NumPy versus `hmmlearn`
  then).
- Any objective or selection driven by state quality.

## Acceptance

- [ ] A synthetic two-regime fixture is recovered; label at `t` uses data
  through `t` only (test asserts each refit window).
- [ ] Regime ids are stable across refits on the fixture.
- [ ] Group label intervals start after their fit's data; group-neutral Factor
  Run accepts them unchanged.
- [ ] Tear sheet shows regime-conditional IC beside the fixed regimes,
  labelled descriptive.

## Work

- [ ] Regime mixture fit, alignment, artifact, tear-sheet conditioning.
- [ ] Rolling PCA loadings and residual returns.
- [ ] Correlation clusters to cross-section group label set.
- [ ] Docs and completion audit.

## Verification

- Pending.

## Progress log

- 2026-12-10 — Plan created.
