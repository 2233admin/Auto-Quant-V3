# Studio Factor package and evidence parity

- Status: `active`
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
- [ ] Document the JSON, run the real scratch preview, focused checks and full known-failure comparison.

## Findings and decisions

The CLI's daily declared cross-section operates on session dates, not timestamps. Do not reinterpret an intraday timestamp as a dated membership observation.

`00cddd20` scoped first-idea binding to daily V1. `bee5c26e` scoped the variant to V1/V4. The manifest and complete raw asset hash comparison itself is independent of bar interval. Core tests pin the daily-only trim and table parameters separately. The intraday family fingerprint must use `baseInterval`, not a missing `frequency`.

The observed V5/V6 writer and strict reader previously counted the first non-context request asset rather than the sole Factor prediction asset. New snapshots distinguish these clocks only when they differ. Old records retain their original verification rule.

## Verification

The supplied hourly probe on a scratch Project changed from `REFUSED 409 studio.blocked A daily V1/V4 Factor package is required` to a `probe-h8` preview with a SHA-256 `commandHash`. No live Project or Run was changed.

## Progress log

- 2026-12-08 — Registered scope and verification boundaries.
- 2026-12-08 — V2/V3 variant lifecycle, V2/V6 binding, observed-clock replay, compact Strategy evidence and frozen Run sources passed their focused checks. Full baseline comparison pending.
