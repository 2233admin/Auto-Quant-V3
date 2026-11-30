# Similar pattern analogs

- Status: `proposed`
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

- [ ] The search is deterministic, and a test proves no match uses a bar at
      or after the selection start.
- [ ] The analog factor passes the prefix-cut audit with no lookahead.
- [ ] On a fixture with planted repeats, the planted windows rank first.
- [ ] The analog factor is compared with a shuffled-history placebo on BTC
      hourly, with rank-IC by horizon recorded.
- [ ] CLI JSON and Studio share one Core contract, and Studio copy is
      bilingual.

## Work

- [ ] Prototype z-normalized Euclidean, Lorentzian, and DTW distances. Choose
      one by planted-repeat recall and by runtime at 35,000 bars, and record
      the numbers.
- [ ] Build the search and the forward-path summary with tests.
- [ ] Add the CLI command and the Studio route.
- [ ] Add range brushing to the price chart, with match and band overlays.
- [ ] Build the analog-forecast factor candidate and run the Judge with the
      placebo.
- [ ] Update documentation and audit completion.

## Findings and decisions

- 2026-11-30 — Plan created after the full ai-edge.io survey.

## Verification

- Pending.

## Progress log

- 2026-11-30 — Plan created.

## Completion

Pending.
