# Recorded dataset bars and desk fork

- Status: `completed`
- Updated: `2026-12-09`
- Related design: [[docs/design/studio-observation-surface]], [[docs/design/factor-to-portfolio-conversion]]

## Outcome

Inspect recorded OHLCV without actions. Create a new desk from a verified Portfolio leader only if its frozen source and trial ancestry support the proposed fork contract.

## Context and scope

A chart read must not run a Judge. A fork must not substitute the source Factor or live draft for the parent leader. Both UI trees, existing Study and Run identities, verdicts and trial accounting are out of scope.

## Acceptance and work

- [x] Serve bounded, aligned bars from existing recorded packages with content-stamped reuse and conditional HTTP responses.
- [x] Verify the fork's source and trial assumptions against Core; implement both confirmations and dual lineage.
- [x] Exercise the HTTP and action boundaries; measure a 30 × 26,000 hourly package. Run the named checks sequentially.

## Findings and decisions

The explicit page contract takes precedence: omitted asset selects the first declaration; limit one is valid.

Core retains the Portfolio leader's complete editable files under the Run. The fork can therefore use the verified KEEP chain without reading an untested draft. V1 counts a single source Project; a fork must freeze trial identities, not sum family totals or permanently exclude the parent. Study definitions have one overall data range; the existing public `split_protocol.splits` projection on a verified matching Run supplies its named split boundaries. Daily session dates have no close instant; their UTC-midnight chart coordinate remains explicitly a date label.

## Verification and progress

- 2026-12-09 — Started from the approved brief; no front-end work or research evaluation requested.
- The 12 HTTP tests passed (58.468 s). The benchmark verified all 2,000 rows of each of six 230,944-byte HTTP 200 responses on a synthetic 30 × 26,000 hourly package. New-server cold: 244.590 ms; warm median: 21.610 ms (21.232–22.648 ms).
- The five fork tests passed (88.701 s), including child-worker creation, an archived KEEP differing from the original Factor and draft, a later rejected source invalidating preview, refusal with unchanged Workspace inventory and historical cutoff accounting.
- The CLI contract (28 tests), V1 Factor conversion (7) and unittest discovery rules (2) passed sequentially. Ruff accepted 357 files; all 2,373 documentation links resolved.
- `uv run python scripts/check_known_failures.py` ran 1,272 tests. Five failed on the first pass; all five passed the checker's isolated rerun. Persistent failures: 0; registered: 0; checker exit: 0.

## Completion

The two backend features and their public contracts are delivered. The chart integration is `149de72b`; the verified fork planner and accounting integration is `10dce61f`. No UI bundle, Judge source or existing research artifact changed.
