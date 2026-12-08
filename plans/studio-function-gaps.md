# Governed Studio parameter changes and evidence handoff

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/declared-factor-cross-section]], [[docs/design/factor-to-portfolio-conversion]], [[docs/design/studio-observation-surface]]

## Outcome

A user can bound a new Factor Project by actual timestamped closes, repair an initial failed candidate, select a declared market and group count, read Run-bound turnover and a strategy's question, and hand verified identifiers to a host.

## Context and scope

The existing hourly variant path preserves the full snapshot. Desk conversion accepts a tested standalone Factor anchor; the strategy's current leader may no longer be that candidate. This work changes backend contracts only. It does not refresh historical Studies, rejudge evidence, change trial gates, or modify either frontend tree.

## Acceptance and work

- [x] Validate, trim and persist V2/V3 and observed V5/V6 windows on the package clock, including refusal without trial spending.
- [x] Admit 20 groups only at sufficient prediction breadth.
- [x] Carry a hash-bound corrected draft into a separately confirmed first-Run recovery.
- [x] Publish declared market fields, represented validation turnover and mandate question.
- [x] Document why Core conversion cannot bind both desk leader and source Factor authority and specify the minimal safe extension.
- [x] Validate identifiers, relationships and check visibility before building the host link.
- [x] Document shapes and exercise serial unittest modules, discovery guard, formatter, links and the full baseline comparison.

## Findings and decisions

Preview and invalid inputs must be side-effect free. Once a confirmed baseline starts, Core's existing accounting applies even to failed Runs.

V2/V3 rederive higher bars from the retained base closes. XNYS partial edge sessions are refused. V5/V6 use the single prediction asset's effective span before checking context minima. Studio expands date-picker endpoints as UTC days; Core accepts explicit UTC instants. Desk V1 conversion couples the standalone Factor anchor, source bytes and inherited count. Reusing it for a Portfolio leader would misattribute evidence and trials; the separate Core proposal is documented rather than advertised as an action.

## Verification and progress

- 2026-12-08 — Registered before implementation. The user requests local commits only.
- Focused checks: 124 tests passed across ten serial modules including the discovery guard. V2 confirmed a new counted baseline after trimming a partial UTC bucket. V3 confirmed a whole-session window after family declaration and rejected a partial session. The observed V5 at-floor fixture retained 180 target and 120 context bars; V6 used the second asset's clock.
- The initial V2 test used the scaffold's three-day momentum component on a shortened preflight prefix. Preflight correctly refused it. The succeeding test uses a predeclared five-base-bar candidate on both the source and target, preserving the same preflight, Judge and family gate.
- `uvx ruff@0.15.21 format --check .`: 342 files already formatted. `uv run python scripts/check_known_failures.py` ran discovery once: 1,235 tests in 2,852.698 seconds, 15 skipped, zero first-pass failures, zero persistent failures and zero registered failures. No rerun was needed.

## Completion

Seven backend functions shipped. For the eighth item, the desk-leader fork, the documented Core alternative preserves source attribution and trial inheritance rather than exposing an unsound endpoint. No historical Study, Project Judge, immutable Run or frontend bundle was regenerated.
