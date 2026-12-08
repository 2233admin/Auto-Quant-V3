# Studio snapshot reuse after a write

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]]

## Outcome

A Studio write does not make unrelated Projects repeat immutable Run diagnostics. Concurrent Workspace and Project requests can make independent progress.

## Context

A 30-asset hourly Factor desk repeatedly computed validation rank residuals while the browser retried the Workspace and Project GETs. The existing endpoint cache fingerprints mutable state, while Core verifies Run evidence separately.

## Scope

Measure real successful hourly Runs through Studio service objects. Optimize in-process observations only. Do not change stored artifacts, Run identity, visibility, trial counting or HTTP JSON.

## Acceptance and work

- [x] Time cold, unrelated-write and new-Run reads on the same scratch desk states.
- [ ] Reuse only verified computations; prove new-Run specificity, tamper detection and concurrent request sharing.
- [ ] Avoid repeated Project inventory and Harness source hashing.
- [ ] Record post-change timings, validation results and remaining costs.

## Progress log

- 2026-12-08 — Locked environment synchronized; scratch reproduction and dependency tracing started.
- 2026-12-08 — Three strict Factor intakes, four successful Runs, 29,970 validation pairs per Run (30 assets × 5,000 hourly bars per intake). Instrumented first snapshot: 45.77 s, including 42.08 s in 18 calls to `pair_diagnostics`. Six directional pairs were each recomputed three times. Retain full validation and cache at the directional-pair boundary; batch the existing row operations for genuinely new pairs.
- 2026-12-08 — The first optimized replay matched the baseline projections at all three states. Verification added dependency tracking for actual cross-Project Run inventory reads and the next trial-budget expiry, so Project reuse cannot freeze a rolling allowance.
