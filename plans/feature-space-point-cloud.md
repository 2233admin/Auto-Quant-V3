# Feature-space point cloud

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/58
- Related design: [[docs/design/studio-localization]],
  [[docs/design/ohlcv-factor-lab]] and [[docs/STUDIO]].

## Outcome

Studio draws a Run's real feature vectors as an interactive 3D point cloud.
For the selected bar it highlights the neighbours the Core neighbour search
chose, and colours every point by the label that followed it. A researcher
can see why the Lorentzian classifier voted the way it did.

## Context

ai-edge.io ships a Distance Algorithm Viewer that draws random points under
eight distance functions. On 2026-11-30 the principal approved `three.js` as
a Studio dependency and asked for a renderer built on custom shaders. This
viewer explains Run evidence, so its points come from the Run, not a random
generator. It depends on the features and neighbour ids published by
[[plans/lorentzian-knn-temporal-factor]].

## Scope

### In scope

- A read-only Core projection: per-bar feature vectors, the label that
  followed each bar, and the Core neighbour ids for a requested bar. The
  projection is causal: it returns only neighbours eligible at that bar.
- 3D placement: three chosen features shown directly, or a projection of all
  features. The choice is made by experiment (see Work).
- A `three.js` renderer:
  - `THREE.Points` with a custom `ShaderMaterial`;
  - round anti-aliased sprites drawn with `smoothstep` in the fragment shader;
  - size attenuation and a depth fade;
  - a glow pass on highlighted neighbours;
  - neighbour links as `LineSegments`;
  - a diverging label palette taken from Studio tokens.
- Picking, hover readouts, and camera presets. Motion honours
  `prefers-reduced-motion`.
- A list of the selected bar's neighbour ids, readable without WebGL, so the
  view keeps an accessible fallback.

### Out of scope

- Any computation of distances or neighbours in the browser. Core owns them.
- Random demonstration clouds.

## Acceptance

- [x] The highlighted neighbours equal the Core neighbour ids exactly
      (automated test).
- [x] At least 30 frames per second at 50,000 points on this host, measured
      with a Playwright trace.
- [x] The bundle-size increase is recorded, and `three` is loaded only on
      this view.
- [x] Copy is bilingual, the fallback works without WebGL, and screenshots
      are taken.

## Work

- [x] Define and test the Core projection.
- [x] Compare placement methods by trustworthiness of the 3D layout against
      Lorentzian-distance neighbours, and record the numbers:
      - three raw features;
      - PCA;
      - classical MDS on a sampled Lorentzian distance matrix.
- [x] Build the shader renderer, picking, and the fallback.
- [x] Measure performance, take screenshots and update documentation.
- [ ] Swap the reference neighbour search for the Lorentzian module's search
      and publish `factor-feature-space` from a real Run (blocked on
      [[plans/lorentzian-knn-temporal-factor]]).
- [ ] Final completion audit (principal).

## Findings and decisions

- 2026-11-30 — Core contract: `autoquant/feature_space.py`
  (`build_feature_space`, `load_run_feature_space`), printed by
  `aq run feature-space` and served by `GET /api/v1/run-feature-space`.
  A Run supplies points through the artifact kind `factor-feature-space`
  (CSV: `timestamp`, `asset`, `label`, `feature:<id>`…). No Judge writes it
  yet, so every current Run answers `not-published` with a reason.
- 2026-11-30 — Neighbour seam: `NEIGHBOUR_SEARCH` defaults to
  `reference_neighbours`, an exact causal kNN under
  `sum(log(1 + |x - y|))` with eligibility `j + horizon <= t` and
  `t - j <= maxBarsBack` (k 8, horizon 4, 2000 bars back), ties to the earlier
  bar. The upstream approximate scan in `examples/lorentzian_knn/candidate.py`
  (stride 4, running-threshold queue) chooses different neighbours; when the
  factor module lands, set `NEIGHBOUR_SEARCH` to its search (with an `id`) so
  the glowing ids are the ids that voted. The payload names the search in
  `neighbourSearch.id`.
- 2026-11-30 — Placement experiment on real data: the five Lorentzian
  features (`feature_matrix` of the candidate) on Binance BTC and ETH hourly
  bars (`staging/market-data/crypto-binance-1h-aligned-v1`, 8,729 finite bars
  each). Reference: the exact Lorentzian distance on a 1,500-bar random sample
  (seed 20261130). Trustworthiness T (Venna-Kaski) and kNN overlap with the
  Lorentzian kNN, both in the sample:

  | Asset | Placement | T@8 | kNN@8 | T@25 | kNN@25 | Time (8.7k bars) |
  | --- | --- | ---: | ---: | ---: | ---: | ---: |
  | BTC | three raw features | 0.9833 | 0.403 | 0.9808 | 0.524 | <0.01 s |
  | BTC | PCA | 0.9953 | 0.649 | 0.9951 | 0.740 | 0.44 s |
  | BTC | landmark MDS (512) | 0.9900 | 0.517 | 0.9864 | 0.613 | 0.75 s |
  | ETH | three raw features | 0.9816 | 0.402 | 0.9789 | 0.521 | <0.01 s |
  | ETH | PCA | 0.9972 | 0.680 | 0.9967 | 0.763 | <0.01 s |
  | ETH | landmark MDS (512) | 0.9926 | 0.538 | 0.9904 | 0.637 | 0.59 s |

  MDS stayed at T@8 0.9900 with 128, 512 or 1,500 landmarks, so the gap is
  the non-Euclidean distance, not the sampling. Decision: PCA
  (`DEFAULT_PLACEMENT = "pca"`): highest trustworthiness and overlap, exact,
  deterministic and cheap. Placement is a global visual layout; only the
  neighbour ids are causal.
- 2026-11-30 — Renderer: one `THREE.Points` with a `ShaderMaterial`
  (smoothstep round sprites, size attenuation, depth fade toward the
  background, base cloud dimmed while a bar is selected), a second additive
  glow pass holding only the query bar and Core's neighbours
  (`cloudModel.glowPass`), `LineSegments` from the query to each neighbour,
  and the sign-positive / sign-negative / muted tokens as the up / down /
  flat palette. Rendering is on demand; preset moves tween only when Studio
  motion plays. Raycast picking asks Core for the clicked bar's neighbours.
- 2026-11-30 — Frame rate at 50,000 points (Core payload from a synthetic
  50k fixture, served to the real Studio page by Playwright interception;
  headless Chromium 1254, 1440×900; traces `cloud-50k.json`,
  `cloud-50k-tween.json`):

  | GL backend | Phase | Rendered fps | Frame gap p50 / p95 | CPU per render p50 / p95 |
  | --- | --- | ---: | ---: | ---: |
  | RTX 4070 Ti, ANGLE D3D11 | orbit drag, 240 moves | 59.5 | 16.7 / 18.1 ms | 0.1 / 0.2 ms |
  | RTX 4070 Ti, ANGLE D3D11 | camera preset tweens | 59.9 (p95 54.3) | 16.7 / 18.4 ms | — |
  | SwiftShader (software) | orbit drag | 23.7 | 33.4 / 66.7 ms | 0.2 / 0.3 ms |
  | SwiftShader (software) | camera preset tweens | 29.9 (p95 12.0) | 33.4 / 83.3 ms | — |

  The acceptance holds on this host's GPU. A machine without a GPU falls back
  to software GL near 30 fps at p50 and below it at p95.
- 2026-11-30 — Bundle: `three` 0.187.0 (approved) plus `@types/three` for
  type checking. Lazy chunk `PointCloud-*.js` 528.54 kB (gzip 132.22 kB),
  fetched only by `?view=features`; the main chunk contains no `three` code
  (checked for `WebGLRenderer`/`ShaderMaterial`). Main-chunk growth is
  recorded in [[plans/studio-price-signal-chart]].

## Verification

- `uv run python -X utf8 -m unittest tests.test_feature_space` — exit 0, 6
  tests: neighbour ids equal an independent pure-Python search for six bars
  and are causal; lookback cap; vectors, labels and times preserved; all
  three placements deterministic; a Run without the artifact is
  `not-published`; a published artifact goes through the same builder.
- `pnpm run test:ui` — exit 0. `tests/feature-space.test.tsx` loads a Core-built
  fixture (`studio-app/tests/feature-space.fixture.json`, from
  `build_feature_space` on the test fixture with seed 11, bar 100) and checks
  that the highlight buffer, the glow pass and the neighbour lines hold
  exactly Core's ids, that colours follow labels, and that the no-WebGL list
  carries the same ids in English and Chinese.
- `pnpm run typecheck`, `pnpm run check:i18n`, `pnpm run build` — exit 0.
- Placement experiment: `D:\tmp\aq-studio-bench\placement_experiment.py`
  and `mds_landmarks.py` (`uv run python -X utf8 <script> <repo>`); frame
  rate: `D:\tmp\aq-studio-bench\run-cloud-bench.cjs` (add
  `--use-angle=swiftshader --enable-unsafe-swiftshader` for software GL).
- Screenshots in `D:\tmp\aq-studio-shots\`: `features-50k-desktop-zh`,
  `features-50k-desktop-en-light`, `features-50k-narrow-zh`,
  `features-btc-real-features-desktop-en`,
  `features-btc-real-features-narrow-zh` (the Lorentzian BTC hourly
  features computed by the candidate, as a fixture, with a hover readout), and
  `features-no-webgl-en` (Chromium with WebGL disabled: the notice and the
  neighbour table).

## Progress log

- 2026-11-30 — Plan created.
- 2026-11-30 — Core projection with the reference search, placement
  experiment, shader renderer, fallback, frame-rate measurement and
  screenshots landed for review. Real Run data waits for the Lorentzian
  module.

## Completion

Pending.
