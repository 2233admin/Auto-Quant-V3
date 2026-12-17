# Risk-constrained Kelly budget and solver

Status: V1 implemented (calculation only). Tracking:
<https://github.com/2233admin/Auto-Quant-V3/issues/123>; governed Study method:
<https://github.com/2233admin/Auto-Quant-V3/issues/124>.

Related: [[docs/design/portfolio-native-allocation-lab]],
[[docs/design/portfolio-risk-governor]],
[[docs/design/caller-owned-portfolio-research-policy]],
[[docs/design/selection-adjusted-research-evidence]],
[[docs/design/desk-trial-families]], and
[[plans/risk-constrained-kelly-budget]].

## Purpose

Choosing an exit threshold (lose 10% or 15%?) by re-testing it on the same
history is a search over the stop level, and it overfits. Risk-constrained
Kelly (RCK) moves the risk decision to capital allocation and fixes it before
any result is seen. The caller states one budget:

- `alpha`: the minimum fraction of initial wealth, `0 < alpha < 1`;
- `beta`: the allowed probability that wealth ever falls below `alpha`,
  `0 < beta < 1`.

The method follows Busseti, Ryu and Boyd, *Risk-Constrained Kelly Gambling*
(2016, [arXiv:1603.06183](https://arxiv.org/abs/1603.06183)).

## Mathematics

With `lambda = ln(beta) / ln(alpha)`, any long-only funded book `b` with

```text
E[(r'b)^-lambda] <= 1
```

satisfies `Prob(min_t W_t / W_0 < alpha) <= beta` when period gross returns
`r` are IID draws from the stated distribution. For any other level `alpha'`
the same book satisfies `Prob(min_t W_t / W_0 < alpha') <= alpha'^lambda`.

RCK solves

```text
maximize   E[log(r'b)]
subject to E[(r'b)^-lambda] <= 1,  1'b = 1,  b >= 0
```

Plain Kelly is the same problem without the risk constraint. Both are convex.
The constraint at `b = cash` equals one, so cash is always feasible.

Reference numbers (tests): `alpha = 0.8`, `beta = 0.05` gives
`lambda = 13.425`; losses 10, 15, 20, 30, 50% get bounds 24.305%, 11.283%,
5.000%, 0.833%, 0.009%. A 30% loss at 10% gives `lambda = 6.456`, the
paper's Table 1 value.

## Limits carried by every payload

Each Core payload has a fixed `limitations` list, which CLI text and Studio
render verbatim (Studio translates the copy and keeps the codes):

1. `loss-is-from-initial-wealth`: loss is `1 - min_t W_t / W_0`. It is not
   maximum drawdown from a running peak. After a gain, an equal fall from the
   peak is not bounded by this number.
2. `iid-assumption`: the bound assumes IID returns from the stated scenarios.
   Real returns do not guarantee it.
3. `optimal-is-not-correct`: the solver returns the exact optimum for the
   supplied scenarios. That does not make the scenarios right; weights fitted
   to past returns can still overfit.

Every payload also carries `tradingAuthority: none`,
`authority: caller-supplied-calculation`, `evidence: none` and
`trialCounted: false`.

## Surfaces

| Surface | Contract |
| --- | --- |
| `autoquant/risk_constrained_kelly.py` | `risk_budget`, `solve_risk_constrained_kelly`, `simulate_paths`, `solve_report`, `read_scenarios` |
| `aq rck budget --alpha A --beta B [--loss F ...]` | `autoquant-rck-budget` payload |
| `aq rck solve --scenarios CSV --alpha A --beta B [...]` | `autoquant-rck-solution` payload |
| Studio `GET /api/v1/rck-budget?alpha=&beta=&loss=` | the same `autoquant-rck-budget` payload |
| Studio page `?view=risk-budget` | the budget calculator with the bound table and the three limits |

Studio computes nothing itself; the page renders the Core payload. Invalid
input is refused with `validation.failed` (HTTP 422 in Studio).

### Scenario table

`aq rck solve` reads one CSV: one column per asset holding simple period
returns (at least `-1`), and an optional `probability` column that must be
non-negative and sum to one. Without it the scenarios are equally likely.
Cash, with zero return in every scenario, is always appended; a column named
`cash` is refused. At most 50 assets and 10,000 scenarios.

### Solver

A log-barrier Newton method on the simplex (numpy only, no new dependency).
Kelly starts from the uniform book, which is interior because cash keeps every
scenario's gross return positive. If Kelly already satisfies the risk
constraint, RCK equals Kelly (`constraint-inactive`). Otherwise RCK starts from
a strictly feasible point on the segment from cash towards Kelly
(`constraint-active`). If none exists, the answer is all cash (`cash-only`).
Weights below `1e-9` are set to zero and the book renormalized only when the
cleaned book keeps positive wealth in every scenario and, for RCK, still meets
the constraint; otherwise the barrier iterate is kept. Zero-probability
scenarios are dropped before solving. Asset names must be unique, non-empty,
and not `cash` or `probability`. The payload reports `riskConstraintValue`,
`expectedLogGrowth` and `expectedReturn` per period for both books; a value
that overflows float64 (for example Kelly's risk value at a `lambda` in the
tens of thousands) is `null`, so `--json` output stays strict JSON.

### Path simulation

`solve_report` draws `paths x periods` IID scenario indices with a fixed seed,
rebalances to the fixed weights every period, and reports per loss level the
frequency of `min_t W_t / W_0 < 1 - loss`. The draws satisfy the IID
assumption by construction, so the simulation checks the arithmetic, not the
market. The paper's Table 1 figures (Kelly 39.7% risk / 6.2% growth; RCK
`lambda = 6.456` 7.3% / 4.3%) come from the authors' random draws and cannot be
reproduced exactly; the test uses a seeded synthetic of the same shape and
asserts the same result: Kelly breaches the budget and RCK meets it at lower
growth.

## Integrity boundary

This is a calculation over caller-supplied numbers. It reads no Project data,
creates no Run, and is not counted by the trial gate. Running `aq rck solve`
again and again with different `alpha`, `beta` or scenario tables is the same
threshold search RCK is meant to replace. Research use that needs evidence
(sizing verified strategies plus cash, causal per-decision scenarios,
validation-only selection, desk trial counting) belongs to the governed
Allocation Lab method tracked in #124, with `alpha` and `beta` frozen in the
Research Request. Allocating across verified strategies is the operator's
proposed use; the paper did not run that experiment.
