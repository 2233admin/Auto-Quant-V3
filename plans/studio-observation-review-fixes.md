# Studio observation review fixes

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]]

## Outcome and scope

Studio distinguishes the recorded market-data identity from a fresh byte check, and hidden or invalid Run evidence from evidence never published. PR #108 changes the backend and records file sizes and Project kinds on new manifests. It does not change Judges, existing evidence or the application bundle.

## Acceptance and work

- [x] Cold Project and Workspace GETs opened no CSVs. Same-size substitution passed the qualified snapshot but failed the byte GET and all three strict actions. Resizing or deleting a recorded file invalidated the snapshot.
- [x] Factor and Portfolio rows distinguished invalid from unpublished evidence. A hidden Run returned a reason and HTTP 409; a verified pre-integrity Factor page returned HTTP 200. A hidden custom score disappeared from free text without metric layers.
- [x] A real candidate import did not invalidate a variant seed, but unrelated extra files did. The Workspace listed both archives with their manifest kinds and the selected Project GET listed only its own.
- [x] The operator contract, serial module tests, repository formatter and doc links were verified.

## Findings and decisions

Snapshots must not parse or hash normalized bars. File metadata can disprove the recorded identity, but matching names and sizes cannot prove it. An explicit check or an action is the boundary for byte verification.

The earlier snapshot formats have hashes but no lengths. New materializations
record lengths; older manifests are not rewritten or guessed. Project manifests
likewise lacked a display kind: a new optional field preserves explicit values,
including a null archive classification when a legacy manifest has no field.
The Factor-page legacy exception does not change compact audit gates.

## Verification and completion

PR #108 verification covered 153 tests in 18 separately run unittest modules.
The full Windows discovery ran 1,188 tests (15 skipped). Three integration
fixtures assumed the old manifest shapes. The corrections preserve both
platform-specific golden hashes for every original snapshot field, add the
sample Project's display kind and supply the marker in the host test's input.
No Judge, Run or market-data fixture was regenerated. The Windows baseline
checker reran all three after correction: zero persistent failures, zero known.
The 331-file Ruff format check and all 2,342 documentation links passed.
