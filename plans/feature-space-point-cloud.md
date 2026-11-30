# Feature-space point cloud

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/58
- Related design: [[docs/design/studio-localization]] and
  [[docs/design/ohlcv-factor-lab]].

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

- [ ] The highlighted neighbours equal the Core neighbour ids exactly
      (automated test).
- [ ] At least 30 frames per second at 50,000 points on this host, measured
      with a Playwright trace.
- [ ] The bundle-size increase is recorded, and `three` is loaded only on
      this view.
- [ ] Copy is bilingual, the fallback works without WebGL, and screenshots
      are taken.

## Work

- [ ] Define and test the Core projection.
- [ ] Compare placement methods by trustworthiness of the 3D layout against
      Lorentzian-distance neighbours, and record the numbers:
      - three raw features;
      - PCA;
      - classical MDS on a sampled Lorentzian distance matrix.
- [ ] Build the shader renderer, picking, and the fallback.
- [ ] Measure performance, take screenshots, update documentation, and audit
      completion.

## Findings and decisions

- 2026-11-30 — The principal approved the `three.js` dependency. The renderer
  uses custom shaders, not a chart library.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
