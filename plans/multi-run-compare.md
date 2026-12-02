# Multi-Run same-authority comparison

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/60
- Related design: [[docs/design/run-comparability]],
  [[docs/design/research-selection-integrity]],
  [[docs/design/selection-adjusted-research-evidence]] and
  [[docs/design/desk-trial-families]].

## Outcome

A person in Studio and an Agent reading CLI JSON compare two to four immutable
Runs through one Core contract. The comparison opens only when every Run has
the same evaluation authority. Otherwise it refuses and lists, for each Run,
exactly which protocol fields differ from the reference Run. A comparable set
shows every Run's value per metric, marks the best and worst value per row by
the metric's declared direction for display only, and shows the desk trial
count of the compared family.

## Context

AutoQuant is an RD-Agent-style research loop. Its comparison is evidence that a
human reviewer (Studio) and the Agent (CLI JSON) read from the same Core
projection. Issue #6 ([[plans/run-history-compare]]) shipped exactly two Runs:
`compare_protocols(a, b)` in `autoquant/run_compare.py`, the Studio endpoint
`GET /api/v1/run-compare?project=P&a=A&b=B[&projectB=Q]`, and the Compare page.
There was no CLI command. A researcher who keeps a baseline and two or three
candidate edits under one Study had to open several pairwise pages, and nothing
put the desk-wide trial count beside the numbers.

## Scope

### In scope

- Core N-Run protocol decision for 2 ≤ N ≤ 4 that reuses the 2-Run reasons
  per Run, plus metric rows with declared direction and display-only
  best/worst marks.
- Desk trial-family count for the compared Runs from the existing
  `family_state` projection.
- `aq run compare` (CLI text and JSON) and the Studio endpoint/route/view with
  up to four columns, overlaid cumulative curves and a refusal state that
  lists the differing fields per Run, in English and Chinese.
- Backward compatibility of `compare_protocols`, `compare_runs` and the 2-Run
  `?a=&b=` endpoint payload.

### Out of scope

- Any overall winner, aggregate score or ranking across rows.
- Equivalence registries across Studies or relaxed protocol matching.
- Assistant broker allow-list entries for the new command.
- Comparison of more than four Runs.

## Acceptance

- [x] Core accepts 2, 3 and 4 Runs and rejects 1 and 5 with a stable error.
- [x] Any authority difference refuses the set; each non-reference Run lists
      exactly the fields that differ from the reference with the 2-Run reason
      words (`different`, `missing`, `same-run`).
- [x] Comparable sets publish per-metric values, declared direction and
      display-only best/worst; no overall winner or aggregate exists.
- [x] The desk trial count of the compared family is published and shown
      beside the metric table.
- [x] CLI JSON and Studio read the same Core payload; the 2-Run API payload and
      `compare_protocols` output are unchanged (tests).
- [x] Studio shows up to four columns, overlaid curves and a refusal state in
      both languages; Run history allows selecting two to four Runs.
- [x] Targeted Python tests, typecheck, UI tests, i18n check, build, doc links and
      real-browser screenshots pass.

## Work

- [x] Core `compare_protocol_set` and `autoquant/run_set_compare.py` payload.
- [x] `aq run compare` command, capability descriptor and CLI docs.
- [x] Studio endpoint mode `?project=P&run=A&run=B…` beside the legacy mode.
- [x] Studio route `c`/`d` parameters, N-column page, curves, refusal state.
- [x] Python and frontend tests.
- [x] Design and Studio documentation.
- [x] Verification and screenshots.

## Findings and decisions

- 2026-11-30 — No overall winner and no aggregate score. Best/worst marks are a
  per-row reading aid computed from the declared direction; they carry no
  selection, promotion or trading authority. Candidate selection stays
  validation-only through the fixed Judge and Experiment verdicts
  ([[docs/design/research-selection-integrity]]). A weighted cross-metric
  score would be a new, unaudited selection rule.
- 2026-11-30 — The first Run is the reference. Every other Run is checked with
  the unchanged pairwise `compare_protocols(reference, run)`, so a 2-Run set
  reproduces the 2-Run reasons exactly. A field-level union lists each
  differing field with all N values and the Runs that differ.
- 2026-11-30 — A Run repeated in the set is refused as `same-run` for the
  repeated position, matching the 2-Run endpoint.
- 2026-11-30 — Direction is declared per metric in Core: the objective row
  follows `objective.direction`; returns, drawdown (a non-positive number, so
  closer to zero is higher), rank IC, ICIR, HAC t and hit rate are
  `higher`; volatility and observation count have no direction and are never
  marked, because the metric catalogue describes volatility as size, not
  quality.
- 2026-11-30 — The HAC p-value was first declared `lower`. On the copied
  sample desk it marked Run A (mean rank IC −0.031, p 0.52) "best" over Run B
  (IC +0.019, p 0.62): the p-value is two-sided and ignores the IC sign. It
  now has no direction and is never marked.
- 2026-11-30 — The Studio bundle under `autoquant/studio_app/` is committed
  separately from the source change, because the concurrent Studio work on
  the main branch also rebuilds it; after merging both, rebuild once
  (`pnpm run build`) instead of resolving hashed bundle files by hand.
- 2026-11-30 — Test-audit rows keep their direction but are never marked
  best/worst, so a visible test number cannot read as a selection hint.
- 2026-11-30 — The trial count is the existing desk family `deskTrialCount`
  for each distinct family among the compared Runs, with the Runs it covers;
  Runs outside a Workspace or without a fingerprint are listed as unresolved.
- 2026-11-30 — The 2-Run `?a=&b=` endpoint keeps its exact payload. The N-Run
  mode is selected by repeated `run` parameters on the same path and returns
  kind `autoquant-run-set-comparison`.

## Verification

Windows Server 2025 worktree, `uv` 0.12.5, Node 26.12.1, pnpm 12.21.0. The
repository's Python suite is `unittest`; pytest is not in the project
environment, so the targeted modules ran under `unittest`.

- `uv run python -X utf8 -m unittest tests.test_run_set_compare
  tests.test_run_compare tests.test_run_history tests.test_factor_redundancy
  tests.test_cli.AgentCliTests.test_capabilities_describe_every_public_command
  tests.test_cli.AgentCliTests.test_capabilities_summary_and_single_command_views`:
  exit 0, 54 tests. The new module covers N=2/3/4, mixed-authority refusal per
  Run, N=0/1/5 rejection, `same-run`, direction and marks, test-audit gating,
  trial families, unchanged 2-Run Python/endpoint payloads, CLI JSON equal to
  the Studio payload, and CLI usage exit 2 for one and five Runs.
- `uv run python -X utf8 -m unittest -v tests.test_cli`: exit 0, 27 tests.
- `uv run python -X utf8 -m unittest -v tests.test_studio`: exit 0, 22 tests.
  A first combined `tests.test_studio tests.test_cli` run, started while a
  screenshot Studio server and browser daemon were still running, reported
  one error and hit the 1800 s `timeout` (exit 124); each module passed when
  rerun alone.
- `uv run python -X utf8 scripts/check_doc_links.py`: exit 0, 2173 links.
- In `studio-app`: `pnpm run typecheck` exit 0; `pnpm run test:ui` exit 0,
  165 tests; `pnpm run check:i18n` exit 0, 0 raw strings, 0 missing catalogue
  entries; `pnpm run build` exit 0 (`index-DKuK2lqK.js`,
  `index-Bm7nVqn1.css`).
- CLI on the repository desk:
  `aq run compare . --run run-20260801T190954461897Z-2e8462aa4547 --run run-20260801T200541529080Z-beb54535a432 --run run-20260801T212920787441Z-4fafdd0a9412`
  exit 0, comparable, desk family `tf-994f1f406122c91b` with 2 trials;
  one `--run` exit 2 (`cli.usage`).
- Browser evidence: the sample desk copied to
  `D:/tmp/aq-studio-shots/compare/ws`, two extra factor Runs executed there
  (`run-20261130T090822731783Z-56ba35b6985a`, 5-bar momentum;
  `run-20261130T090843196926Z-9adec130f2e8`, 20-bar), served with
  `aq studio serve … --port 8961`, driven by gstack's headless Chromium at
  1440x900. No console errors on the 3-Run, refusal, 2-Run and Run history
  pages. Screenshots in `D:/tmp/aq-studio-shots/compare/`:
  `compare-3run-en.png`, `compare-3run-zh.png`, `compare-refusal-en.png`,
  `compare-refusal-zh.png` (4 Runs: C differs in Study, D in five fields) and
  `history-3-selected-en.png` (Compare 3 Runs enabled).
- Not run: the full `unittest discover` suite and `pnpm run smoke`.

## Progress log

- 2026-11-30 — Plan created; implementation started on the worktree branch.
- 2026-11-30 — Core, CLI, Studio endpoint, route, view, tests and docs landed
  on the worktree branch; HAC p-value marking removed after the browser
  evidence showed it misleading. Awaiting merge and index by the parent.
