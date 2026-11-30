# Strategy report

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/56
- Related design: [[docs/design/mechanical-position-lifecycle-evidence]],
  [[docs/design/portfolio-decision-explorer]], and
  [[docs/design/external-researcher-driver]].

## Outcome

Every Portfolio Run has one strategy report built from its existing verified
evidence, readable by a person in Studio and by the research Agent loop as
JSON. The report covers performance, trade analysis, run-ups and drawdowns,
periodic returns, benchmark comparison, and the trade list.

## Context

The principal set the product direction on 2026-11-30. AutoQuant is an
RD-Agent-style research loop: the Agent proposes a hypothesis, writes a factor
or strategy, the fixed Judge evaluates it, and the feedback drives the next
turn. Local campaigns already run this loop (pull requests 27 and 29). The
ai-edge.io Strategy Report is a useful reference for what a researcher needs
to read after one strategy run. AutoQuant does not adopt its Pine coupling or
its optimizer.

The evidence for most report sections already exists. Episode
reconstruction (`docs/design/mechanical-position-lifecycle-evidence.md`)
provides trades with split boundaries, censoring, cost allocation, and
contribution paths. `autoquant/portfolio_performance.py` provides performance
and viability projections. What is missing is one coherent report read model
and the Studio surfaces that draw it.

## Scope

### In scope

- A read-only report projection over one Portfolio Run, per split. It reads
  only verified artifacts and recomputes no evidence the Judge already
  publishes.
- Performance:
  - cumulative P&L, buy-and-hold, per-episode excursions, and run-up and
    drawdown bars;
  - regular and percent scales.
- Trade analysis:
  - return histogram with the mean, and the win/loss/flat share;
  - win and loss streaks;
  - hour, weekday, and month tables;
  - all/long/short detail columns.
- Run-ups and drawdowns: close-to-close tables with depth, duration, and
  recovery.
- Periodic returns: day, week, month, quarter, and year, plus the benchmark
  curve and the correlation with it.
- The trade list (episodes) with paging and CSV export.
- Report metrics that are absent today, each defined in the design document:
  - Deflated Sharpe, which uses the desk trial count;
  - Omega, Calmar, recovery factor, profit factor, and expectancy;
  - MAE and MFE where the bar evidence allows it.
- A compact JSON summary that the campaign feedback can include, so the
  Agent reads the same numbers a person reads.

### Out of scope

- Intrabar fills, limit/stop orders, leverage, and margin calls. These belong
  to [[plans/order-native-bar-execution-kernel]]. The report gains them when
  that kernel lands.
- Any use of report metrics for selection. Selection stays validation-only
  under the existing Judge.
- XLSX export. CSV and JSON come first.

## Acceptance

- [ ] CLI JSON and Studio render the report from one Core projection.
- [ ] Every number reconciles with the Run's published artifacts: per-split
      cost reconciliation, episode contributions summing to split return,
      and benchmark identity.
- [ ] Deflated Sharpe uses the desk trial count and is tested against an
      independent reference implementation within `1e-9`.
- [ ] A campaign turn's feedback includes the report summary, demonstrated
      on one bounded local campaign.
- [ ] Studio passes `npm run check:i18n`, with screenshots at desktop and
      narrow widths.

## Work

- [ ] Inventory the existing artifacts against the report sections and list
      the gaps.
- [ ] Build the report projection and the new metrics with reference tests.
- [ ] Add the CLI command and the Studio GET route.
- [ ] Build the Studio report tabs, reusing the price chart from
      [[plans/studio-price-signal-chart]] for trade markers.
- [ ] Add the report summary to the campaign feedback.
- [ ] Update documentation and audit completion.

## Findings and decisions

- 2026-11-30 — `portfolio_explorer.py` is oversized under
  [[docs/design/structural-rules]]. The report goes in a new module and must
  not grow that file.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
