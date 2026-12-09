# Risk-constrained Kelly budget and solver

- Status: `active`
- Updated: `2026-12-09`
- Related design: [[docs/design/risk-constrained-kelly-budget]],
  [[docs/design/portfolio-native-allocation-lab]],
  [[docs/design/selection-adjusted-research-evidence]].
- Tracking: <https://github.com/2233admin/Auto-Quant-V3/issues/123>;
  follow-up Study method: <https://github.com/2233admin/Auto-Quant-V3/issues/124>.

## Outcome

An operator states a risk budget up front (minimum wealth fraction `alpha`,
probability `beta`) instead of searching stop-loss thresholds, sees the
risk-aversion `lambda` and the bound on every loss level, and can size a
long-only book plus cash over a caller-supplied scenario table with
risk-constrained Kelly (Busseti, Ryu, Boyd 2016), from the CLI or Studio,
with the three known limits shown on every surface.

## Context

The operator was weighing 10% versus 15% drawdown exits and worried that
re-testing thresholds overfits. RCK fixes the budget before looking at results.
The Allocation Lab hard-codes equal risk contribution in its Judge, Explorer
and Studio page, so a governed Study method is a separate follow-up (#124).

## Scope

### In scope

- Core `autoquant/risk_constrained_kelly.py`: budget, Kelly and RCK solver,
  seeded IID path simulation.
- CLI `aq rck budget` and `aq rck solve`.
- Studio read-only budget calculator on the same Core payload.

### Out of scope

- Allocation Lab `risk-constrained-kelly` method, splits, trial gate (#124).
- Full/Half Kelly vs Markowitz vs RCK vs QRCK comparison framework.
- Any Order, target delivery, or trading authority.

## Acceptance

- [x] alpha=0.8, beta=0.05 gives lambda 13.425 and bounds 24.305%, 11.283%,
  5.000%, 0.833%, 0.009% for losses 10/15/20/30/50%.
- [x] Solver reproduces the closed-form binary Kelly fraction and an
  independent scalar RCK root.
- [x] Seeded Table-1-like synthetic: RCK keeps the 30% loss frequency at or
  below 10% where Kelly exceeds it.
- [x] CLI and Studio return the same Core payload with the three limits and
  `tradingAuthority: none`.
- [x] Doc-link check and full suite against the known-failure baseline.

## Work

- [x] Core module and unit tests.
- [x] CLI commands, capabilities descriptors, CLI tests.
- [x] Studio route, page, localization, build.
- [x] Design doc, design map, CLI, STATUS, CHANGELOG.
- [ ] Final completion audit after PR merge.

## Findings and decisions

- 2026-12-09 — Operator chose solver + CLI now, governed Study as #124: the
  Allocation Lab's ERC coupling would make this one change large.
- 2026-12-09 — No new dependency: a log-barrier Newton method on the simplex
  (numpy only) solves both Kelly and RCK; scipy stays an optional extra.
- 2026-12-09 — Paper Table 1 figures come from the authors' random draws and
  cannot be reproduced exactly; tests use a seeded synthetic of the same shape
  (19 risky + cash, 100 scenarios, 10,000 paths, 30% loss at 10%, lambda
  6.456) and assert the qualitative result.

## Verification

- 2026-12-09 — `uv run python -m unittest tests.test_risk_constrained_kelly
  tests.test_cli`: 38 tests OK.
- 2026-12-09 — `uv run python scripts/check_doc_links.py`: 2387 links resolve.
- 2026-12-09 — `uv run python scripts/check_known_failures.py`: 1282 tests,
  5 first-pass failures (unrelated resource flakes, one MemoryError), 0
  persistent after rerun, exit 0.
- 2026-12-09 — `pnpm run typecheck`, `pnpm run check:i18n` (0 missing),
  `pnpm run build`; Risk budget page checked in a browser against a temporary
  Workspace (default budget table and the 422 refusal for alpha = 1.2).

## Progress log

- 2026-12-09 — Plan created; implementation in the same change.
