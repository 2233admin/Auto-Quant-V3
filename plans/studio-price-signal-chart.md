# Studio price and signal chart

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/55
- Related design: [[docs/design/studio-localization]],
  [[docs/design/agent-operator-experience]] and [[docs/STUDIO]].

## Outcome

A Run's evidence page shows candlesticks from the Run's frozen dataset, the
factor's long/short/flat regimes, overlays for declared components, existing
trade markers, and the equity curve. Two Runs under the same evaluation
authority can be read side by side.

## Context

The principal asked on 2026-11-30 for visualization comparable to the
ai-edge.io Studio. The AutoQuant Studio (React 19, Vite, hand-written SVG, no
chart library) has curve, figure, portfolio, and paired-comparison charts.
It has no price chart, no signal or trade markers on price, and no indicator
overlays. Components such as the Lorentzian kernel estimate
([[plans/lorentzian-knn-temporal-factor]]) are hard to read without them.

## Scope

### In scope

- A read-only Core projection of price, factor, component, trade, and equity
  series for one Run. Studio receives it from a GET route and CLI emits the
  same JSON.
- A candlestick chart with regime shading, component overlays, trade markers,
  a linked equity panel, zoom, and hover readouts.
- Side-by-side reading of two Runs through the existing same-authority
  comparison ([[plans/run-history-compare]]).
- Bilingual copy.

### Out of scope

- Any recomputation of evidence in the browser.
- A free parameter-tuning UI or optimizer.
- Live data.

## Acceptance

- [x] The projection exists in CLI JSON and Studio from one Core contract.
- [x] The chart stays responsive at 10,000 bars.
- [x] `pnpm run check:i18n` passes.
- [x] Browser screenshots show the sample desk and a Lorentzian Run.
- [x] Comparison refuses Runs with different evaluation authority and lists
      the differing fields.

## Work

- [x] Define and test the Core projection and CLI output.
- [x] Add the Studio GET route.
- [x] Build the candlestick chart, overlays, markers, and equity panel.
- [x] Wire two-Run comparison through the existing compare route.
- [x] Take screenshots and update documentation.
- [ ] Final completion audit (principal).

## Findings and decisions

- 2026-11-30 — Core contract: `autoquant/run_chart.py` (`build_run_chart`,
  `build_run_chart_pair`) is the only producer. `aq run chart` prints it and
  `GET /api/v1/run-chart` (`autoquant/studio_charts.py`) serves it. Bars come
  from the Project data file named in the RunResult `dataset.sourceHashes`,
  re-hashed on every read (`run-chart.dataset-changed` refuses drift). A
  multi-interval snapshot is read at its `intervalSurface.baseInterval`.
- 2026-11-30 — What each lane publishes decides each layer; nothing is filled
  in. Portfolio Runs: `signal_state`, `factor` and `executed_weight` from
  `portfolio-decisions.csv`, entries/exits from `position-episodes.csv`
  (left-censored segments draw no entry), and `netGrowth` compounded from
  `daily-portfolio.csv`. Factor Runs: the Factor Judge publishes per-bar factor
  values only for the validation split (`factor-validation-pairs.json`); when
  those values are all in {+1, −1, 0} they are the regime
  (`stateBasis: factor-direction`). Component series need a per-bar artifact
  (`factor-values`, columns `component:<id>`) that no Judge writes yet; the
  declared component names are shown. Adding it is a Judge change and needs a
  deliberate relock.
- 2026-11-30 — Test-split signal, markers and equity are withheld in Core
  unless `run_history.test_audit_visible` holds, so CLI and Studio agree.
- 2026-11-30 — Renderer experiment (Playwright, headless Chromium 1254, this
  host's RTX 4070 Ti via ANGLE/D3D11; 1200×460 px; 60 frames of pan/zoom with
  every bar of the history in view, the worst case). Prototype layers in both
  renderers: regime shading, wicks, factor line. Script time per frame (p50 /
  p95, ms):

  | Bars | SVG none | SVG LTTB | SVG min-max | Canvas none | Canvas LTTB | Canvas min-max | Shipped canvas (all panes) |
  | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
  | 1,000 | 0.5 / 1.0 | 0.4 / 0.6 | 0.4 / 0.6 | 0.2 / 0.4 | 0.2 / 0.3 | 0.2 / 0.4 | 0.4 / 1.2 |
  | 10,000 | 5.0 / 9.3 | 0.7 / 0.8 | 0.8 / 1.2 | 1.9 / 5.3 | 0.4 / 0.6 | 0.6 / 1.8 | 1.0 / 3.7 |
  | 100,000 | 88 / 102 | 1.8 / 6.9 | 2.7 / 6.3 | 28.1 / 40.6 | 1.1 / 3.4 | 2.2 / 6.0 | 8.9 / 13.8 |

  Frame interval p50 was 16.7 ms (60 fps) in every cell except SVG without
  decimation at 100k (84.7 ms) and canvas without decimation at 100k
  (33.3 ms). The shipped chart at 100k: frame p50 16.7 ms, p95 19.2 ms.
- 2026-11-30 — Visual error of the decimation (synthetic random walk with 1%
  spike bars, 1128 px plot, every bar in view; per pixel column, true high/low
  envelope against the drawn one):

  | Bars | Min-max mean / worst / columns > 0.5 px | LTTB mean / worst / columns > 0.5 px |
  | ---: | ---: | ---: |
  | 1,000 | 0 / 0 / 0% | 0 / 0 / 0% |
  | 10,000 | 0 / 0 / 0% | 7.1 px / 29.8 px / 94.1% |
  | 100,000 | 0 / 0 / 0% | 6.2 px / 33.5 px / 94.2% |

  Min-max groups bars by the pixel their centre maps to, so it is
  pixel-identical to drawing every bar. LTTB keeps one bar per bucket chosen by
  close-price area and drops most highs and lows.
- 2026-11-30 — Decision: canvas 2D with pixel-aligned min-max decimation. With
  decimation SVG and canvas cost the same; without it canvas is 3× cheaper
  (28 vs 88 ms at 100k), and canvas keeps the hover crosshair on a separate
  overlay so hover never redraws the bars. LTTB is rejected on accuracy. No
  chart library was added.
- 2026-11-30 — Payload bound: the latest 50,000 bars by default
  (`--max-bars`/`maxBars` 100..200,000); the window reports `truncated`. The
  real Lorentzian BTC hourly Run (32,290 bars) is 2.5 MB of JSON and builds in
  0.21 s.
- 2026-11-30 — Bundle: main chunk 1,239.96 → 1,276.91 kB (+36.95 kB; gzip
  390.70 → 403.14 kB, +12.44 kB), CSS 285.08 → 289.33 kB (gzip +0.74 kB). The
  figures include the feature-space page shell and both plans' copy.
- 2026-11-30 — `aq capabilities --summary --json` has a 15,000-byte budget in
  `tests/test_cli.py`. Head is 14,604 bytes; `run.chart` and
  `run.feature-space` bring it to 14,992. The concurrent `analogs` command
  adds 204 more (15,196), which fails that budget until it is raised or the
  summary is trimmed.

## Verification

- `uv run python -X utf8 -m unittest tests.test_run_chart tests.test_feature_space`
  — exit 0, 15 tests (bars equal the frozen CSV; Portfolio signal, markers and
  equity equal the published artifacts; validation factor values and
  direction regime; test-split withholding; changed dataset refused; window
  bound; pair refusal equals `compare_protocols`; CLI `--json` data equals the
  Studio route payload equals `build_run_chart`).
- `pnpm run typecheck` exit 0; `pnpm run test:ui` exit 0 (170 tests, 0 fail;
  `tests/price-chart.test.tsx` covers min-max envelopes, replay slicing,
  refusal fields, bilingual layer status and route round trips);
  `pnpm run check:i18n` exit 0 (`missingCatalog: 0`); `pnpm run build` exit 0.
- `uv run python -X utf8 scripts/check_doc_links.py` exit 0.
- `aq run chart projects/lorentzian-knn-btc-1h --run
  run-20261130T085559677297Z-70e0466c2def` — 32,290 bars of
  `ohlcv/1h/BTC.csv` verified, signal published from
  `factor-validation-pairs.json`.
- Benchmark and screenshot scripts (not committed; they need
  `playwright-core` from another checkout):
  `D:\tmp\aq-studio-bench\run-price-bench.cjs` and `shots.cjs`; traces in
  `D:\tmp\aq-studio-bench\traces\`. Screenshots in `D:\tmp\aq-studio-shots\`:
  `chart-portfolio-desktop-zh`, `chart-portfolio-desktop-en-light`,
  `chart-portfolio-narrow-zh`, `chart-lorentzian-btc-1h-zh`,
  `chart-lorentzian-btc-1h-zoomed-out-en`, `chart-factor-run-en`,
  `chart-side-by-side-en`, `chart-refusal-en`, `chart-refusal-zh`.

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Core projection, CLI, Studio route, canvas chart, side-by-side,
  bilingual copy, renderer experiment and screenshots landed for review.

## Completion

Pending.
