# Factor result page derived statistics

- Status: `active`
- Updated: `2026-12-07`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/87
- Related design: [[docs/design/panda-factor-parity]], [[docs/design/full-factor-tear-sheet]], [[docs/design/factor-evidence-explorer]]

## Outcome

A person reading a Factor Run sees the per-group statistics table, each group's
index relative to the universe, the IC histogram, IC tail shares, IC
autocorrelation, Pearson IC dispersion and mean rank turnover, on existing
Runs, without a Judge change.

## Context

[[docs/design/panda-factor-parity]] lines up 77 factor-research capabilities
of the reference product against this repository. Section C, the result page,
had nine gaps that can be closed from evidence a Run already publishes: the
per-bar IC rows and the full tear-sheet group path. The path carries group
sizes, so the universe mean is exact as a size-weighted mean of group means.

## Scope

### In scope

- `autoquant/factor_derived.py`: pure reductions of verified published rows.
- `icDistribution` in the Factor diagnostics payload and its JSON Schema.
- `derived` on every tear-sheet split, computed before thinning.
- Studio drawing of the new numbers with bilingual metric help.
- The parity table and design documentation.

### Out of scope

- Any Judge or template change. Signal-delay IC decay and a latest
  cross-section need one and belong to package R2 in issue 86.
- Annualized statistics. The standing decision is that no verified
  periods-per-year exists; changing it is an owner decision in issue 86.
- Report export.

## Acceptance

- [x] Core publishes `icDistribution` for train, validation and test, rank and Pearson.
- [x] Tear-sheet splits carry `derived`; path rows carry the universe and relative indices.
- [x] Statistics come from the full path; thinning changes none of them.
- [x] The HAC t statistic equals the Judge's `hac_inference` on the same series.
- [x] Non-return outcomes get null compounded fields; absent cost model gets a null net block.
- [x] Studio draws every new number with English and Chinese metric help.
- [x] Python tests, format check, document links, and the Studio typecheck, i18n check, unit tests and build pass; the built bundle is committed.
- [x] Browser check of the result page on a real Run.

## Work

- [x] Core module, payload wiring, schema and tests.
- [x] Studio types, figures, table, catalogue and tests; rebuild the bundle.
- [x] Parity table, design documents, CLI and Studio references.
- [ ] Final completion audit.

## Findings and decisions

- 2026-12-07 — The Judge publishes cumulative path values as indices from 1,
  not as returns from 0. The derived universe and relative curves use the same
  convention. A test against a real Run caught the mismatch.
- 2026-12-07 — Derived values are computed read-side so existing Runs gain
  them. The cost is that they are not content-locked artifacts; they are
  deterministic reductions of locked ones and say `diagnostic-only`.
- 2026-12-07 — The IC tail threshold is fixed at 0.02 and the histogram at 20
  bins. Both are returned in the payload so a reader never assumes them.

## Verification

- `python -m unittest tests.test_factor_derived`: 11 tests pass.
- `python -m unittest tests.test_factor_tearsheet tests.test_factor_explorer tests.test_factor_redundancy`: 37 tests pass.
- `python -m unittest tests.test_studio_actions`: 47 tests pass in the
  worktree's own locked environment. Run from another checkout's environment,
  one end-to-end test fails with `session.harness-stale`, because the child
  process then loads that checkout's package.
- `ruff format --check .`: 249 files already formatted.
- `scripts/check_doc_links.py`: 2256 double-links resolve.
- `pnpm typecheck`, `pnpm check:i18n`, `pnpm test:ui` (206 pass), `pnpm build`.
- Browser, a fresh Factor Lab Run served by `aq studio serve`: the statistics
  table, the IC tiles, histogram and autocorrelation show the same numbers as
  `aq run factor --json`; no console error; the page does not scroll sideways.

## Progress log

- 2026-12-07 — Plan created; Core part implemented and tested.
- 2026-12-07 — Studio part, documentation and browser check done.

## Completion

Pending.
