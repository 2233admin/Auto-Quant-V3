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
- [x] Reuse only verified computations; prove new-Run specificity, tamper detection and concurrent request sharing.
- [x] Avoid repeated Project inventory and Harness source hashing.
- [ ] Record post-change timings, validation results and remaining costs.

## Progress log

- 2026-12-08 — Locked environment synchronized; scratch reproduction and dependency tracing started.
- 2026-12-08 — Three strict Factor intakes, four successful Runs, 29,970 validation pairs per Run (30 assets × 5,000 hourly bars per intake). Instrumented first snapshot: 45.77 s, including 42.08 s in 18 calls to `pair_diagnostics`. Six directional pairs were each recomputed three times. Retain full validation and cache at the directional-pair boundary; batch the existing row operations for genuinely new pairs.
- 2026-12-08 — The first optimized replay matched the baseline projections at all three states. Verification added dependency tracking for actual cross-Project Run inventory reads and the next trial-budget expiry, so Project reuse cannot freeze a rolling allowance.

## Verification

Five fresh-process replays per revision and endpoint, in seconds (median and observed range). Each replay kept its server alive across the three states and consumed the entire HTTP response. Strict intake, Run execution and state restoration were outside the timer.

| GET | State | Before (`dc70bb87`) | After |
| --- | --- | ---: | ---: |
| Workspace | Cold | 42.138 (36.815–47.209) | 5.083 (4.568–5.241) |
| Workspace | Unrelated note | 40.304 (36.387–44.993) | 0.756 (0.705–0.765) |
| Workspace | New comparable Run | 39.128 (37.309–46.490) | 3.285 (3.084–3.366) |
| Project | Cold | 15.231 (14.072–16.852) | 2.374 (2.264–2.596) |
| Project | Unrelated note | 0.008 (0.008–0.011) | 0.112 (0.105–0.122) |
| Project | New comparable Run | 14.985 (13.823–16.712) | 1.795 (1.657–1.908) |

The unrelated Project GET was already a hit; the stronger change checks add about 0.10 s. A new comparable Run still requires verification, parsing and four new directional comparisons across the desk. No production 26k-bar timing is inferred from this 5k-bar panel.

At the same generation time, current Harness identity, Python hash seed and source-compilation mode, all six serialized responses matched the original bytes. The timed runs checked the complete payload except the generation clock and current runtime provenance, including stored Run identities, verdicts, and peer values. Warm repeat responses matched exact bytes.

The 66 focused tests passed. Final Studio discovery ran 267 tests with 15 skipped and no failures. It covered same-size tampering with restored mtime, hidden audits, directional-pair reuse, unrelated Run isolation, rolling-budget expiry and overlapping requests. Pinned Ruff formatting was applied. Repository-wide Ruff check reported the same 41 diagnostics as the untouched base; no unrelated lint fixes were included.
