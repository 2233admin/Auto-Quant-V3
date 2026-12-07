# Studio Factor functions

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]], [[docs/design/studio-local-actions]], [[docs/design/factor-evidence-explorer]]

## Outcome and scope

Expose immutable Factor evidence to compare, library, history and Session readers. Compose confirmed local actions from the existing candidate and strict intake workflows. The browser, Judge, Study identities and trial gate are outside the change.

## Acceptance and work

- [x] Trace the temporal hero, lag diagnostics, latest asset values and trial parameter authority to their producers.
- [x] Publish gated curves, exact validation figures, latest values and trial rows; preserve absence on historical Runs.
- [x] Expose parameter variants, restart with draft, archive and presentation metadata. Never rewrite retained evidence or remove archived trials from desk accounting.
- [x] Document the contracts in [[docs/STUDIO]]; verify with focused Python suites, format, link check and a public-surface smoke.

## Findings and decisions

- Archive is a Studio presentation operation; physical removal from Core discovery could remove a counted Project from the family ledger.
- The temporal hero plots rank IC by horizon. It cannot stand in for P&L. The latest-value anchor comes from a finite primary score in the unsampled daily artifact, not the last unpurged bar or an earlier available value snapshot.
- Session rows identify source revisions, not a grid. In the real-child variant test the new baseline retained the selected trial bytes despite a different live draft, the additional horizons `[3,7]`, and four basis points from an explicitly bound cost policy.

## Verification

- Live HTTP comparison of opposite temporal candidates: both Runs matched their own nine hero bars on compare, history and trials. The library matched the newer Run. The validation one-bar values were +0.6746606334841627 and −0.6746606334841627. The final test bar retained no complete asset values.
- The checked-in Portfolio Run yielded 60 trial points, net validation Sharpe −2.65612 and Sortino −3.14816. A Factor Run does not borrow either figure.
- The campaign fixture now waits for the snapshot reader to observe its live state before proceeding. Its old fixed ten-second join expired despite correct running state. The isolated test passed with the synchronized fixture; no Campaign implementation changed.
- The focused selection covered 165 test cases. Its first pass had 163 passes and two failures: the campaign fixture's timing race and a synthetic weekday package incorrectly declared as XNYS. The final serial rerun of both affected files (`test_studio.py` and `test_studio_variant.py`) passed all 24 tests and 28 subtests, without relaxing intake checks. The other 141 selected tests had passed in the original run. Ruff reported 293 formatted files. Documentation links resolved.
