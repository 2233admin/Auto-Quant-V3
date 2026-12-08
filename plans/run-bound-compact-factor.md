# Run-bound compact Factor evidence

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/factor-evidence-explorer]], [[docs/design/session-decision-matrix]]

## Outcome and context

A Factor card identifies its Run and reports the same validation gross spread as that Run's tear sheet. The previous card selected the newest Run and used the legacy terciles even when the Study declared five groups.

## Scope and acceptance

- [x] Prefer the declared gross path and full-split statistics. Label the historical three-group fallback and preserve the audit gate.
- [x] Freeze a verified annualization basis on new Factor intake; never infer it at read time or rewrite a Study.
- [x] Bind the library card to the verified Session leader, identify the latest Run separately and keep history Run-specific.
- [x] Document and exercise the public projections, compare all four reported Runs read-only, and check tests, formatting and links.

No browser, Judge, Run, verdict rule or accounting changes are in scope.

## Work and findings

The tear-sheet reader already validates gross compounding and derives full-path statistics before sampling. Read these projections rather than calculate statistics in Studio. The Session manifest owns the leader; compact figures cannot select a Run.

The full explorer, paginated history and Session trials share the Run-owned tear-sheet read. History distinguishes each attempt's role at its Session decision from its nullable current role. The first REVERT is the latest attempt at its decision but is not one of today's anchors. The card uses the last Session on the latest Factor Run's Study, as in Core lane discovery.

## Verification

On the four immutable Runs in `xs-momentum-binance-top30-1h`, all four compact validation endpoints matched the published Q5−Q1 indices. The latest Run changed from −6.245614% to +42.216506%; its published index ends at 1.422165055. The library represents the KEEP leader (Supported), not the later REVERT (Inconclusive). The frozen Studies contain no numeric annualization basis. The four Runs remain per-bar only.

The focused Factor suite passed 97 distinct cases; the final role and compact rerun passed 19/19. Pinned Ruff formatting passed on 332 files and 2,347 documentation links resolved.

Windows discovery ran 1,185 cases (15 skipped) and exposed one failure on a same-size edit to the external dataset manifest. In 70 of 100 local temporary-file edits, the content changed without a distinct metadata stamp. Windows now verifies the external manifest bytes instead of accepting a stamp-cache hit. The immutable Run caches are unchanged. All 13 verified-read and Studio read-budget tests passed, and the known-failure checker reran the original failure with zero persistent failures.
