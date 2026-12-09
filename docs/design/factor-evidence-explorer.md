# Factor evidence explorer

Status: V1 implemented.

Related: [[docs/ARCHITECTURE]], [[docs/CLI]], [[docs/STUDIO]],
[[docs/design/factor-diagnostics]],
[[docs/design/caller-owned-factor-outcomes]],
[[docs/design/factor-component-attribution]],
[[docs/design/factor-qualification-funnel]],
[[docs/design/research-selection-integrity]],
[[docs/design/session-decision-matrix]], and
[[docs/design/quant-research-lifecycle]].

## Scope

This document owns the read-only projection from one immutable fixed Factor Lab
Run into a bounded professional tear sheet for Agents and Studio. It defines
artifact verification, reconciliation, sampling, split roles, response schema,
CLI discovery, and browser presentation.

It does not own factor computation, targets, Judge statistics, candidate
selection, Experiment verdicts, portfolio sizing, report authorship, or trading
authority.

## Authority flow

```text
verified successful Factor Run
→ verified factor-report + daily IC + quantile + availability artifacts
→ full-history reconciliation with immutable Run metrics
→ bounded deterministic IC and quantile paths
→ fixed horizon/stability/style summaries
→ aq run factor / Studio Factor evidence explorer
```

The Run manifest hash-verifies every byte before this projection opens an
artifact. Core then checks the fixed artifact set, schema, row bounds,
chronology, split membership, horizon identity, and aggregate reconciliation.
Sampling happens last.

## Public contract

```text
aq run factor <project-or-workspace> --run <id>
  [--points 40..400] [--project <id>] [--json]
```

The result kind is `autoquant-factor-diagnostics`. The operation is read-only,
has no arbitrary file route, and returns no candidate source.

## Evidence model

`tearSheet` projects the separate versioned Judge artifact defined in
[[docs/design/full-factor-tear-sheet]]. Its full-history validation precedes
sampling; historical absence is explicit and never privately recomputed.

The read model also includes the live validation-only `redundancy` block,
defined in [[docs/design/factor-redundancy]]. It reads published factor/outcome
pairs across comparable Workspace Runs and never alters an immutable verdict.

### Identity and protocol

The projection preserves Run, Study, objective, dataset, Harness, artifact
hashes, the fixed Horizon Mandate, derived `factorOutcome`, target semantics,
style dictionary, and
split roles. The `dataset` block adds `baseInterval`: the bar interval the
dataset snapshot the Run hashed records, null when that snapshot is missing,
changed since the Run or records none. The split roles are:

- train — construction/training evidence;
- validation — the only selection split;
- test — visible audit evidence that never enters selection.

`protocol.periodsPerYear` echoes `judge.periods_per_year` in the Run's frozen
`inputs/study.json`. It is null when that Study declares none. A read never
infers this value from a historical Run's dates or current Project metadata.

### Summary

Decision-useful summary fields include:

- validation and test-audit rank/Pearson IC, ICIR, hit rate, HAC t/p, and
  observations;
- weakest validation chronological fold;
- maximum absolute validation style correlation;
- mean factor coverage and mean cross-sectional rank turnover.

Positive values are evidence, not automatic approval. The browser must not
colour significance, stability, or monotonicity as “passed” without a fixed
threshold.

### Input availability

New Runs publish `factor-availability.csv` together with
`metrics.input_availability` and the matching Factor report object. Core
reconciles every timestamp's observed input assets, finite factor assets, and
forward-target-paired assets for each declared horizon. It also verifies
observed/possible rows, complete timestamps, eligible timestamps, per-asset
observed start/end/coverage, and the explicit
`observed-only-no-fill-v1` method.

The availability artifact owns the complete source-panel union and is not
required to share the prediction clock used by daily IC evidence. This matters
for asynchronous cross-market research: context closes remain visible as
source evidence even when no target closes at the same instant. The Explorer
exposes the reconciled union as `inputAvailability`; its bounded path retains
only source rows that coincide with deterministic IC anchors, without claiming
that the two complete timelines are identical. Historical Runs without the
paired metric/artifact remain readable as
`available=false, reason=legacy-run`; partial or mismatched new evidence fails
closed.

### Declared evaluation population

The top-level `crossSection` verifies [[docs/design/declared-factor-cross-section]]
against the Run's frozen Study and table. Core reconciles the first removal of
each observed cell, dated membership counts, primary pairs on every availability
row (including purged dates), and split totals before returning `available`.
The raw factor count includes context names; it bounds but need not equal the
evaluated count. Undeclared Runs return `not-declared` without recomputation.
For historical component method V2, Core still verifies the report and artifact
identity but returns `factorComponents.available=false` with
`legacy-component-method-not-projected`; V2 did not define the V3 score measure.
`tearSheet.crossSection` remains the separate latest ranked cross-section.

`portfolioHandoff` blocks transfer of a declared population or value transform:
Portfolio uses the raw candidate. The qualification stage and development verdict
still describe the evaluated Factor; only `qualifiesForPortfolio` becomes false.
Redundancy peers must share the declaration. `splitOverlap` separately reports
overlap with earlier Workspace Studies in both selection/test directions;
neither the counts nor overlap affect selection.

### IC path and horizon profile

The complete daily artifact is checked for strict dates, declared split,
causal regime, and nullable finite rank/Pearson IC at the exact Horizon
Mandate bars. For every split/horizon, Core recomputes observation counts and
means and reconciles them to Run metrics.

The response then samples one shared timestamp index. It preserves first/last,
split boundaries, regime transitions, and the maximum absolute
primary-horizon IC. Every point retains split, role, regime, and both IC
statistics for every declared diagnostic bar so chart tabs never change the
evidence population.

### IC distribution

`icDistribution` is computed from the complete reconciled daily rows, not from
the sampled path, by `autoquant/factor/factor_derived.py`. For each of the train,
validation and test splits, and for rank and Pearson IC at the primary
horizon, it gives the observation count, mean, population standard deviation,
the share of bars with IC above 0.02 and below -0.02, a 20-bin histogram on a
range symmetric about zero, and the autocorrelation of the IC series at lags
1 to 5 with its pair count. Bars with no published IC leave every denominator;
an autocorrelation pair needs both bars present inside the same split. Fewer
than 20 observations set `shortSample`. The block is `diagnostic-only`. It is
present on every Factor Run because it needs only the daily artifact.

### Quantiles

Cross-sectional evaluation declares `quantileEvidence.status=available`. Its
complete quantile artifact must contain one unique
`timestamp × split × horizon` row with finite low/middle/high and
high-minus-low outcomes. Core recomputes mean group outcomes, spread,
monotonicity, and observation count for every split/horizon and reconciles
them to the immutable metric tree.

Quantile path points use the same sampled date anchors where available.
Studio may switch horizon and split, but it cannot re-bin assets.

`quantilePath.cumulative` is a projection of all primary-horizon quantile rows,
not only the sampled ones. Core sorts them by date and compounds each of the
low, middle, high, and high-minus-low per-bar returns across splits, so the
first point is one plus the first return. The cumulative series, not the
returns, is then thinned to at most 600 points, always keeping the first and
last points and both bars on each side of every split boundary. The object
carries `horizon`, `basis` (gross of costs and turnover), `totalRows`,
`sampledRows`, and points with `timestamp`, `split`, `role`, `low`, `middle`,
`high`, and `spread`. A per-bar return at or below -100 percent fails with
`factor.quantile-compound` instead of emitting a non-finite value. Empty
quantile artifacts publish a cumulative object with zero points.

`spreadSummary` summarizes the declared top-minus-bottom gross spread from
the verified `tearSheet.splits.*.derived.spread.gross`. Only a Run with no
tear sheet uses the original fixed three-group evidence. `groups`, `long` and
`short` identify the partition. `quantileSummary`, `quantilePath` and its
`cumulative` series remain three-group diagnostics. Each spread summary split
(`train`, `validation`, `test`, each with its `role`) includes `observations`,
`meanPerBar`, `volatilityPerBar` (sample standard deviation), `sharpePerBar`
(mean over volatility, per bar), `totalReturn` and `maximumDrawdown` of the
spread compounded within the split from a starting value of one (drawdown is
zero or negative), and `hitRate` (share of bars with a positive spread).
Everything is gross of costs and turnover. The top-level `periodsPerYear` is
the Study's declaration or null, and each split carries `annualizedReturn`
(meanPerBar x P / h), `annualizedVolatility` (volatilityPerBar x sqrt(P / h))
and `annualizedSharpe` (their quotient, null when the per-bar volatility is
null or effectively zero), with P the declared bars per year and h the primary
horizon. All three are null when the Study declares nothing or when the Factor
outcome is not a forward return; for h > 1 the per-bar outcomes overlap, so
the scaling is an approximation that assumes independent bars. Without a
declaration `basis` keeps its sentence that per-bar statistics are not
annualized because no verified periods-per-year is available; with one it
states P and the formulas. `totalReturn`, `maximumDrawdown` and `hitRate` are
never annualized. Temporal Runs publish `status=protocol-unavailable` with the
same reason code as `quantileEvidence` and no split rows. Neither field changes
any Run artifact; both are computed in the explorer from existing artifacts,
and the existing `summary.testAudit` rule still governs test visibility.


Single-asset temporal and two-asset relative-value evaluation have no
cross-sectional prediction population to divide at one timestamp. Their
immutable protocol therefore declares
`unavailable-for-temporal-evaluation-v1`, publishes a reconciled empty
quantile artifact, and projects
`quantileEvidence.status=protocol-unavailable` with reason code
`temporal-tertiles-not-defined`. The null quantile summaries are
protocol-not-applicable, not missing data or failed evidence. CLI states that
reason directly; Studio labels and disables the Quantiles tab rather than
showing an unexplained empty chart.

### Stability and style overlap

Core projects the fixed summary dictionaries as normalized rows:

- two chronological folds per split;
- causal `up/down × calm/stressed` regimes;
- per-asset time-series rank correlation;
- momentum, reversal, realized-volatility, and relative-volume style overlap.

Rows retain observations, sufficiency flags where declared, and null values.
Sparse evidence must remain visible rather than being pooled away.

### Factor qualification

New Runs bind a request-derived Factor claim and add a claim-aware one-style
artifact. A novel claim selects its comparison on train; a known-style claim
uses the caller-predeclared style. Core reconstructs candidate, style,
style-neutral residual, equal-rank blend, and candidate/residual chronological
fold evidence for every fixed split and horizon. Validation applies the
claim-specific funnel. Test is a separate visible audit.

### Candidate-declared components

New declaring Runs add `factor-components.json`. Core requires the artifact and
`metrics.factor_components` to appear together, verifies immutable identity,
requires exact metric reconciliation, then validates component count,
declarations, coverage, fixed horizons/splits, pair identities, residual peer,
fixed-blend ablation deltas, diagnosis, and authority.

The bounded projection separates predictive score components from timestamp
context and declares its evaluation mode. Cross-sectional scores show
per-date validation rank IC; single-asset and two-asset relative-value scores
show within-split temporal rank-correlation contribution. Both modes expose
association with the final factor, train-selected nearest-peer redundancy,
matching residual evidence, fixed equal-rank blend removal delta, and visible-
test audit. Context shows train-fixed state occupancy, transitions, and
evaluation-mode-correct conditional contribution. Historical incompatible
Runs project `factorComponents.available=false`; pre-1.0 mutable Workspaces are
not silently adapted. The UI explicitly says the declaration is a candidate
claim and the ablation target is not the arbitrary final factor.

## HCI

The Factor Explorer answers five questions in one reading order:

1. Is validation evidence economically and statistically non-trivial?
2. Does it persist through time and across the request-bound forward horizons?
3. Is the high-minus-low behavior monotonic rather than one lucky aggregate?
4. Is the signal stable across assets/regimes/folds and distinct from fixed
   OHLCV styles?
5. Which explicitly declared source components add validation information,
   duplicate a peer, or degrade the fixed diagnostic blend?

Studio uses a compact summary followed by:

- IC path / quantile-path tabs;
- Horizon-Mandate diagnostic-bar controls with the primary marked;
- validation / test-audit controls;
- horizon profile and fold/regime/asset/style stability tables.

Test controls and cells carry an explicit audit label. The page remains
read-only and copy-only for CLI commands.

## Bounds

- artifact size: 32 MiB each;
- daily rows: 100,000;
- quantile rows: 300,000;
- universe: 256 assets;
- response points: 40–400;
- one to five request-bound horizons, each between 1 and 252 decision bars;
- component artifact: 8 MiB; materialized components: 1–12.

Full artifacts are reconciled before these response bounds apply.

## Invariants

1. No artifact is read before immutable Run verification.
2. Exactly one fixed Factor artifact set is accepted; availability evidence is
   optional only for legacy Runs and otherwise must appear as a reconciled
   metric/artifact pair.
3. Full daily/quantile evidence reconciles before deterministic sampling;
   temporal empty quantile evidence is accepted only with the exact immutable
   protocol-unavailable declaration.
4. Validation primary-horizon mean rank IC remains the only selection
   objective.
5. Test, non-primary horizon, quantile, stability, and style evidence are
   diagnostic only.
6. Missing/sparse values remain null with observations; zero is never
   substituted.
7. CLI and Studio consume the same Core object.
8. The projection has no Project mutation, Broker, order, or account authority.
9. Qualification style selection uses train overlap only; validation/test
   cannot change it or authorize Factor promotion or RL admission.
10. Component declarations are explicit, never source-inferred; their
    diagnostics do not change final-factor selection or downstream authority.

## Decision: caller-declared annualization (2026-12-07)

Owner decision on 2026-12-07, GitHub issue 2233admin/Auto-Quant-V3#91.

Earlier rule: every Factor statistic was published per bar and never
annualized, because Core had no verified periods-per-year. Inferring one from
timestamps, interval names or exchange calendars would have put an unverified
number into published evidence.

The Study freezes bars per year in `judge.periods_per_year` (1 to 525600).
Since 2026-12-08 a new fixed Factor intake defaults this field from verified
clock authority unless the caller supplies `--periods-per-year`. See
[[docs/design/research-intake-and-dataset-snapshots]]. This initial declaration
enters `studyHash`; no read infers or backfills a number. Core publishes
annualized mean, volatility and Sharpe or information ratio beside the per-bar figures in
`spreadSummary` and `tearSheet.splits.*.derived`. A Study that declares
nothing keeps its bytes, `studyHash` and per-bar output; the new fields are
null. Annualized values are `diagnostic-only`: they never enter an objective,
gate or verdict, outcomes stay raw, and drawdowns, hit rates, HAC t and every
IC statistic stay per bar.

## Change checklist

- Add an evidence field only with fixed timing, split, unit, and selection
  semantics.
- Preserve full-file reconciliation and response bounds.
- Update schema, capability, CLI, Studio, docs, tests, and package assets
  together.
- Exercise negative/tampered evidence and a real-data Factor Run.

## Known limits

- V1 supports the fixed OHLCV Factor Lab across cross-sectional,
  single-asset-temporal, and two-asset-relative-value evaluation modes.
- HAC and style evidence are Judge-authored summaries; Core reconciles the
  underlying mean paths but does not reimplement every statistical estimator.
  The read-side blocks (`icDistribution`, and `tearSheet.splits.*.derived`
  described in [[docs/design/full-factor-tear-sheet]]) are reductions of
  published rows. IC statistics are never annualized; return series carry
  annualized values only when the Study declares bars per year (see the
  annualization decision below).
- The explorer does not estimate capacity or portfolio performance.
- The fixed single-Run HAC threshold is diagnostic only; Project-family
  selection-adjusted significance remains a separate Session-level surface.
- Cross-Run comparison remains owned by the Session Decision Matrix.

The compact Studio readers in [[docs/STUDIO]] preserve the axes of these
diagnostics. A long-short path has dates and growth multiples. Single-asset
hero bars have forward horizons and mean rank IC, not dates or returns. A
latest prediction-value snapshot must cover the whole prediction population at
one permitted evaluated bar; a later purged bar or earlier complete validation
cross-section cannot stand in for missing values.
