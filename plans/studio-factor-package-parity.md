# Studio Factor package and evidence parity

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/idea-verdict-card]], [[docs/design/declared-factor-cross-section]], [[docs/design/study-run-evidence]]

## Outcome

A Studio user can bind a staged Factor package or seed a new Project from a governed trial without changing the original Study. A reader can identify the Strategy's market, validation trade count and a historical Run's actual candidate code.

## Context

The Studio idea and variant actions reject the desk's hourly packages before reaching Core. The original daily date and eligibility rules are narrower than Factor intake itself.

## Scope

Use the strict CLI intake and Core evidence contracts; distinguish per-parameter support from package eligibility. No client, Judge, trial-budget, verdict or historical evidence changes.

## Acceptance and work

- [x] Verify package discovery, preview, creation, trial Apply and resume with continuous and session intraday data. Preserve unsupported parameter reasons and immutable source evidence.
- [x] Project the bound request and validation-only completed position episodes where published.
- [x] Return only verified bounded immutable candidate text with stable error responses.
- [x] Document the JSON, run the real scratch preview, focused checks and full known-failure comparison.

## Findings and decisions

The CLI's daily declared cross-section operates on session dates, not timestamps. Do not reinterpret an intraday timestamp as a dated membership observation.

`00cddd20` scoped first-idea binding to daily V1. `bee5c26e` scoped the variant to V1/V4. The manifest and complete raw asset hash comparison itself is independent of bar interval. Core tests pin the daily-only trim and table parameters separately. The intraday family fingerprint must use `baseInterval`, not a missing `frequency`.

The observed V5/V6 writer and strict reader previously counted the first non-context request asset rather than the sole Factor prediction asset. New snapshots distinguish these clocks only when they differ. Old records retain their original verification rule.

## Verification

The supplied hourly probe on a scratch Project changed from `REFUSED 409 studio.blocked A daily V1/V4 Factor package is required` to a `probe-h8` preview with a SHA-256 `commandHash`. No live Project or Run was changed.

The V2 and V3 tests both confirmed a four-base-bar horizon and five groups on the new baseline. V3 resumed from the declared, unstarted Project and ran the frozen Session trial, not its edited worktree. The daily control confirmed the narrower dates; both intraday cases refused the same date-only operation.

The ten focused unittest modules passed (106 tests). Ruff 0.15.21 reported 340 formatted files. The link checker resolved 2355 documentation links. Full discovery through `uv run python scripts/check_known_failures.py` ran 1216 tests in 2383.369 seconds: 15 skipped, zero first-pass failures, zero persistent failures and zero registered failures. No rerun was needed.

## Progress log

- 2026-12-08 — Registered scope and verification boundaries.
- 2026-12-08 — Completed the backend and JSON reference. Verified the integrated code at `c25de74`; no frontend or historical evidence changes.
