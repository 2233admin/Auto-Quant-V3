# Bar replay

- Status: `active`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/61
- Related design: [[docs/STUDIO]], [[docs/design/studio-localization]] and
  [[plans/studio-price-signal-chart]].

## Outcome

On a Run's price and signal chart, a researcher replays the Run's frozen
evidence bar by bar from a chosen UTC start bar. Signals, position markers,
equity and components appear only up to the replay cursor, as they stood when
that bar closed.

## Context

The principal asked on 2026-11-30 (issue #61) for a bar replay like the one
trading charts offer. The replay half lives on the Studio price and signal chart
([[plans/studio-price-signal-chart]]); the TradingView CSV import half of the
issue is separate intake work and is not in this plan. Replay is a reading
aid: it must not recompute or extrapolate evidence, and it must not leak any
bar after the cursor into what is drawn.

## Scope

### In scope

- Replay controls on `?view=chart`: start bar (UTC), play, pause, step back,
  step forward, speed, exit.
- A cursor that cuts the Core payload: bars, signal, component series,
  markers, equity and split windows at or before the cursor bar.
- Side-by-side charts replay on the same cursor time.
- Bilingual copy and the Studio motion setting (reduced motion).

### Out of scope

- TradingView CSV import and any other intake (another plan of issue #61).
- Recomputing a factor, signal or equity as of the cursor; replay shows what
  the immutable Run published for each bar.
- Order entry, paper trading or any trading authority.

## Acceptance

- [x] An automated test shows that at cursor t nothing after t is rendered or
      present in the data passed to the chart.
- [x] Copy is bilingual and `pnpm run check:i18n` passes.
- [x] Reduced motion is respected.
- [x] A browser screenshot shows replay.

## Work

- [x] Cut the chart payload at the cursor (`sliceToCursor`).
- [x] Replay controls, clock and follow-the-cursor view.
- [x] Reduced-motion behaviour, copy, tests and screenshots.
- [ ] Final completion audit (principal).

## Findings and decisions

- 2026-11-30 — The cut is a pure function in
  `studio-app/src/pages/chart/chartModel.ts`: `sliceToCursor(chart, t)` keeps
  rows with time ≤ t in every layer and returns the published values
  unchanged (equity keeps its compounded `netGrowth`, never re-based). The
  chart component only ever receives the cut payload, so a later bar cannot
  be drawn, hovered or read from the DOM. Core is unchanged: the cursor is a
  view over the same `aq run chart` payload.
- 2026-11-30 — Reduced motion: when Studio motion does not play (the motion
  setting is off, or `system` with `prefers-reduced-motion: reduce`), Play is
  disabled and the bar explains that playback is step by step; the step
  buttons and the start-bar field still move the cursor. The chart never
  animates between bars, so stepping is an instant state change.
- 2026-11-30 — Speeds are 1, 4, 16 and 64 bars per second. Playback stops at
  the last bar. The view follows the cursor and keeps the user's zoom span.

## Verification

- `pnpm run test:ui` — exit 0 (170 tests). In
  `studio-app/tests/price-chart.test.tsx`, "replay: at cursor t no layer
  passed to the chart holds anything after t" checks eight cursors: every
  layer's length and times, unchanged published values, and the rendered
  chart's `data-bars` / `data-last-time`. "layer status, legend and replay
  copy in both languages; reduced motion is step-only" renders the replay bar
  in English and Chinese with motion off (Play disabled, note shown) and on.
- `pnpm run check:i18n` — exit 0 (`missingCatalog: 0`); `pnpm run typecheck`
  and `pnpm run build` — exit 0.
- Browser (Playwright, `D:\tmp\aq-studio-bench\shots.cjs`): replay started,
  start bar set to 2024-09-30 and stepped once; the chart reported
  `data-last-time` 2024-10-01T00:00:00Z (bar 196 of 420). Screenshots:
  `D:\tmp\aq-studio-shots\chart-replay-en.png`,
  `chart-replay-reduced-motion-en.png` and `chart-replay-narrow-zh.png`.

## Progress log

- 2026-11-30 — Plan created; replay implemented on the price and signal chart
  and landed for review.

## Completion

Pending.
