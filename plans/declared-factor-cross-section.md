# Declared Factor cross-section, analysis window and measured progress

- Status: `active`
- Updated: `2026-12-07`
- Related design: [[docs/design/declared-factor-cross-section]], [[docs/design/caller-owned-factor-population]], [[docs/design/factor-qualification-funnel]]
- Tracker: [Package P, issue 92](https://github.com/2233admin/Auto-Quant-V3/issues/92)

## Outcome

A researcher can fix a daily Factor Study's window and per-bar evaluation population before the first trial, then trace the validation rank IC back to the declared transforms, the caller's table and the pairs actually evaluated. CLI and Studio report the same protocol and limits. A result can seed a new idea, not change the Study that produced it.

## Context

The Factor Population fixes prediction assets, but the packaged asset list does not say which names belonged to an index on a historical date. Candidate code can change its output but cannot declare evaluation authority. Package P gives that authority to the Study. The gaps and their current statuses remain in [[docs/design/panda-factor-parity]]; a plan is not evidence of parity.

## Scope

### In scope

- Trim daily Factor Lab snapshots at intake; bind the effective window and an optional `judge.cross_section` before evaluation.
- Validate and freeze one caller table; offer an offline composer for interval and snapshot CSVs. Apply dated eligibility, fixed percentile tails and caller-group demeaning in the Judge.
- Publish and verify per-bar and split accounting, refuse mismatched echoes and Portfolio conversion, compare frozen parameters by name, and disclose cross-Study split overlap.
- Share creation controls between the Studio idea form and data wizard; render Core's evidence and actual job marks in English and Chinese.

### Out of scope

- No constituent fetcher, futures chain, roll or calendar, 200-plus-name A-share acquisition trial, larger `aq data check` file limit (128), or dataset above 256 names for a declaration. The existing 120-row minimum also applies to non-prediction members.
- No price- or symbol-derived membership, suspension, special treatment, listing date, limits or calendar; no numeric exposures, style/size/market-cap/Barra regression, z-score, MAD/sigma, asymmetric or free tails.
- No stride, non-overlapping holding path, next-open outcome, direction switch or “apply best”. Annualisation already belongs to `judge.periods_per_year`; only wizard access and protocol comparison are in scope.
- No loss budget or warning cutoff, tie-aware buckets, tear-sheet schema 3 or delayed-path tie accounting. Portfolio, RL and preflight do not consume the declaration. Factor stage, qualification stage and development verdict retain their meanings.
- No candidate process isolation, pinned-Judge refresh, changes to the template `program.md` or `factor_diagnostics.py`, sample Project edits, or rewriting prior Runs.
- No edits to an existing Study, Studio table uploads or table editor, intraday or temporal/two-asset declared Studies, or ragged V4 intake in the Studio idea form.
- No predicted split lineage at intake, change to the trial-family fingerprint, cross-family budget aggregation, SSE progress stream or CLI progress interface.

## Acceptance

- [ ] CLI and Studio create a new Study from a supported window and declaration. Untouched inputs retain the original Study and intake bytes, Study hash, eight artifact kinds and readable sample Runs. The first Run freezes the window and declaration even outside a Session.
- [ ] On a real declared Run, an independent computation reproduces the validation primary-horizon mean rank IC. The ninth artifact reconciles counts to availability on every bar. Old Judges, bad echoes, edited evidence and unsupported bindings fail explicitly.
- [ ] A declared Run retains its Factor diagnosis and verdict but cannot qualify for Portfolio or convert even when diagnostics are skipped. Compare names changed parameters without relaxing comparability; overlap reports both directions across families.
- [ ] Studio displays Core's preview, source limits, counts and measured stages; it computes no statistic. Missing marks are not completed stages. A new idea preserves question and prediction assets rather than overwriting the source Study.
- [ ] The Core regression gate finds no new failures and `tests/known_failures.json` stays unchanged. New modules meet the structural gates; both Studio changes pass type, localization, UI, bundle and route-smoke checks. Runtime bounds and real-template proof belong to W3 and W10.

## Work

The table is in integration order within each wave. Items in one wave have separate file ownership. Test identifiers refer to the Package P acceptance cases; case 33 is now 25c.

| Wave | Item | Depends on | Deliverable and proof |
| --- | --- | --- | --- |
| 1 | W0 · Plan and design | None | Index the plan and design; align the population, qualification and eight parity rows without upgrading their statuses. |
| 2 | W1 · Table and declaration contract | W0 | Standard-library shape, canonicalization, binding, freeze and breadth checks; cases 6, 7, 7b, 8. |
| 2 | W2 · Progress writer and package marks | W0 | Best-effort writer; Factor runtime and tear sheet import only `progress` as a new dependency. Case 34 and existing runtime, tear-sheet and annualisation tests. |
| 3 | W4 · Study contract | W1 | Optional key, schema, keyword construction and golden absent-key identity; cases 1–5 and unchanged quantiles, annualisation and repository tests. |
| 3 | W3 · Cross-section engine | W1, W2 | Cases 9, 9b, 10–19: mask before fit, scale invariance, paired ties and deterministic outputs; full transform and publication on 256 assets × 2,500 bars in at most 6 s. No pinned Judge imports. |
| 3 | W13 · Offline table composer | W1 | Interval and dated-snapshot CSVs produce canonical tables. Materialize both Skill mirrors, verify registry and Skill counts (19 to 20); no network access. |
| 4 | W6 · Intake, window and CLI | W1, W4 | Cases 30–32, 32b: cut and verify snapshots, bind table, preview refusals and expose schema and capabilities. Use a fixture Judge until W5; the unsupported real Judge must refuse a declaration. |
| 4 | W7 · Protocol diff and overlap | W4 | Cases 29, 29b: frozen history rows feed both compare paths and bounded two-way overlap; leave `run_compare.py` and its exact contract unchanged. |
| 4 | W5 · Judge and harness | W2, W3, W4 | Cases 20–23, 25, 25b, 25c: independent IC, components, symmetric echo, freeze and progress neutrality. Keep the Judge at 2,657 lines with eight double blanks and preserve pinned files. |
| 5 | W9 · Studio server | W2, W6 | Case 35: scoped marks, unchanged default argv, 422 for unknown parameters, field-level issue code and path. Wizard accepts `quantiles`, `periodsPerYear`, `window`, `crossSection`. |
| 5 | W8 · Reader and handoff | W1, W5, W7 | Cases 26–28 on wired Runs: reject tampering, verify old Runs, close conversion and downstream gates, separate redundancy peers; do not extend the closed diagnosis schema. |
| 6 | W10 · End-to-end proof and release notes | W5, W6, W8 | Case 24: real CLI intake, real Judge, tear-sheet, explorer and accounting readers; 256-asset declared Run succeeds within the 60 s Judge timeout. Update STATUS, CHANGELOG and this plan's verification. |
| 6 | W11 · Studio creation form and bundle | W9 | Creation half of case 36: shared form, omitted defaults, preview and disabled rules; rebuild and commit the bundle. |
| 7 | W12 · Studio results, compare and progress | W8, W9, W11 | Remaining case 36: new idea, locked facts, overlap, handoff and measured stages. Test all 20 metric ids with bilingual `label`, `definition`, `read`, `core`; update Studio docs and bundle. |

Each item rebases on `feat/param-pack` before integration. W10 owns subsequent plan verification; W11 then W12 own the shared Studio API, locales and bundle. Run the full known-failures check after each wave. Merge to mainline once after W12: each Core merge can stale a Session on the integration branch, but mainline desks see one Harness change.

Core items W1–W10 and W13 require the repository format and link checks plus `scripts/check_known_failures.py` with no baseline edit. New Core modules must stay within 800 non-empty lines and cannot exceed both 25 functions and 400 non-empty lines. `code-intel sentrux check autoquant` must pass without re-saving the baseline. W11 and W12 each run `pnpm run typecheck`, `pnpm run check:i18n`, `pnpm run test:ui`, `pnpm run build`, `git diff --exit-code -- autoquant/studio_app` after committing the bundle, `pnpm run smoke`, and `code-intel sentrux check studio-app/src`.

## Findings and decisions

The following decisions are adopted for issue 92.

| ID | Decision |
| --- | --- |
| D1 | Demean within caller groups only. The existing one-style residual diagnoses the declared factor; it is not a second preprocessing option. |
| D2 | Omit a z-score key: a per-bar positive affine rescaling supplies no new ranking or group partition. |
| D3 | Allow symmetric percentile tails of 100, 250 or 500 basis points only; no MAD or sigma controls. |
| D4 | Block Portfolio transfer for masks as well as transforms. Preserve the declared factor's stage and verdict; set `qualifiesForPortfolio` false and refuse `aq project from-factor`. |
| D5 | Permit declared partial coverage; label it “Dataset subset” and report the fraction of table member-days covered. |
| D6 | Require `--allow-static-universe` for derived constant membership, freeze the value, and always disclose survivorship risk, even for a genuinely quiet short window. |
| D7 | Keep the 256-asset limits. A separate issue must measure 300/500-name Judge times before coordinated cap changes in runtime, explorer, tear sheet and data check. |
| D8 | Complete-universe claims evaluate the complete research universe as eligible on each bar under the Study's declared cross-section; the candidate cannot narrow it. |
| D9 | Offer `one-price-bar` under that name only. Equality of the bar's high and low is not a limit-lock test. |
| D10 | Ship the caller table, validator and no-network composer, not a constituent fetcher or futures support. |
| D11 | Use a new Project for a declared Study rather than refreshing the Judge of an existing Project. |
| D12 | Leave ragged V4 in the Studio idea flow to a follow-up; use the CLI for those membership Studies. |
| D13 | Keep the trial-family fingerprint. Rewording the question or changing the asset lists can start a new budget; data-keyed overlap reports do not combine budgets. |
| D14 | Use snake_case `judge.cross_section` beside `judge.periods_per_year`. |
| D15 | Use `uiText` and `zh-CN.json` for checked Studio translations, not unchecked `tr(en, zh)` pairs. |
| D16 | Track Package P under issue 92 in the eight affected parity rows. |
| D17 | Enforce the template Judge's 2,657-line ceiling with a test. |
| D18 | Refuse declaration or window changes against the first Run of any Study id, including a failed first Run and Runs outside Sessions. Do not assume an unchanged undeclared Study needs migration. |
| D19 | Disclose that candidate code can read the table and dataset; do not claim isolation. |
| D20 | Restructure imports first if the structural gate fails. Stop and bring an actual W1/W3 failure to the owner; no baseline change is approved. |

## Verification

- W10, case 24 (2026-12-07): `python -m unittest -v tests.test_cross_section_end_to_end` creates a Project through `aq project intake --cross-section-table ... --exclude suspended` and runs its unchanged template Judge and starter candidate once. The Run succeeded under the 60-second Judge timeout. Across 210 daily bars and 256 prediction assets, the caller's intervals removed 64, 80 and 112 names per bar in three successive 70-bar blocks: 17,920 of 53,760 observed cells.
- `load_tearsheet` returned `available` with schema 2. The explorer returned the same tear-sheet artifact and the same accounting as `load_cross_section`. The accounting and availability CSV both contained every fixture date in order, and `paired` matched the primary-horizon CSV count on every date, including zero-pair dates.
- W10 verifies this Core path only. It does not certify Studio or the package-wide regression gate.

## Progress log

- 2026-12-07 — W0 recorded the approved design and decisions and indexed the active plan. The parity statuses remain unchanged.
- 2026-12-07 — Issue 98 creation follow-up: expose the previewed declaration and selected-universe counts at bind time, then show the bound Study's parameters before its first Run. Verify the shared creation form, frozen payload, translated status and accessible asset names without changing evaluation or the built bundle.

## Completion

The plan remains active until the implementation items and their acceptance checks pass.
