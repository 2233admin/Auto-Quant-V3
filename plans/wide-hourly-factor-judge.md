# Wide hourly Factor Judge

- Status: `completed`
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
- [x] Match the reference on real and generated panels; retain oracles for ties, missing data and reductions.
- [x] Declare any size-derived time budgets at intake only and test the wide shape.
- [x] Verify an actual Session and inspect the baseline Run, hashes and any change in Judge identity.

## Findings and decisions

- The Project lists both Python Judge files in `judge.paths`; runtime substitution is not an optimization seam. Existing code may call faster Core functions, but newly extracted functions require explicit source rebinding.
- On the byte copy, the first full rank pass alone took 23.882 s. In a separate 1,000-row profile (2,478,073 Python calls), `dropna` cost 0.582 s of 1.617 s, DataFrame construction 0.276 s, ranks 0.218 s and Series correlation 0.168 s. This candidate needs more than 100 such passes. A newly bound Judge is necessary; `studyHash` hashes the definition, not the Judge bytes. Re-intake the identical package to disclose the new `judgeHash` and combined input hash.
- The first full instrumented replay with batched IC completed all eight artifacts, including the legacy tear sheet. The latter alone took 64.42 s; speeding up the first rank call did not solve the deadline. The installed tear-sheet library must preserve its distinct `corrwith` normalization.

## Verification

On a verified copy of `xs-momentum-binance-top30-1h`, only the two fixed Judge
sources were migrated before its first Session. The 974,460 asset-bars, four
components, five groups, five declared horizons and full 48-lag paths were
unchanged. The fresh preflight passed in 2.655 s. Run
`run-20261207T202650938836Z-aa0e94d88dc1` **succeeded** in 40.671 s at the
unchanged 60 s deadline. Its four-hour validation mean rank IC was
`-0.0381237806116026` (6,492 validation timestamps). No Experiment or holdout
was run; the verdict concerns execution, not promotion or trading.

| Inclusive phase, one real-panel diagnostic replay | Original (s) | Migrated (s) |
| --- | ---: | ---: |
| Load calls across 30 assets | 15.882 | 10.454 |
| Build panel | 0.673 | 0.783 |
| Candidate + repeat and prefix audits | 9.621 | 7.929 |
| Component evidence | 1848.160 | 5.095 |
| Qualification | 423.151 | 0.771 |
| Legacy tertiles (five passes) | 108.521 | 0.343 |
| Compute and publish tear sheet | 46.185 | 6.417 |
| Collect validation pairs | 1.934 | 0.118 |
| Whole instrumented replay | 2748.922 | 68.395 |

The diagnostic replay bypassed only the external deadline, not any scientific
work. The original made 104 per-date rank passes (2,255.400 s inclusive,
overlapping component and qualification time). The migrated trace spent
26.908 s in CSV publication under load; this is not the governed Run timing.
With the same diagnostic input hash and `PYTHONHASHSEED=0`, the output JSON
and all eight artifacts matched the original byte for byte. Output JSON
SHA-256: `9b601a5c49fcd174a59c5ebedef9ef0447964883dcca1d259f6e75ac26388b26`.

The generated 30 × 32,000-hour end-to-end regression passed at its 60 s
subprocess bound. Focused pytest: 113 passed, 433 subtests passed. Real-panel
fresh-process timings with the original reference replay still active were
34.297–64.828 s (five runs, median 38.016 s). These do not measure the
30 s quiet-machine target.

With no other verification or benchmarks from this task running, five fresh
processes on the second local NVMe completed in **27.718 s median** (25.688–
32.734 s); all five reproduced the original output JSON and eight artifact
files exactly. On the original temporary volume the five-process median was
58.391 s (49.656–80.297 s). These are sequential, not simultaneous drive
measurements: they establish sensitivity to the host and storage conditions,
not a guaranteed deadline or a controlled comparison of SSD models.

An independent re-intake of the original package with `--quantiles 5`
reproduced the original dataset, snapshot, request and Study definition hashes.
The data, candidate, strategies and Study files matched the original bytes.
Running the **old** copied scripts with the **new** Core on a separate copy
still hit the 60 s deadline; ordinary installation is not a template migration.

## Completion

Runtime `b41f1c3` passed the five-bin wide regression. Windows discovery ran
1,122 tests with 15 skips, two failures and one error on the first pass.
All three passed on the known-failure checker's rerun; it exited 0 with no
persistent failures. Ruff 0.15.21 format checked 304 files. The original
Project retained all 199 files byte for byte and still had no Runs or Sessions.
