# Strategy report

- Status: `active`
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

- [x] CLI JSON and Studio render the report from one Core projection.
      `GET /api/v1/run-report` returns the `aq run report --json` data;
      a Python test asserts route == CLI.
- [x] Every number reconciles with the Run's published artifacts: per-split
      cost reconciliation, episode contributions summing to split return,
      and benchmark identity.
- [x] Deflated Sharpe uses the desk trial count and is tested against an
      independent reference implementation within `1e-9`.
- [x] A campaign turn's feedback includes the report summary, demonstrated
      on one bounded local campaign.
- [x] Studio passes `npm run check:i18n`, with screenshots at desktop and
      narrow widths (`D:\tmp\aq-studio-shots\phase2\report-*.png`).

## Work

- [x] Inventory the existing artifacts against the report sections and list
      the gaps.
- [x] Build the report projection and the new metrics with reference tests.
- [x] Add the CLI command and the Studio GET route.
- [x] Build the Studio report tabs, reusing the price chart from
      [[plans/studio-price-signal-chart]] for trade markers.
- [x] Add the report summary to the campaign feedback.
- [ ] Update documentation and audit completion. Documentation is done
      ([[docs/design/strategy-report]], [[docs/CLI]], [[docs/STUDIO]],
      [[docs/design/external-researcher-driver]], design map); the
      completion audit waits for review of the phase-2 branch.

## Findings and decisions

- 2026-11-30 — `portfolio_explorer.py` is oversized under
  [[docs/design/structural-rules]]. The report goes in a new module and must
  not grow that file.
- 2026-11-30 — Inventory of verified Portfolio Run evidence against the
  report sections. "Judge" means a published RunResult metric; "explorer"
  means `aq run portfolio`.

  | Report section | Verified evidence before this plan | Gap and phase-1 resolution |
  | --- | --- | --- |
  | Cumulative P&L, gross/net/benchmark | `portfolio-daily`; explorer whole-Run growth path | No per-split rebased curve or currency scale. Added per-split curves in percent and reference-NAV currency. |
  | Buy-and-hold | Mandate benchmark `benchmark_return` per bar | No drifting buy-once series exists. The constant-weight Mandate benchmark is the reference; documented. |
  | Per-episode excursions | `position-episodes.csv` decision-bar MFE/MAE; Judge segment averages | Intrabar price MAE/MFE has no evidence (no fill path). Projected decision-bar values; intrabar marked unavailable. |
  | Run-up and drawdown bars and tables | Judge split maximum drawdown; explorer whole-Run drawdown and validation/test underwater bars | No episode tables, no run-ups. Added close-to-close tables with depth, duration, recovery. |
  | Return histogram, win/loss/flat | Judge complete-episode win rate, payoff, profit factor | No histogram, no flat share. Derived and reconciled to the Judge. |
  | Win and loss streaks | none | Derived. |
  | Hour, weekday, month tables | none | Derived by entry timestamp; hour is unavailable for date-only bars. |
  | All/long/short columns | Judge `by_side` counts, totals, win rate | No per-side profit factor, expectancy, average win/loss. Derived and reconciled. |
  | Periodic returns | explorer validation/test month best/worst and positive-month rate | No day/week/quarter/year, no train. Derived for every split. |
  | Benchmark curve and correlation | daily benchmark; Judge beta, active return, tracking error, IR | No benchmark layer or correlation. Derived and checked against Judge beta. |
  | Trade list paging and CSV | artifact; explorer shows 12 recent per split | No paging or export. Added paging and verbatim CSV export. |
  | Deflated Sharpe | `selection.py` inside Session/Report `selectionIntegrity` | Not exposed per Run. Reused the Core computation with the desk trial count. |
  | Omega, expectancy | none | New. |
  | Calmar | Judge `calmar` | Projected. |
  | Recovery factor | Judge total return and drawdown | Derived from Judge values. |
  | Profit factor | Judge all-side complete-episode value | All copied; long/short derived. |
  | Campaign feedback | leader/candidate value, verdict | Added `reportSummary`. |
  | Studio tabs | none | Phase 2. |
- 2026-11-30 — Three of the four checked-in sample Portfolio Runs
  (`run-20260731T162132298210Z-e541f48086ba`,
  `run-20260731T172357866325Z-4f640b413ddf`,
  `run-20260802T002837074065Z-6e030f64c6c4`) fail the current explorer gate:
  `aq run portfolio` exits 1 with "Run prediction_universe is not one complete
  Factor Population projection". They predate that projection. The report
  uses the same gate and refuses them; only
  `run-20260802T024637192531Z-c704a397cdb5` is reportable. Immutable Runs
  were not regenerated.
- 2026-11-30 — Episode contributions are additive. They reconcile with the
  arithmetic sum of a split's per-bar net returns, not its compounded total.
- 2026-11-30 — Deflated Sharpe reuses `build_selection_adjustment`, so the
  report and Session/Report selection evidence cannot diverge. `N` is
  `effectiveSourceTrials`, which includes desk-inherited trials.
- 2026-11-30 — Campaign feedback is attached for both Researcher connectors
  through `campaign_report_summary` (`autoquant/local_research.py`), one call
  in `autoquant/research.py`.
- 2026-11-30 — Not done in phase 1: the `aq capabilities` descriptor and
  `aq schema` entry for `run.report`. `autoquant/capabilities.py` and the
  exact command list in `tests/test_cli.py` are shared, and that list is
  already out of sync with the uncommitted `run.chart` and
  `run.feature-space` commands.
- 2026-11-30 — Closed: `aq capabilities` lists `run.report` (added with the
  CLI integration), and `aq schema strategy-report` emits
  `STRATEGY_REPORT_JSON_SCHEMA` (`autoquant/strategy_report.py`). It pins the
  top level, authority constants, summary, episode rows, reconciliation
  checks and split section keys; deep tables stay open objects. Tests
  validate the sample report, the CSV-export report, a legacy-shape report
  and an `unsupported` Deflated Sharpe, and refuse a changed
  `tradingAuthority`.
- 2026-11-30 — The report JSON for the sample Run is about 275 KB, mostly
  daily periodic rows and curves. The campaign summary is under 2.5 KB.
- 2026-11-30 — Phase 2. The Studio routes sit in `serve_charts`
  (`autoquant/studio_charts.py`), which `studio.py` already calls, so
  `studio.py` needed no new hook. `GET /api/v1/run-report` takes `split`,
  `page`, `pageSize` and `points` and is cached per query like the chart.
  CSV export goes through Core rather than a client download:
  `GET /api/v1/run-report/episodes.csv` serves `episode_csv_bytes`, the
  writer `--episodes-csv` now also uses, so the download and the CLI file
  are byte-identical and the route writes nothing.
- 2026-11-30 — Studio view `?view=report&project=P&id=RUN[&split=S]`
  (`studio-app/src/pages/report/`). Tabs: Performance, Trades analysis,
  Run-ups and drawdowns, Periodic returns, Trade list. Charts are SVG: a
  split curve has at most 400 points and the histogram 20 bins, so canvas
  was not needed. Excursion bars cover the episodes on the current
  trade-list page, not the whole split; the subtitle says which. Test-split
  sections are drawn only when `selection.testRole` is `visible-diagnostic`
  (the Studio rule everywhere); the payload still carries them, as the CLI
  does. Each trade-list row links to the price chart with
  `&at=ENTRY&to=EXIT`, which brings that episode into view. Entry points:
  the Portfolio page's **Strategy report** action, the Run page's lane note,
  and the Price and signal page of a Portfolio Run.
- 2026-11-30 — Changing the page or page size re-requests the whole report
  (the route has one payload); the server caches each query.
- 2026-11-30 — The UI fixture `studio-app/tests/strategy-report.fixture.json`
  is `aq run report --split validation --page-size 8 --points 40 --json`
  with long arrays cut to their first rows (69 KB instead of 305 KB). The
  unavailable-state test applies Core's legacy-Run shapes to it.

## Verification

Phase 1, Windows, `.venv` Python 3.11, single process:

- `python -X utf8 -m unittest tests.test_strategy_report -v`: exit 0,
  15 tests in 15.6 s. Covers reference Omega, Calmar, recovery factor,
  profit factor and expectancy (all/long/short, every split), and Deflated
  Sharpe on the sample Run and on a 37-trial family with 33 desk-inherited
  trials. Each matches an independent erfc/bisection implementation within
  `1e-9`. Also covers raw-artifact cost, contribution and benchmark
  identities, tamper fails closed, paging and CSV export, legacy-Run refusal,
  and unchanged Run bytes.
- `python -X utf8 -m unittest tests.test_local_research tests.test_research`:
  exit 0, 9 tests.
- `aq run report projects/sample-research-desk --run
  run-20260802T024637192531Z-c704a397cdb5 --page 2 --page-size 20 --split
  validation`: exit 0. 63 reconciliation checks pass (largest error
  `8.9e-16`, train payoff ratio). Validation net -0.0827, Sharpe -2.656,
  max DD -0.0802, Calmar -2.875, recovery -1.031, Omega 0.640, 61 complete
  episodes, win 0.180, profit factor 0.506, expectancy -0.00158, DSR 0.0599
  with 1 effective trial.
- Bounded live campaign: a fresh `ohlcv-portfolio-lab` in scratch, `aq
  session start`, then `aq research run --agent-command ... --max-turns 2`
  (2 min 32 s, exit 0). Status `stopped`, REVERT 1. Turn 2 `input.json`
  `campaignHistory[0].reportSummary`: status available, reconciled true,
  validation net Sharpe 0.658, DSR 0.573 with 2 effective trials and an
  expected maximum annualized Sharpe of 0.287. The Researcher read the same
  object.
- `python -X utf8 scripts/check_doc_links.py`: exit 0, 4395 links.
- `ruff format` and `ruff check` on the new modules and test: pass.
- Not run: the full suite and Studio checks (phase 2).

Phase 2, Windows, `.venv` Python 3.11 and pnpm, one heavy process at a time:

- `python -X utf8 -m unittest
  tests.test_strategy_report.StrategyReportSampleDeskTests.test_studio_route_serves_the_cli_report_and_csv_bytes
  tests.test_analogs.AnalogSearchTests.test_studio_route_serves_the_cli_payload`:
  exit 0, 2 tests in 248 s. `GET /api/v1/run-report` (split, page 2, page
  size 20, 60 points) equals `aq run report --json` data, and the episode
  CSV route returns the same bytes as `--episodes-csv`.
- `python -X utf8 -m unittest tests.test_strategy_report tests.test_analogs
  tests.test_run_chart`: exit 0, 40 tests in 161.5 s.
- `python -X utf8 -m unittest
  tests.test_studio.StudioObservationTests.test_http_server_exposes_only_fixed_read_only_routes_and_headers`:
  exit 0.
- `pnpm run typecheck`, `pnpm run test:ui` (183 tests, 0 failures),
  `pnpm run check:i18n` (0 raw strings, 0 missing entries) and
  `pnpm run build`: exit 0 each.
- `python -X utf8 scripts/check_doc_links.py`: exit 0, 4418 links.
- `uvx ruff@0.15.21 format --check .` and `ruff check` on the touched
  Python files: exit 0.
- Browser: `aq studio serve . --port 8799` with headless Chrome over CDP,
  desktop 1440 px and narrow 390 px, English and Chinese, no page errors,
  no horizontal overflow at 390 px; `curl` of the CSV route returned
  `text/csv` with 70 validation rows plus the header.
- Not run: the full unittest suite (host memory limit).
- Screenshots: `D:\tmp\aq-studio-shots\phase2\report-*.png` (sample desk
  Run `run-20260802T024637192531Z-c704a397cdb5`).

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Phase 1: inventory, `autoquant/strategy_report.py` and
  `autoquant/strategy_report_metrics.py`, `aq run report`, campaign
  `reportSummary`, [[docs/design/strategy-report]], reference and
  reconciliation tests, and a bounded live campaign. Studio is phase 2.
- 2026-11-30 — Phase 2 on branch `plans/ai-edge-phase2`: Studio GET routes
  (report JSON and episode CSV), the report view with five tabs, links from
  the Portfolio, Run and chart pages, bilingual copy, UI and route tests,
  screenshots.

## Completion

Pending.
