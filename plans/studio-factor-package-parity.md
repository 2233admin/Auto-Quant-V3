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

- [ ] Verify package discovery, preview, creation, trial Apply and resume with continuous and session intraday data. Preserve unsupported parameter reasons and immutable source evidence.
- [ ] Project the bound request and validation-only completed position episodes where published.
- [ ] Return only verified bounded immutable candidate text with stable error responses.
- [ ] Document the JSON, run the real scratch preview, focused checks and full known-failure comparison.

## Findings and decisions

The CLI's daily declared cross-section operates on session dates, not timestamps. Do not reinterpret an intraday timestamp as a dated membership observation.

## Verification

Pending.

## Progress log

- 2026-12-08 — Registered scope and verification boundaries.
