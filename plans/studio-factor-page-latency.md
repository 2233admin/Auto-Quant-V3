# Studio Factor page latency

- Status: `completed`
- Updated: `2026-12-07`
- Related design: [[docs/design/studio-observation-surface]]

## Outcome

Opening a retained Factor Run serves verified evidence before the browser times out, including when the Run, candidate and idea requests overlap.

## Context and scope

The Run view repeatedly verifies peers from listing, redundancy and split overlap. Candidate and idea read paths also traverse immutable history. Only the Python read paths may change; the real Workspace is read-only. Judge inputs, evidence, action authority and browser payloads must not change.

## Acceptance and work

- [x] Capture the three original responses, timings and profiles. The pinned baseline verified Runs 102, 80 and 67 times respectively for Run, candidate and idea. A regression test on three synthetic Projects reproduced the repeated verification before the change.
- [x] Share signature-validated Run contexts, pair frames and reconciled Run-owned diagnostics, leaving external dataset bindings and action state live.
- [x] Exercise unchanged evidence, one-byte changes to the target and a peer, and four concurrent cold callers in `tests/test_studio_factor_page_reads.py`.
- [x] Compare original and final HTTP response bytes, measure first and repeat requests and a previously unparsed Run, and run the affected tests and formatter.

## Verification

Five fresh action-enabled servers served the `lorentzian-knn-btc-1h` page on the real Windows Workspace. Times below are seconds through receipt of the full HTTP 200 body, excluding startup. The original column is one sequence; the final column is the median of five.

| GET | Original cold / repeat | Final cold / repeat |
| --- | --- | --- |
| Run | 3.821 / 0.021 | 0.902 / 0.140 |
| Candidate | 2.004 / 1.975 | 0.266 / 0.268 |
| Idea | 1.550 / 1.578 | 0.039 / 0.037 |

Switching to another historical Run that startup had not parsed took 3.797 s before and 0.860–0.931 s after. Same-Run repeats now check peer evidence instead of trusting a target-only response cache. All 42 final benchmark bodies matched the original bytes. A simultaneous three-route read verified 39 distinct Runs exactly once each. The two targeted pytest batches passed 146 and 92 tests respectively (15 skips); the repository format check passed.

## Verified-read review baseline

On `94f10f6`, the same five-sequence Windows HTTP benchmark measured median
cold/repeat seconds of 1.083/0.159 (Run), 0.303/0.287 (candidate), and
0.050/0.050 (idea). The first switch to another Run took 1.007 s median.
All 40 response bodies passed the harness checks. On a separate temporary
fixture, direct `load_run` rejected changed evidence, but the next Studio read
did not raise `AutoQuantValidationError` when size and write time were preserved.
