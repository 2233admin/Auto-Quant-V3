# Factor result page R2

- Status: `active`
- Updated: `2026-12-07`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/88 (umbrella
  https://github.com/2233admin/Auto-Quant-V3/issues/86; annualization
  https://github.com/2233admin/Auto-Quant-V3/issues/91)
- Related design: [[docs/design/full-factor-tear-sheet]], [[docs/design/panda-factor-parity]], [[docs/design/factor-evidence-explorer]]

## Outcome

A person reading a Factor Run sees the result-page items that needed a Judge
change or an exporter: IC decay across signal delay, the latest cross-section
of factor values, the hero chart drawn with the 5 or 10 groups the Study
declared, each group's excess over the universe, and a print view saved as
PDF. When the Study declares bars per year, annualized figures appear beside
the per-bar ones; nothing is ever inferred.

## Context

After R1 ([[plans/factor-result-derived-statistics]]),
[[docs/design/panda-factor-parity]] section C had four gaps that published
evidence alone could not close: signal-delay decay (C17) and the latest
cross-section (C21) need the Judge to publish more, document export (C24)
needs an exporter, and the long-short summary (C5) lacked annualized figures
because no verified periods-per-year existed. The owner decided on
2026-12-07 (issue 91) that the caller declares bars per year in the Study.

## Scope

### In scope

- Tear-sheet schema version 2: per-split `signalDelay` and a top-level
  `latestCrossSection` with an optional `ranked` count; the reader accepts
  version 1, early version 2 without `ranked`, and current version 2.
- Studio tear sheet v2: signal-delay figure, cross-section view, the hero
  chart for 5 or 10 declared groups, and the per-group excess columns.
- Print view of the Factor result page, saved as PDF from the browser.
- Caller-declared annualization: Study key `judge.periods_per_year`, the
  `--periods-per-year` flag of `aq study create` and `aq project intake`, the
  Studio Bars per year field, and the annualized blocks in `derived` and
  `spreadSummary`.
- Review fixes: 23 confirmed findings on the core, Studio and print slices.

### Out of scope

- C10, a breadth information ratio; it waits for the owner's decision.
- Inferring bars per year from timestamps, interval names or calendars.
- A server-side PDF file; the export is the browser's own print dialog.
- Parity sections A, B, D and E.

## Acceptance

- [x] New Factor Runs publish version 2 with signal delay and the latest
  cross-section; version 1 and early version 2 Runs still load.
- [x] `latestCrossSection.ranked` stays optional in version 2 and is checked
  only when present.
- [x] A Study without `judge.periods_per_year` keeps identical bytes and
  `studyHash`; a declared value enters the hash, is checked with one rule by
  the Study parser, the intake, the explorer and the tear-sheet reader, and
  only adds diagnostic annualized figures.
- [x] Studio draws every new number with English and Chinese labels and help;
  Studio computes no statistic.
- [x] Python tests, format check, document links, and the Studio typecheck,
  i18n check and unit tests pass.
- [ ] The print-slice review fixes are merged (by the integrator, in a later
  merge).
- [ ] Browser check of the result page and the print view on a real Run.

## Work

- [x] Core: tear-sheet v2, reader, derived excess block, annualization.
- [x] Studio: hero, cross-section, signal delay, excess columns, Bars per year
  field, print view.
- [x] Review fixes on the core and Studio slices.
- [ ] Print-slice review fixes, landed by the integrator.
- [x] Parity table, design documents, CLI and Studio references.
- [ ] Final completion audit.

## Findings and decisions

- 2026-12-07 — Annualization is caller-declared (owner decision, issue 91):
  return = meanPerBar x P / h, volatility = volatilityPerBar x sqrt(P / h),
  ratio = their quotient; null without a declaration or for an outcome that is
  not a forward return. Diagnostic only.
- 2026-12-07 — The Study key is `judge.periods_per_year`, snake_case like
  every other Study key. Payload fields (`derived.periodsPerYear`,
  `protocol.periodsPerYear`, `spreadSummary.periodsPerYear`) and the Studio
  action parameter `periodsPerYear` stay camelCase, like the rest of the
  payload and the other action parameters (`predictionAssets`). The camelCase
  spelling is an unknown Study field.
- 2026-12-07 — `latestCrossSection.ranked` was added to version 2 after its
  first artifacts, so it stays optional rather than forcing version 3.
- 2026-12-07 — Review: 23 confirmed findings across the core, Studio and print
  slices, all fixed. The core and Studio fixes are on this branch; the print
  fixes are fixed on their slice and land in a later merge by the integrator.

## Verification

Run in the worktree's own locked environment on 2026-12-07 for the Study key
rename, the reader check, the Studio field and the hero readout fix:

- `python -m unittest tests.test_factor_tearsheet tests.test_factor_derived
  tests.test_factor_annualized tests.test_factor_explorer
  tests.test_studio_actions tests.test_intake_quantiles
  tests.test_repository_workspace`: 121 tests pass (685 s).
- The new reader test failed before the reader check (0 crashed with
  `ZeroDivisionError`; out-of-range, boolean, null and NaN values loaded
  silently; a string surfaced as a generic `factor.tear-sheet` error) and
  passes after.
- `ruff format --check .`: 250 files already formatted.
- `scripts/check_doc_links.py`: 2264 double-links resolve.
- `pnpm typecheck`, `pnpm check:i18n` (no missing entry) and `pnpm test:ui`
  (241 pass).
- The parity totals were recounted by a script that counts every section's
  rows by status.
- Not run in this pass: `pnpm build` (the committed bundle is the
  integrator's), a browser check of the result page and print view.

## Progress log

- 2026-12-07 — Plan created after the R2 branch was assembled; Study key
  renamed, reader check, Studio Bars per year field and hero readout fix
  added; parity table recounted.

## Completion

Pending.
