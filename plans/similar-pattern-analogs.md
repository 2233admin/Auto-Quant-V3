# Similar pattern analogs

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/57
- Related design: [[docs/design/ohlcv-factor-lab]] and
  [[docs/design/external-researcher-driver]].

## Outcome

A researcher or the research Agent selects a window of bars on a Run's frozen
dataset. AutoQuant returns the most similar earlier windows with their
similarity, and shows what followed them as a median path with an
interquartile band. The same analog method is also available as a causal
factor candidate, so a campaign can test whether the analog forecast predicts
anything.

## Context

The principal asked on 2026-11-30 for the ai-edge.io "Find similar patterns"
capability inside the RD-Agent-style research loop. ai-edge.io runs it with a
browser ONNX model. AutoQuant needs a deterministic, dependency-free version
whose matches never use bars after the selected window.
[[plans/lorentzian-knn-temporal-factor]] already builds the distance and
neighbour code this needs.

## Scope

### In scope

- An analog search over one asset's frozen bars:
  - window length `w`, top `k`, and a distance choice;
  - candidates end strictly before the selection starts;
  - matches may not overlap each other or the selection.
- A forward-path summary over the next `h` bars of each match:
  - median, interquartile range, and hit rate;
  - normalized to the match end price.
- A read-only CLI command and Studio GET route. Studio brushes a range on the
  price chart from [[plans/studio-price-signal-chart]] and draws the matches
  and the forward band.
- A causal analog-forecast factor candidate for the Factor Judge.

### Out of scope

- Learned embeddings or ONNX models.
- Cross-asset analog search.
- Any use of analog results to pick parameters outside counted trials.

## Acceptance

- [x] The search is deterministic, and a test proves no match uses a bar at
      or after the selection start.
- [x] The analog factor passes the prefix-cut audit with no lookahead.
- [x] On a fixture with planted repeats, the planted windows rank first.
- [x] The analog factor is compared with a shuffled-history placebo on BTC
      hourly, with rank-IC by horizon recorded.
- [x] CLI JSON and Studio share one Core contract, and Studio copy is
      bilingual. `GET /api/v1/run-analogs` returns the `aq analogs --json`
      data; a Python test asserts route == CLI.

## Work

- [x] Prototype z-normalized Euclidean, Lorentzian, and DTW distances. Choose
      one by planted-repeat recall and by runtime at 35,000 bars, and record
      the numbers.
- [x] Build the search and the forward-path summary with tests.
- [x] Add the CLI command and the Studio route.
- [x] Add range brushing to the price chart, with match and band overlays.
- [x] Build the analog-forecast factor candidate and run the Judge with the
      placebo.
- [x] Update documentation and audit completion: [[docs/CLI]],
      [[docs/STUDIO]], the design contract
      [[docs/design/similar-pattern-analogs]] with its design-map entry in
      `AGENTS.md`, and `aq schema analog-search`.

## Findings and decisions

- 2026-11-30 — Plan created after the full ai-edge.io survey.
- 2026-11-30 — Distance choice. Experiment
  `examples/similar_pattern_analogs/distance_experiment.py`: a 35,000-bar
  log random walk with six planted copies of one 32-bar motif (own scale and
  noise each); the last copy is the selection; recall@5 is the share of the
  five earlier copies found within 2 bars by the top-5 non-overlapping
  matches, pooled over 16 seeds (80 copies per cell). Runtime is one search
  over all earlier windows at 35,000 bars, median of 3.

  | Distance | noise 0 | 0.25 | 0.5 | 1.0 | spikes | warp | w=32 | w=128 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | z-norm Euclidean | 1.000 | 0.713 | 0.225 | 0.025 | 0.275 | 0.413 | 15 ms | 39 ms |
  | Lorentzian | 1.000 | 0.675 | 0.225 | 0.025 | 0.600 | 0.400 | 21 ms | 61 ms |
  | DTW (band 10%) | 1.000 | 0.488 | 0.100 | 0.013 | 0.100 | 0.450 | 51 ms | 727 ms |

  Spikes are two reverting one-bar price outliers of 4 motif steps; warp is a
  smooth time warp of at most 0.08 w bars, inside the DTW band; both add 0.25
  noise. Decision: z-normalized Euclidean is the default. It ties or leads on
  Gaussian noise, is fastest, and is the only one with the matrix identity
  `d^2 = 2 w (1 - rho)`, which makes the all-bar causal factor feasible: one
  all-bar pass at 35,000 bars took 10.7 s at full history (float64, stride
  1) and 1.9 s with the factor's one-year band, stride 4 and float32. A
  per-query all-bar pass would take about 370 s for Lorentzian and 890 s for
  DTW (per-query time times 17,500 average queries; extrapolated, not run).
  Lorentzian stays behind the same interface: it costs 1.4-1.6x Euclidean
  per search and recalls planted copies under one-bar spikes far better
  (0.600 vs 0.275), which matters for crypto wicks. DTW is dropped: 3-19x
  slower and worst under noise and spikes; its only gain is +0.04 recall
  under warp.
- 2026-11-30 — Core contract (`autoquant/analogs.py`): candidate windows end
  strictly before the selection start; matches do not overlap each other or
  the selection (greedy by rank); ties break by distance, then earlier end
  bar; windows are z-normalized close shapes (flat or non-finite windows are
  unusable and counted); a match whose forward window reaches the selection
  start stays in the match list with status `excluded-reaches-selection` and
  is counted, not summarized; forward paths are `close[e+i]/close[e]`. The
  payload carries `authority` with forecast, selection and trading all
  `none`. Source is a Run's hash-verified frozen base-interval bars
  (`--run`) or the Project snapshot's hash-verified base bars.
- 2026-11-30 — Distance seam for [[plans/lorentzian-knn-temporal-factor]]:
  `autoquant.analogs.ROW_DISTANCES` maps a distance id to
  `(candidates_z (n, w), query_z (w,)) -> (n,)`. The local
  `_lorentzian_rows` is a stand-in; when the shared Lorentzian module lands,
  register its row distance under `"lorentzian"`. Search, payload and tests
  do not change.
- 2026-11-30 — Causal factor (`examples/similar_pattern_analogs/candidate.py`,
  self-contained): at bar t, window ends e are eligible only when
  `e + 24 <= t` and `e <= t - 24`; 24-bar window, 10 matches, 24-bar label,
  forecast = mean forward log return of the matches; components mean,
  median, hit rate minus 0.5, mean correlation (4, role
  `cross-sectional-score`). The first BTC Run timed out at the fixed 60 s
  Judge limit (full history, about 9 s per pass, about 8 passes per Run).
  The repair, before any successful Run: one-year lookback
  (`LOOKBACK_BARS = 8760`), candidate stride 4 (as in the upstream
  Lorentzian scan), float32 similarity in fixed-shape blocks, and a 3-match
  warm-up floor for the 256-bar preflight. Prefix runs are bit-identical,
  and a float64 brute-force reference agrees on every bar of a 700-bar test
  fixture and on 1,577 of 1,577 bars of a scratch check. The factor form
  therefore differs from `aq analogs`, which searches full history at
  stride 1.
- 2026-11-30 — BTC hourly evaluation, Project `analog-forecast-btc-1h`
  (package `lorentzian-knn-btc-1h-v1`, 32,290 bars), Session
  `session-20261130T091523626153Z-5e88031b9e6d`, family
  `tf-9bb4649c0532a2b6`, 3 counted trials: the `judge.timeout` Run
  `run-20261130T091015948866Z-66275f04b5fd`, the analog Run
  `run-20261130T091454113523Z-7b919a34fbab`, and the placebo Run
  `run-20261130T091549000976Z-4bfb55e311a7` in Experiment
  `exp-0001-0b1c32d0e726`. The placebo keeps the same matches and takes each
  label from a hash-chosen earlier bar `sigma(e) <= e`. Mean rank IC (HAC t):

  | Horizon | Analog validation | Placebo validation | Analog test | Placebo test |
  | --- | --- | --- | --- | --- |
  | 1 | -0.0084 (-0.68) | +0.0230 (+1.86) | +0.0215 (+1.73) | +0.0091 (+0.74) |
  | 4 | -0.0096 (-0.66) | +0.0228 (+1.57) | +0.0034 (+0.24) | -0.0018 (-0.13) |
  | 12 | +0.0067 (+0.37) | +0.0287 (+1.88) | -0.0079 (-0.46) | +0.0074 (+0.47) |
  | 24 (primary) | -0.0098 (-0.50) | +0.0405 (+2.52) | -0.0147 (-0.81) | +0.0079 (+0.47) |
  | 48 | -0.0172 (-0.85) | +0.0237 (+1.39) | -0.0210 (-1.08) | -0.0012 (-0.07) |

  The analog forecast shows no predictive rank IC at any horizon and does
  not beat the placebo on validation. Core marked the placebo Experiment
  KEEP because its validation IC is higher; it is a control and must not be
  promoted. Its validation IC at 24 bars does not hold on test or train.
  Studio must present analog paths as descriptive history, not a forecast.
- 2026-11-30 — Phase 2, Studio. `GET /api/v1/run-analogs` is in
  `serve_charts` (`autoquant/studio_charts.py`): `id` is the Run (absent
  means the snapshot), plus `asset`, `start`, `end`, `k`, `forwardBars` and
  `distance`. On a single-Run price chart, Shift-drag selects a range; the
  keyboard alternatives are `[` then `]` on the focused chart and the
  start/end fields in the side panel. A completed brush requests at once.
  The request sends the bar's session date for date bars and the UTC
  instant otherwise (`analogQuery`). Studio places Core's matches by bar
  time (`analogOverlay`); the overlay id is Core's `rank`, and a match
  outside a truncated chart window keeps its id and is marked off-chart.
  Nothing is searched, ranked or summarized in the browser; a selection
  below Core's 3-bar minimum shows Core's refusal.
- 2026-11-30 — Replay: a brush is clamped to the replay cursor, and a result
  whose selection ends after the cursor is hidden (`searchVisibleAt`). Every
  match and included forward path already ends before the selection start.
  Click-to-jump eases the view over 220 ms only while Studio motion plays;
  with reduced motion the view moves at once, and any wheel, drag or key
  input interrupts the easing.
- 2026-11-30 — Copy says what the evidence is: earlier windows and what
  followed them, history and not a forecast, with Core's no-forecast,
  no-selection and no-trading authority. Each match shows Core's distance
  with "lower distance means a closer shape"; Studio derives no similarity
  score.
- 2026-11-30 — Live check on the local Run
  `run-20261130T085518708778Z-6520ffbfa3cb` (`lorentzian-knn-btc-1h`, not
  committed): a desktop Shift-drag over 2026-11-24 23:00..2026-11-27 11:00
  (61 bars) compared 32,132 earlier windows; 10 matches, all summarized,
  60% of paths ended higher over 24 bars, median end +0.27%. Clicking match
  #1 brought 2026-05-22 20:00..2026-05-25 08:00 and its forward bars into
  view. Screenshots: `D:\tmp\aq-studio-shots\phase2\analogs-*.png`.

## Verification

- `uv run python -X utf8 -m unittest tests.test_analogs -v`: exit 0, 11 tests
  OK. They cover determinism; 120 random selections with no match or
  included forward bar at or after the selection start, pairwise
  non-overlap, sorted distances, and an unchanged result after replacing
  every bar after the selection; planted repeats ranking first for both
  distances; tie-break; forward band and hit rate; refusal codes; the
  `aq analogs` CLI on `sample-research-desk`; analog and placebo passing
  `evaluate_factor` with 3 prefix cuts; completed-label causality;
  brute-force agreement; and the placebo index `sigma(e) <= e`.
- `uv run python -X utf8 examples/similar_pattern_analogs/distance_experiment.py`:
  exit 0, numbers above.
- `uv run python -X utf8 -m autoquant analogs . --project
  lorentzian-knn-btc-1h --run run-20261130T085518708778Z-6520ffbfa3cb
  --start 2026-11-20T00:00:00Z --end 2026-11-20T23:00:00Z --k 5
  --forward-bars 24`: exit 0. The `--json` form without `--run` reads the
  hash-verified snapshot: exit 0.
- `aq session start projects/analog-forecast-btc-1h --study
  ohlcv-factor-quality --request projects/analog-forecast-btc-1h/request.json`:
  exit 1 twice (`session.baseline-preflight-failed`, then
  `session.baseline-failed` after `judge.timeout`), exit 0 after the repair.
  `aq experiment evaluate ... --session
  session-20261130T091523626153Z-5e88031b9e6d`: exit 0, KEEP.
- `uv run python -X utf8 scripts/check_doc_links.py`: exit 0.
- `tests.test_cli.AgentCliTests.test_capabilities_describe_every_public_command`
  now lists `analogs`. It still fails on `run.chart` and
  `run.feature-space`, which another change added to capabilities without
  updating the expected list.
- Full suite not run (host memory limit).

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
- Screenshots: `D:\tmp\aq-studio-shots\phase2\analogs-*.png` (local
  `lorentzian-knn-btc-1h` Run, Shift-drag then click-to-jump).

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Phase 1: distance experiment, Core search and forward summary,
  `aq analogs` CLI, causal factor candidate, and BTC analog-versus-placebo
  Runs. Studio route, range brushing, bilingual copy, and documentation
  remain (phase 2).
- 2026-11-30 — Phase 2 on branch `plans/ai-edge-phase2`: Studio GET route,
  chart brushing with keyboard alternatives, match overlay, forward-band
  side panel, bilingual copy, route and UI tests, [[docs/STUDIO]] and
  [[docs/CLI]] sections, screenshots. A design contract remains.
- 2026-11-30 — Design contract [[docs/design/similar-pattern-analogs]] and
  design-map entry; `ANALOG_SEARCH_JSON_SCHEMA` behind
  `aq schema analog-search`, validated against the CLI payload and the
  null-summary shape in `tests/test_analogs.py`. Review fix: the chart drops
  a result searched on another asset and clears on Run, asset or dataset
  change.

## Completion

Pending.
