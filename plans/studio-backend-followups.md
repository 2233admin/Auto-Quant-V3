# Studio backend follow-ups

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]], [[docs/design/studio-local-actions]], [[docs/design/core-trial-gate]]

## Outcome and scope

Issue #104 traced a read-only Project GET through Workspace projection into full multi-interval market-data validation. The same surface must publish compact, validation-visible evidence and expose enough facts for clients to resolve a refused action without changing the research contract. Study bytes, Judge output, trial accounting and both frontend trees are out of scope.

## Acceptance and work

- [ ] Measure first Workspace and Project GETs on 30 × 30,000 generated hourly rows. Verify zero data loads separately and no sibling projection on a Project read.
- [ ] Reproduce a prospective family declaration refusal, exercise its resolution, and reject resume when the target's factor file set or bytes change.
- [ ] Publish historical timestamps, Strategy curves and validation Sharpe, recorded Session facts and per-row evidence gaps.
- [ ] Publish archived Project names and a typed confirmation descriptor, and document the exact client exchange.
- [ ] Verify formatting, nearby tests, evidence boundaries and contract docs.

## Findings and decisions

A card may route the caller to a strict preview; it cannot substitute historical evidence for present-day conversion authority. A failed partial variant may already own a counted Run; its files must not be overwritten during recovery.

## Verification and progress

2026-12-08 — Registered after reviewing the Studio contract and the reported call chain. Benchmark setup and regression reproduction are separate from implementation.
