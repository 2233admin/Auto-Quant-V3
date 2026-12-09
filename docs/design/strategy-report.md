# Strategy report

Status: implemented (Core projection, CLI, campaign feedback, Studio GET
routes and report tabs); see [[plans/strategy-report]].

Related: [[docs/design/portfolio-decision-explorer]],
[[docs/design/mechanical-position-lifecycle-evidence]],
[[docs/design/selection-adjusted-research-evidence]],
[[docs/design/desk-trial-families]], and
[[docs/design/external-researcher-driver]].

## Scope

This document owns the read-only strategy report over one verified immutable
Portfolio Run: its sections, the definitions of the report metrics that the
Judge does not publish, the reconciliation checks, and the compact summary
that campaign feedback carries.

It does not own Portfolio evaluation, Judge metrics, episode reconstruction,
selection adjustment, candidate selection, or trading authority. Report
metrics never enter selection; selection stays validation-only under the
fixed Judge.

## Authoritative locations

- Report projection, reconciliation and summary: `autoquant/portfolio/strategy_report.py`
- Pure statistics: `autoquant/portfolio/strategy_report_metrics.py`
- Campaign feedback hook: `campaign_report_summary` in
  `autoquant/desk/local_research.py`, called from `autoquant/desk/research.py`
- CLI: `aq run report` in `autoquant/cli/cli.py`; listed by `aq capabilities` as
  `run.report`
- JSON Schema: `STRATEGY_REPORT_JSON_SCHEMA` in `autoquant/portfolio/strategy_report.py`,
  emitted by `aq schema strategy-report`
- Studio routes: `GET /api/v1/run-report` and
  `GET /api/v1/run-report/episodes.csv` in `autoquant/studio/studio_charts.py`
  (episode CSV bytes from `episode_csv_bytes`, the same writer as
  `--episodes-csv`)
- Studio view: `studio-app/src/pages/report/` (`?view=report`)
- Tests: `tests/test_strategy_report.py`,
  `studio-app/tests/strategy-report.test.tsx`

## Authority flow

```text
load_portfolio_diagnostics verifies the Run, artifacts, ledger and Judge
→ strict re-parse of portfolio-daily, portfolio-decisions, position-episodes
→ per split [start, signalEnd]: project Judge values, derive views
→ reconcile every derived total to the Run (fail closed beyond 1e-9)
→ report JSON + compact summary
→ CLI text/JSON, campaign feedback, Studio GET route (drawn, never recomputed)
```

The report accepts exactly the Runs that `aq run portfolio` accepts. A Run the
explorer refuses (for example an older Run without a complete Factor
Population projection) yields no report rather than a partial one. A Run
without `portfolio-position-episodes` returns trade sections as
`unavailable` with reason `legacy-run-without-position-episodes`.

## Sections

Every split (`train` training, `validation` selection, `test` visible audit)
has the same sections. Each value names its source: `judge` (published by the
Judge and copied), `derived-from-judge` (arithmetic on published values), or
`derived` (computed from verified artifact rows).

| Section | Content | Source |
| --- | --- | --- |
| Performance | gross and net layers (every published field) | judge |
| | benchmark layer through the shared `performance_metrics` | derived |
| Curve | net/gross/benchmark growth from 1 at split start, the same in reference-NAV currency (regular scale), drawdown, run-up; sampled with extreme anchors | derived |
| Drawdowns, run-ups | close-to-close episodes with depth, bars to extreme, bars to recovery, duration; top 20 by depth | derived |
| Periodic returns | day, ISO week, month, quarter, year; strategy, benchmark, active; best/worst, positive rate, benchmark correlation; latest 400 rows | derived |
| Benchmark | compounded total, daily correlation | derived |
| | beta, active return, tracking error, information ratio | judge |
| Trade analysis | complete-episode histogram (20 bins, mean, median), win/loss/flat, streaks, entry hour/weekday/month tables, all/long/short columns, censored segments named apart | derived |
| Metrics | see below | mixed |
| Episode list | artifact-order page (`--page`, `--page-size` ≤ 500, `--split`); `--episodes-csv` writes the verified artifact rows verbatim to a new file outside the Run | artifact |

## Metric definitions

Daily values are per decision bar; `r_t` is the split's net return per bar.
Episode values are complete-episode net contributions `c_i` (additive
portfolio-return contribution after cost, decision bars > 0, neither
censoring flag). A win is `c_i > 1e-10`, a loss `c_i < -1e-10`, otherwise
flat; this is the Judge's `POSITION_EPISODE_TOLERANCE`.

- **Deflated Sharpe** (validation only). Bailey and López de Prado. The report
  reuses the Core computation in
  [[docs/design/selection-adjusted-research-evidence]] over the Judge's
  validation `period_sharpe`, observation count, skewness and non-excess
  kurtosis. `N` is `effectiveSourceTrials`: own unique sources plus inherited
  source-Project trials plus trials other desk Projects spent on the same
  question ([[docs/design/desk-trial-families]]). The family block reports
  each part. Train and test return `not-applicable`.
- **Omega** at threshold 0: `Σ max(r_t, 0) / Σ max(-r_t, 0)`; null when no bar
  loses.
- **Calmar**: the Judge's `calmar`, annualized return over absolute maximum
  drawdown.
- **Recovery factor**: Judge net `total_return / |maximum_drawdown|`; null when
  the drawdown is above `-1e-12`.
- **Profit factor**: `Σ wins / |Σ losses|` over complete episodes; 0 when either
  side is empty (Judge convention). The `all` column must equal the Judge's
  `complete_profit_factor`.
- **Expectancy**: arithmetic mean of `c_i`; null without complete episodes.
- **MAE/MFE**: the Judge's decision-bar excursion of cumulative net
  contribution (segment averages) plus complete-episode average, largest MFE
  and deepest MAE. Intrabar price MAE/MFE is `unavailable`
  (`target-weight-simulator-has-no-intrabar-fill-path`): a target-weight
  episode resizes at decision closes and has no single fill price. It arrives
  with [[plans/order-native-bar-execution-kernel]].
- **Drawdown episode**: starts at the running maximum close, reaches its trough,
  recovers on the first close at or above that maximum. The first split close
  is the first reference (the Judge's convention), so the deepest episode
  equals the Judge's net `maximum_drawdown`. A run-up mirrors this from the
  running minimum.
- **Streaks**: complete episodes ordered by exit, entry, asset, id; a flat
  episode ends both streaks. Concurrent multi-asset episodes make this one
  deterministic order, not a unique sequence.
- **Calendar tables**: grouped by UTC entry timestamp. The hour table is
  `unavailable` (`date-only-decision-bars`) when every entry is a session date.
- **Benchmark correlation**: Pearson correlation of per-bar net and benchmark
  returns, or of the periodic returns for each period; null below three points
  or with zero variance.

The Mandate benchmark is the buy-and-hold reference. It is a constant-weight
benchmark (cash, fixed weights, equal-weight, or single asset) applied to each
bar, not a drifting buy-once position.

## Reconciliation

Each split must pass, within `1e-9`, or the report fails with
`strategy-report.reconciliation`:

- observation count and compounded net/gross total return equal the Judge;
- daily cost equals the Judge's `total_cost_drag` and the episode cost sum;
- episode net and gross contributions sum to the arithmetic sum of the
  split's per-bar net and gross returns (contributions are additive, so they
  reconcile with the arithmetic sum, not the compounded total);
- benchmark identity: every bar's benchmark return equals the Mandate
  benchmark weights times the ledger's `asset_forward_return`;
- the deepest drawdown episode equals the Judge's net `maximum_drawdown`;
- daily benchmark correlation equals Judge `benchmark_beta × σ_b / σ_net`;
- the `all` trade column equals the Judge's complete-episode count, win rate,
  average win/loss, payoff, profit factor and holding bars; each side's total
  net contribution and win rate equal the Judge's `by_side`.

The report lists every check with observed, reference and absolute error.

## Campaign feedback

`report_summary` is a compact (under 2.5 KB) block: validation and test net
return, Sharpe, drawdown, Calmar, recovery, Omega, benchmark return and
correlation, complete episodes, win rate, profit factor, expectancy, longest
loss streak, and the validation Deflated Sharpe with its effective and
desk-inherited trial counts. `aq run report --json` returns it as `summary`.

Every evaluated campaign turn adds `reportSummary` to its `campaignHistory`
entry, for both the shell and the local-plan Researcher. The next turn's
frozen `input.json` carries it, so the Agent reads the same Core numbers a
person reads. A Run without a verifiable Portfolio report carries
`{"status": "unavailable", "reason": <issue code>}`, for example
`portfolio.run-kind` for a Factor Run.

## Invariants

1. No value is projected before the explorer verifies the whole Run.
2. Judge-published values are copied, never recomputed under the same name.
3. Every derived total reconciles to the Run within `1e-9` or the report fails.
4. Censored segments never enter win/loss, payoff, profit factor, expectancy,
   histogram or streak claims.
5. Deflated Sharpe uses validation only and the desk trial count.
6. Report metrics have no selection, verdict or trading authority.
7. The report writes nothing inside a Run; CSV export creates a new file only,
   and the Studio CSV route writes nothing.
8. Studio and CLI JSON are one payload; Studio derives no report value.

## Known limits

- Hour tables need intraday decision bars.
- Studio excursion bars cover the episodes on the current trade-list page,
  not every episode of the split.
- Studio draws test-split sections only when the Run's test role is
  `visible-diagnostic`; the JSON payload itself still carries them, as the
  CLI does.
