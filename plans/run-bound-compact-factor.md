# Run-bound compact Factor evidence

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/factor-evidence-explorer]], [[docs/design/session-decision-matrix]]

## Outcome and context

A Factor card identifies its Run and reports the same validation gross spread as that Run's tear sheet. The current card selects the newest Run and reduces the legacy tercile projection even when the Study declares five groups.

## Scope and acceptance

- [ ] Prefer the published declared-group gross path and full-split statistics. Label the partition, including the historical three-group fallback, and preserve the audit gate.
- [ ] Freeze a verified annualization basis on new Factor intake; never infer it at read time or rewrite a Study.
- [ ] Bind card figures and development verdict to the verified Session leader and identify the latest Run separately. Keep historical rows Run-specific.
- [ ] Document and exercise the public projections, compare all four reported Runs read-only, and check tests, formatting and links.

No browser, Judge, Run, verdict rule or accounting changes are in scope.

## Work and findings

The tear-sheet reader already validates gross compounding and derives full-path statistics before sampling. Read these projections rather than calculate statistics in Studio. The Session manifest owns the leader; compact figures cannot select a Run.

## Verification

Pending implementation and real-workspace comparison.
