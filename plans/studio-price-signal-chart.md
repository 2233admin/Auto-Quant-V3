# Studio price and signal chart

- Status: `proposed`
- Updated: `2026-11-30`
- Issue: https://github.com/2233admin/Auto-Quant-V3/issues/55
- Related design: [[docs/design/studio-localization]] and
  [[docs/design/agent-operator-experience]].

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

- [ ] The projection exists in CLI JSON and Studio from one Core contract.
- [ ] The chart stays responsive at 10,000 bars.
- [ ] `npm run check:i18n` passes.
- [ ] Browser screenshots show the sample desk and a Lorentzian Run.
- [ ] Comparison refuses Runs with different evaluation authority and lists
      the differing fields.

## Work

- [ ] Define and test the Core projection and CLI output.
- [ ] Add the Studio GET route.
- [ ] Build the candlestick chart, overlays, markers, and equity panel.
- [ ] Wire two-Run comparison through the existing compare route.
- [ ] Take screenshots, update documentation, and audit completion.

## Findings and decisions

- 2026-11-30 — Decide during implementation whether hand-written SVG stays
  responsive at 10,000 bars. Otherwise use canvas; a chart library would add a
  dependency and needs approval.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
