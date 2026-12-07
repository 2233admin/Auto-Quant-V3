# Studio follow-up 95

- Status: `completed`
- Updated: `2026-12-07`
- Related design: [[docs/design/idea-verdict-card]], [[docs/design/factor-redundancy]], [[docs/design/studio-localization]].

## Outcome and scope

Correct the nine review findings from the Factor research pages and the five observed content inconsistencies. Keep the Judge, immutable Runs, action authority and packaged Studio bundle unchanged.

## Acceptance and work

- [x] The source-cache HTTP regression and the Studio tests cover all nine review findings, including a pending check when the editor switches Sessions.
- [x] Both editors quote the selected Session ledger. Tuning quotes the evaluated Run count even when the displayed matrix is capped.
- [x] Same-Project peers retain their published rank and Run id. Core group methods use the catalogue; drawdown uses the same rounded-zero convention in the headline and tiles.
- [x] Locked dependency installs, 56 Python tests, Ruff formatting, documentation links, Studio typecheck and i18n, 355 UI tests, the production build and all 24 browser routes passed. The browser also verified that a late check cannot mark the next Session.

## Decisions

The redundancy design admits distinct sources from a standalone Project. A peer may be newer than a historical target, so Studio must identify another Run rather than assume an earlier Run. Existing Core fields distinguish Session `candidateTrials` (no baseline), `evaluatedRuns` (includes baseline), and family `uniqueSourceTrials`; none is a budget.
