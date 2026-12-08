# Studio backend follow-ups

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]], [[docs/design/studio-local-actions]], [[docs/design/core-trial-gate]]

## Outcome and scope

Issue #104 traced a read-only Project GET through Workspace projection into full multi-interval market-data validation. The same surface must publish compact, validation-visible evidence and expose enough facts for clients to resolve a refused action without changing the research contract. Study bytes, Judge output, trial accounting and both frontend trees are out of scope.

## Acceptance and work

- [x] Measured first Workspace and Project GETs on 30 × 30,000 generated hourly rows. Both had zero interval loads and zero normalized CSV opens; the Project GET projected only its target.
- [x] Reproduce the prospective refusal on a source that already declared a related family; complete the manual declaration and counted baseline. Changed, missing and extra target files refuse both preview and worker resume.
- [x] Publish Run completion on objects and rows, Portfolio development curves and separate validation Sharpe, Session hypotheses and attributable live evaluations. Hidden and malformed Run evidence stays out of other rows.
- [x] Publish archived Project names and a typed confirmation descriptor, and document the exact client exchange. The real HTTP test archived and restored both a dated and a legacy record.
- [x] Verify pinned Ruff formatting, focused tests, evidence boundaries, contract docs and the Windows known-failure baseline.

## Findings and decisions

A card may route the caller to a strict preview; it cannot substitute historical evidence for present-day conversion authority. A failed partial variant may already own a counted Run; its files must not be overwritten during recovery.

Inspection found strict intake can be reached through orientation and the research program as well as conversion. Study loading also hashes `ohlcv/**`. The tests therefore count normalized CSV opens as well as interval loads. On PR #103, selection already filtered observations, but still opened sibling Project manifests before filtering. Read the selected Project directly and retain desk-level family/peer evidence.

## Verification and progress

2026-12-08 — Registered after reviewing the Studio contract and the reported call chain. Benchmark setup and regression reproduction are separate from implementation.

The retained Studio regressions now run as `unittest.TestCase` methods without
pytest imports. They exercise the archive exchange, Run visibility, variant
recovery and cold GETs on the integrated tree.

### First HTTP GET, seconds

| Endpoint | PR #103 | Recorded dataset reads | Interval loads before → after | Normalized CSV opens before → after |
| --- | ---: | ---: | ---: | ---: |
| `/api/v1/project?id=hourly-factor` | 84.2486 | 0.7193 | 90 → 0 | 1,560 → 0 |
| `/api/v1/workspace` | 158.6733 | 0.5188 | 90 → 0 | 1,560 → 0 |

`tests/test_studio_snapshot_reads.py` generated a strict 30-asset Factor Lab
with 30,000 base hourly rows per asset, completed 1d features, no Run and one
unrelated blank Project. Each sample used a fresh process and server, a fresh
copy of the same fixture, and a complete HTTP 200 body. Both revisions
returned `source-not-tested` and the expected Project ids. One first GET per
endpoint per revision on a shared Windows host; startup and fixture setup were
excluded, OS caches were not flushed. Timings describe this fixture, not a
service-level guarantee. Set `AQ_STUDIO_BENCH_FULL=1` for the large fixture;
the default regression runs both endpoints with four assets and 192 bars.

An integration rerun on the retained large fixture returned the same route
and zero market loads/opens for both endpoints (Project 11.6644 s, Workspace
58.3321 s). The shared host was running other suites; these are separate
first-request samples, not a percentile. The zero-load result was repeatable;
subsecond latency was not.

The cold history regression exposed another route into optional Factor evidence:
the work brief requested a split contrast before history enrichment. A valid
JSON integer (`10**400`) overflowed float conversion and produced HTTP 500.
Treating overflow as the existing `factor.number` validation issue preserves
the verified row and other Runs' curves. The real HTTP, Session and Factor
reader rerun passed 21 tests (`f802bb8`).

The 17-module focused pytest run passed 93 tests and 94 subtests. The broader
133-case unittest run first reported the overflowing figure and three variant
failures. The corrected history case and all three variant workflows passed
on rerun. The final variant module had one fixture preflight exceed its fixed
8-second limit; the unchanged test passed alone. No trial gate or timeout
was overridden. With pytest imports disabled, unittest discovery collected
1,114 tests without import errors. Discovery count is not execution count.

Windows discovery ran 1,114 cases (15 skipped, four initial failures/errors).
The baseline checker reran all four after the fixes and reported zero persistent
failures against an empty registry. The stale test of the old 64-point sampler
now checks all 60 development sample indices, and Study loading keeps its
optional recorded-data reader import local. The final four-module Study/intake/
snapshot pytest run passed 24 tests and 154 subtests; the neighboring library
recovery class passed all four tests. Pinned Ruff formatting and documentation
links passed; no Study fixtures, market bytes or frontend assets changed.
