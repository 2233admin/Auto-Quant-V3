# Factor research pages

- Status: `active`
- Updated: `2026-12-07`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/90
- Related design: [[docs/design/panda-factor-parity]], [[docs/design/panda-display-gap-matrix]], [[docs/design/idea-verdict-card]], [[docs/design/factor-to-portfolio-conversion]], [[docs/design/product-capability-map]]

## Outcome

A person researching a factor in Studio can find it in the library by market,
name, asset or dataset, edit its code in a highlighted editor that shows the
Study's frozen parameters and an honest check state, read its versions with a
code diff, browse and pick Runs for comparison on one basis, read a tuning
Session as an attempt matrix with overlaid curves, and set every mandate field
Core accepts when turning the factor into a strategy.

## Context

[[docs/design/panda-factor-parity]] lines up 77 factor-research capabilities
of the reference product against this repository. After the result-page batch
(issue 87) the largest remaining display gaps sat in section A, the factor
library and factor object, and section E, factor to strategy and tuning. Six
pages were worked in parallel, one slice per page, then merged, reviewed under
three lenses with an independent check of every finding, and fixed.

## Scope

### In scope

- Factor library: search across more fields, asset-class tabs with counts,
  cards with the mini curve, asset class, dataset frequency and per-bar
  validation numbers.
- Factor editor: highlighted code field with line numbers, a panel of the
  Study's frozen parameters, a check badge that tells a failed preflight from
  a check that did not run, and formula-mode help.
- Versions and analysis history tabs on the factor page, with a read-only
  route for the two source texts of an Experiment.
- Run history: lane tabs with counts, an asset-class filter, selection of up
  to four Runs with protocol differences marked before Core answers.
- Tuning: attempt matrix in evaluation order, overlaid published curves for
  picked attempts, a run chart of the objective, and the trial count.
- Factor to strategy: every mandate field Core accepts, bounds mirrored from
  Core and held to it by a test, and a confirm step that lists what is frozen.
- Read-side payload additions these pages need: dataset and per-bar spread on
  the library row, asset class and base interval on the run-history row, the
  dataset's base interval for the parameter panel.

### Out of scope

- Any change to what a Judge evaluates or to a Study contract.
- A user-declared tuning grid, one-click apply of a best attempt, restoring a
  version, top-N selection, weighting schemes, minimum holding and stop
  rules, a formula operator language. Each changes a research contract and
  waits for an owner decision in issue 86.
- The AI iteration surfaces (package I), which follow the host.
- Analysis parameters (package P, issue 92) and the result page (issues 87,
  88 and 91).

## Acceptance

- [ ] Each page shows only what Core publishes; no statistic is computed in the browser.
- [x] No page offers a control that changes research state outside the existing action flow.
- [x] Test-split evidence stays behind the existing gate on every new surface.
- [x] Every new string is bilingual; new numeric cells have catalogue entries where the audit covers the page.
- [x] Every confirmed review finding is fixed or recorded here with the reason it stands.
- [ ] Python tests, format check, document links, and the Studio typecheck, i18n check, unit tests and build pass; the built bundle is committed.
- [ ] Browser check of each page on a Workspace with a Session that holds kept, reverted and crashed attempts.
- [x] The parity table and the design documents describe what shipped.

The first item stays open: the grouped Factor library view still averages
validation rank IC per verdict group in the browser
(`studio-app/src/library/FactorLibrary.tsx:111`, `meanOf` in
`studio-app/src/library/libraryView.ts:79`). That mean predates these pages
(direction H batch 2); it is recorded here, not changed.

Evidence for the ticked items, read at `8d37430`:

- Research state: the Versions and Analysis history tabs are read-only
  (`studio-app/tests/factor-versions.test.tsx:414`); Run history and tuning
  picks are page state only; the factor editor saves and checks through the
  existing candidate save and `session.check` actions
  (`studio-app/src/pages/FactorEditor.tsx:195`,
  `studio-app/src/pages/candidateCheck.ts:49`); conversion previews and
  launches the existing `strategy.build` action
  (`studio-app/src/actions/ConvertStrategyDialog.tsx:93`, `:101`).
- Test gate: tuning curves show test only past the shared gate
  (`studio-app/tests/tuning.test.tsx:194`); the parameter panel keeps the
  gate (`studio-app/tests/factor-editor.test.tsx:138`); versions show
  validation-scoped objectives only
  (`studio-app/tests/factor-versions.test.tsx:236`); Run history values are
  validation-only in Core (`autoquant/run_history.py:69`); library curves drop
  test points in Core unless the audit is visible
  (`autoquant/studio_library.py:260`).
- Strings and catalogue: `pnpm check:i18n` reports no unlisted string and no
  missing catalogue entry; `studio-app/tests/factor-versions.test.tsx:357`
  and `:396`.
- Review findings: see the first finding below.
- Documents: [[docs/design/panda-factor-parity]] sections A, D7 and E and the
  documents listed under Progress log.

## Work

- [x] Six page slices in parallel, one worktree each.
- [x] Merge, then review each slice under three lenses with an independent check of every finding.
- [x] Fix confirmed findings; add the read-side payload additions.
- [ ] Rebuild the bundle, run every gate, check each page in a browser.
- [x] Parity table, design documents and Studio reference.
- [ ] Final completion audit.

## Findings and decisions

- 2026-12-07 — Review confirmed 79 findings across the six page slices, 13 of
  them rated important; several describe one defect seen through more than
  one lens. All 79 were fixed. The important ones were: a check that never
  produced a verdict shown as a failed check; a check badge vouching for editor
  text it
  could not prove was the checked file; versions numbered across several
  Studies of one Project; a value column headed by one row's metric; a curve
  labelled as one split while its level compounded from an earlier split; a
  caption claiming a selection split Core had not declared; and a focus ring
  hidden on the leader cell. Each of these seven was re-read at `8d37430`:
  `studio-app/src/pages/candidateCheck.ts:14` (`not-run`), `:49` (sha256
  re-read), `studio-app/src/pages/factorVersionsData.ts:30`,
  `studio-app/src/pages/factorVersionsData.ts:85`,
  `studio-app/src/library/TuningCurves.tsx:56`, and the tests
  `studio-app/tests/tuning.test.tsx:133` and `:263`.
- 2026-12-07 — A later pass found a path escape in the experiment-sources
  route: a directory junction inside a Run's `sources/` is not a symlink to
  `Path.is_symlink()`, so a file read through it could come from outside the
  Run. The route now resolves each source inside its Run
  (`autoquant/studio_versions.py:67`), and
  `tests/test_studio_versions.py:187` builds a junction (a symlink off
  Windows) and expects the refusal. The same `is_symlink()` test still guards
  Project, Session and Run discovery; see Owner decisions.
- 2026-12-07 — The Run history table clipped every cell, so the metric "?"
  definition opened inside its cell and could not be seen. The metric cell
  now lets its popover out, as the pick cell already did
  (`studio-app/src/library/runHistory.css:22`); the other cells keep their
  one-line ellipsis. Checked on a static page carrying the shipped table and
  popover CSS: a point 10px below the row inside the open popover hit the cell
  before the change and the popover after it.
- 2026-12-07 — The existing check helper reported a failed preflight as
  passed, because Core records a failed preflight as a normal result and the
  command exits 0. Both editors now read the result's own status.
- 2026-12-07 — Overlaid tuning curves draw the full published path, as the Run
  comparison page does. Slicing to one split in the browser kept the earlier
  split's compounding in the level, and rebasing there would be a statistic
  computed in Studio.
- 2026-12-07 — The browser diffs the two source texts itself. Core's
  `diff.patch` joins a removed and an added line when a file has no final
  newline.

## Owner decisions not built

Each of these was proposed during the work and deliberately left out,
because it changes a research contract, a Core payload or a workspace-wide
rule. They wait for the owner in
[issue 86](https://github.com/2233admin/Auto-Quant-V3/issues/86).

- A governed tuning grid declared before the first attempt (parity row E4).
  Core records attempts as free-form hypotheses today.
- Portfolio curves in the Run comparison. `/api/v1/run-compare` publishes
  per-Run curves for the Factor lane only, so the tuning page overlays
  Factor attempts only.
- Top-N selection, a weighting scheme, a minimum holding period and stop
  rules in the factor-to-strategy mandate (parity row E1).
- A `mandateBounds` payload from Core. The dialog mirrors Core's bounds in
  `studio-app/src/actions/strategyMandateBounds.json`, held to Core by
  `tests/test_strategy_mandate_bounds.py`, and the 240-bar RL floor is
  written into the dialog text
  (`studio-app/src/actions/ConvertStrategyDialog.tsx:141`).
- `aq candidate restore`: restore a chosen version rather than only the
  leader (parity row A14). It is a new research step that counts as a trial.
- A formula operator language (parity row A9). The formula mode is one pandas
  expression wrapped by `studio-app/src/pages/ideaEditor.ts:6`.
- The candidate check state published in the snapshot. Today the badge
  holds only the verdict of a check this page ran, for the text it ran on.
- A `candidateKind` field. Studio tells an expression candidate from Python
  only by matching its own adapter text
  (`studio-app/src/pages/ideaEditor.ts:2`).
- Workspace-wide directory-junction hardening. Project, Session and Run
  discovery refuses entries by `is_symlink()`
  (`autoquant/workspace.py:535`, `autoquant/sessions.py:1817`,
  `autoquant/runs.py:1925`), which a Windows directory junction passes.

## Verification

Run by this documentation pass at `8d37430` plus its changes, from
`studio-app/`:

- `pnpm typecheck`: exit 0.
- `pnpm check:i18n`: exit 0, `{"strings":0,"files":0}`,
  `{"coreEnums":104,"missingEnums":0,"missingCatalog":0}`.
- `pnpm test:ui`: exit 0, 301 pass, 0 fail (301 pass before the Run history
  cell change as well).
- `.venv\Scripts\python scripts\check_doc_links.py` from the worktree root:
  exit 0, every documentation double-link resolves.

Run by the integrator, results recorded in the PR: Python tests,
`ruff format --check .`, `pnpm build` with the rebuilt bundle committed, and
the browser check of each page.

## Progress log

- 2026-12-07 — Plan created after the six slices were merged and reviewed.
- 2026-12-07 — Run history metric popover unclipped. Parity table sections A,
  D7 and E recounted (43 have, 23 partial, 11 missing). Updated
  [[docs/STUDIO]], [[docs/design/panda-display-gap-matrix]],
  [[docs/design/product-capability-map]], [[docs/design/idea-verdict-card]],
  [[docs/design/factor-to-portfolio-conversion]],
  [[docs/design/shinka-frontend-parity]],
  [[docs/design/studio-information-architecture]],
  [[docs/design/studio-design/DESIGN]], [[docs/design/factor-evidence-explorer]]
  and [[plans/caller-owned-decision-cadence]].

## Completion
