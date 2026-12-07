# Wide hourly Factor Judge

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/factor-diagnostics]], [[docs/design/causal-multi-interval-factor-inputs]]

## Outcome

Complete the fixed Factor evaluation on 30 assets and 32,482 hourly bars. The goal is under 30 seconds without changing any published number or skipping validation.

## Context

The frozen 60-second Judge was still computing its first per-date rank correlation at timeout. The trace reached it after 31.3 seconds retaining inputs, 0.7 seconds building the panel and 7 seconds evaluating the candidate. Its local diagnostics and the installed library have different identity boundaries.

## Scope

Optimize the validated library loader and measured cross-sectional diagnostics; do not change the candidate, data, estimand, quantile membership, artifact population, trial gate or an existing deadline.

## Acceptance and work

- [x] Profile a byte copy, distinguishing nested phase timers from process wall time.
- [ ] Match the reference on real and generated panels; retain oracles for ties, missing data and reductions.
- [ ] Declare any size-derived time budgets at intake only and test the wide shape.
- [ ] Verify an actual Session and inspect the baseline Run, hashes and any change in Judge identity.

## Findings and decisions

- The Project lists both Python Judge files in `judge.paths`; runtime substitution is not an optimization seam. Existing code may call faster Core functions, but newly extracted functions require explicit source rebinding.
- On the byte copy, the first full rank pass alone took 23.882 s. In a separate 1,000-row profile (2,478,073 Python calls), `dropna` cost 0.582 s of 1.617 s, DataFrame construction 0.276 s, ranks 0.218 s and Series correlation 0.168 s. This candidate needs more than 100 such passes. A newly bound Judge is necessary; `studyHash` hashes the definition, not the Judge bytes. Re-intake the identical package to disclose the new `judgeHash` and combined input hash.
- The first full instrumented replay with batched IC completed all eight artifacts, including the legacy tear sheet. The latter alone took 64.42 s; speeding up the first rank call did not solve the deadline. The installed tear-sheet library must preserve its distinct `corrwith` normalization.

## Verification

Pending execution and identity receipts.
