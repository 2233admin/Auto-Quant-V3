# Reconcile full interval histories without per-bucket frame construction

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/causal-multi-interval-factor-inputs]], [[docs/design/configurable-session-interval-inputs]]

## Outcome and scope

The two-asset Factor preflight on a 32,482-hour history took 17.6 seconds against an eight-second deadline. Both continuous and XNYS aggregation repeatedly construct pandas groups. Replace this work below the existing loader, without changing validation, materialization, Judge authority, or Project files.

## Acceptance and work

- [x] Compare full frames against the previous algorithms, including float bits, clock boundaries, invalid histories and all supported interval pairs.
- [x] Time the five hourly feature intervals on the same 32,000-row fixture and enforce a two-second budget.
- [x] Measure downstream costs, run pinned Ruff and downstream checks, and audit compatibility.

## Findings and decisions

The continuous validator already requires consecutive exact closes; only endpoint buckets can be incomplete. XNYS requires complete sessions and *includes* the terminal short bucket. Volume must retain the original reduction order and accumulator type.

The old five-interval regression emitted the expected 27,998 bars but took 5.512 s against a 2 s bound. `Grouper.size()` keeps the original pandas bin labels and overflow behavior, including at the nanosecond datetime limits. The new reducer takes first/last values and extrema by position. Volume alone retains a one-dimensional reduction per bar. Sparse XNYS volume also retains both original boolean selections because they can change its accumulator dtype.

The final oracle suite covered all 43 continuous and 30 XNYS base/feature pairs on at least 30,001 rows per pair. It compared the exact schema, timestamps, order, index and each numeric column's bytes. The two interval test modules passed 21 tests and 112 subtests, including invalid grids, terminal session bars, integer overflow, sparse and float32 volume, and seeded extreme float64 volumes.

Five interleaved old/new trials on the same seeded 32,000-hour frame matched output bytes each time. Each cell is a median wall time in seconds; the total is the median of the five complete workloads.

| Feature interval | Old | New |
| --- | ---: | ---: |
| 3h | 2.698 | 0.037 |
| 4h | 2.189 | 0.026 |
| 6h | 1.281 | 0.023 |
| 12h | 0.733 | 0.020 |
| 1d | 0.376 | 0.020 |
| All five | 7.238 | 0.135 |

Totals ranged from 6.309 to 8.834 s before and from 0.126 to 0.167 s after.

Re-intake of the real 30-asset V2 package into a temporary Workspace reproduced all 180 normalized CSVs and the snapshot byte for byte. `datasetHash`, `datasetSnapshotHash`, `studyHash`, and `studyInputHash` matched the original receipt.

The final implementation passed the fixed preflight in 4.10 s on byte copies of the original Project (8 s limit). A separate 3.35 s profile attributed 1.79 s to imports and 0.96 s to loading both assets, including 0.31 s for ten aggregations. With the positional reducer in place, the unchanged Judge still hit its 60 s deadline. An instrumented replay spent 31.34 s loading and retaining all 974,460 rows, 0.69 s building the panel and 7.03 s evaluating the factor. It entered component `daily_rank_correlation` at 45.87 s and did not return before timeout. No template, deadline or existing Project changed.

Focused pytest initially reported 133 passed and two failures in `test_checks.py`: an eight-second process timeout and a baseline/preflight Harness identity mismatch. Both passed when rerun on the fixed implementation (2 passed in 22.45 s). The focused run also exercised interval, Factor runtime, intake and Session consumers. Ruff 0.15.21 format passed for the repository. Ruff check passed on all changed Python files; repository-wide lint reported 40 findings in 23 files identical to `origin/main`.

Full `unittest` discovery ran 1,077 tests. `test_verified_reads.VerifiedReadTests.test_snapshot_rechecks_expected_hash_after_same_size_edit` failed on the first pass and passed on the baseline checker's rerun. The Windows baseline checker reported zero persistent failures and exited 0. All 2,316 documentation links resolved.
