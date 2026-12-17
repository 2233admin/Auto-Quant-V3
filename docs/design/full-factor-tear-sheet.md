# Full Factor tear sheet

Issue #9. Related: [[docs/design/factor-diagnostics]],
[[docs/design/factor-evidence-explorer]], [[docs/design/study-run-evidence]],
[[docs/design/research-selection-integrity]].

## Frozen authority and compatibility

New Factor template Judges publish `factor-tear-sheet.json` (kind
`factor-tear-sheet`). The envelope and evidence each carry the same
`schemaVersion`, now 3; the envelope binds `inputHash`. Run metrics contain
`factor_tear_sheet`, the same evidence without full paths and without the
latest cross-section rows. Publication does not change any objective,
qualification, KEEP/REVERT logic, or legacy tertile artifact.

Version 2 adds per-split `signalDelay` and top-level `latestCrossSection`
(see below) and must carry both; version 1 must carry neither. The Judge
imports the computation from the installed package, so a new Run of any
Project publishes version 2 without a template change. Runs already on disk
keep their version 1 artifact and are never rewritten.

Version 3 adds per-split `delayHalfLife` and must carry it; versions 1 and 2
must not. See "Signal-delay half-life" below.

Optional Study `judge.quantiles` accepts exactly integer 3, 5, 10 or 20. CLI:
`aq study create ... --quantiles 5`, or `aq project intake ... --template
ohlcv-factor-lab --quantiles 5`, which writes the same judge field. Studio's action catalog lists all four; `groupsSupported.choices` lists the subset the prediction population can fill. The count participates in Study identity and
cannot be tuned inside a Session. Absence serializes exactly as before and
means 3; no old manifest or Run is rewritten. Study loading refuses an
explicit count larger than the dataset universe; the Judge also checks the
actual request-bound prediction population. New Projects copy the new template
Judge; pinned Project Judges do not change. A separate Study can explicitly
use a newly copied Judge entrypoint. Imported computation belongs to the
content-hashed Harness runtime, following the validation-pair precedent.

The tear sheet uses the same evaluated scores as the validation IC. A declared
Study records eligibility and transforms in a separate `factor-cross-section`
artifact; it does not change the schema of `latestCrossSection`. The regression
test `tests/test_factor_lab_template_cap.py` enforces the template Judge's
2,657-line ceiling.

## Bins, units and sample counts

Each primary-horizon, split-purged close pairs finite factor/outcome values,
stably sorts by factor (ties retain canonical asset-column order), then uses
`numpy.array_split` into Q approximately equal-name groups. N=1 is the minimum
members per group; at least Q distinct scores are also required. A deficient
bar is refused as a whole, counted in `refusedBars`, and never filled or
silently reduced to fewer bins. Singleton bins are explicitly disclosed.

`quantileMeans` equally averages the per-bar equal-name group means.
`meanTurnover` averages `|current names minus previous names| / |current names|`
for each group, including changing observed universes. The first bar of a
split or after refused grouping has null turnover; no cross-split transition
is used. This is different from the legacy absolute-percentile-rank-change
`mean_rank_turnover`. Every summary carries its own finite-bar observation
count; fewer than 20 sets `shortSample`. Twenty is a disclosure threshold,
not a claim of statistical sufficiency or a verdict gate. Empty means stay
null with zero observations.

Full-history group and top-minus-bottom return indices compound `1 + outcome`
at each eligible bar, independently starting at one inside each split. A
return <= -1 invalidates the subsequent curve instead of clipping it. For
primary horizons above one, overlapping windows are compounded each bar:
these are descriptive indices and can overstate investable growth. Refused
bars are absent, not zero-return observations. Sampling follows full-history
calculation. Neither annualized rates nor investable Portfolio NAV is claimed.

Forward-realized-volatility Runs retain their request-bound risk outcome for
group means and IC. Studio does not draw return indices or long-short returns
for them. Temporal evaluation explicitly returns `protocol-unavailable` with
`cross-sectional-population-required`; it never invents one-name cross-sections.

## Costs and long-short meaning

Gross spread is the top group's primary-horizon mean return minus the bottom
group's. Target weights are equal +1 funded unit in the top and -1 in the
bottom, two units gross (not the analyzer factor-weighted portfolio).

An exact fixed Study dependency `strategies/portfolio-mandate.json` supplies
the cost model when present. Otherwise an exact fixed Study Research Request
may explicitly supply `portfolioPolicy.baseCostBps` under the same existing
linear-notional contract. Supported policy is `linear-traded-notional-v1` and
the mandate's frozen `implementationPolicy.baseCostBps`; no ambient mandate or default
10 bps may be inferred. No model means `costModel: null`, null net values,
and the explicit UI state “No cost model”. An explicit zero-bps model is
different and produces net equal to gross.

Per rebalance: `tradedNotional = sum(abs(target - previousTarget))` and
`net = gross - tradedNotional * baseCostBps / 10000`. Opening costs are charged
from cash (two units notional); there is no terminal liquidation. After a
refused bar, target history resets. This is a linear target-change diagnostic:
no drift, no-trade band, impact, borrow, financing, fills or executable book is
modeled. Multi-bar outcomes overlap while cost is charged once per rebalance.
These limits stay visible beside the curve. The rate is reused from the fixed
Study, not a claim that the Factor diagnostic reproduces Portfolio accounting.

## Decay, persistence and reference methods

H is `max(researchHorizon.diagnosticForwardBars)`, including the canonically
added primary horizon. The new diagnostic covers every integer horizon/lag
1..H without changing the existing fixed horizon profile or its five-horizon
request limit.

IC decay is mean per-bar cross-sectional Spearman correlation at each forward
horizon, using average ties, at least four finite paired names, the exact
request-bound outcome, and horizon-specific 60/20/20 boundary purge. Horizons
therefore have different eligible populations. Rank autocorrelation ranks
each observed cross-section first, shifts by lag within the split's observed
union clock, Pearson-correlates rank vectors on at least four common names,
and averages finite bars. Both endpoints stay inside the same split; missing
names are never filled. Persistent ranks do not establish predictive quality.

Signal delay holds the outcome fixed and moves the signal instead. Entry `k`
(0..H inclusive) is the mean per-bar Spearman correlation between each name's
factor observed `k` rows earlier and the primary-horizon outcome of the
current bar, with the same rank rule, the same four-name minimum and the same
primary-horizon purged mask as IC decay. A bar counts only when the bar `k`
rows earlier is also inside that split's mask, so a delayed value never comes
from another split; split rows minus primary horizon minus `k` bounds the
observations. Delay 0 is the IC-decay entry at the primary horizon, value and
count. Horizon decay asks how far ahead a fresh signal predicts; signal delay
asks how much of that survives acting `k` bars late on the same outcome window.

## Latest cross-section

`latestCrossSection` lists the factor values of the last bar that has at
least one finite factor value: `timestamp`, `split` (the split whose
primary-horizon mask contains that bar, else null; the final bars are purged,
so this is usually null), `quantiles`, `total`, `ranked` and `assets`. Each
row has `asset`, `factor`, `rank` and `group`. Rank 1 is the highest factor.
Groups use the path rule on the factor values alone, since the list reads no
outcome: stable ascending order with ties kept in asset-column order,
ordinal `array_split`, group 1 the lowest. Rank is the reverse of the same
stable order, so a tie straddling a group boundary never makes the group rise
as rank increases. A bar with fewer than Q names or fewer than Q distinct
values gets null groups for every row, still ranked. `ranked` is the number of
names with a finite factor on that bar, all of them ranked; at most 256 rows
are listed, the highest ranks first, and `total` is the number listed. The
Factor panel itself is capped at 256 names, so today `total` equals `ranked`.
`ranked` is optional in schema version 2 and stays optional: it was added
after the first version 2 artifacts, which omit it and must keep loading, so
the version number did not change. Every new artifact carries it; the reader
checks it only when present and never fills it in. Without it Studio shows
only the listed count and states the cap instead of implying a complete list.
The block carries no outcome or return. It is null when the status is
`protocol-unavailable`.

Formulas follow [jqfactor_analyzer performance.py](https://github.com/JoinQuant/jqfactor_analyzer/blob/master/jqfactor_analyzer/performance.py)
and [Alphalens-reloaded performance.py](https://github.com/stefan-jansen/alphalens-reloaded/blob/main/src/alphalens/performance.py).
Independent parity tests cover 5/10 equal-size groups, group returns, turnover,
rank autocorrelation and IC decay within 1e-9, and signal delay for 3/5/10
groups. Intentional differences:
Core retains ordinal `array_split` bins rather than value-boundary `qcut`, raw
outcomes rather than default demeaning, independent split purges rather than
cross-split history, and unannualized Judge statistics (read-side annualized
figures exist only when the Study declares bars per year; see below). Core's
existing HAC inference is unchanged; these curves have no new inferential or
selection authority.

## Reader and Studio

`aq run factor --json` exposes `tearSheet`. Immutable Run verification happens
before confined artifact reading. The reader requires a unique paired
artifact/metric, exact schema/input/Study quantile/horizon/outcome identity,
32 MiB file bound, 100,000 rows per split, finite values, complete group/lag
axes, chronological primary-horizon purged paths, and consistent counts,
spread, net cost, cumulative curves and summary means. Full paths validate
before deterministic per-split thinning (40–400 points), retaining endpoints.
Malformed new evidence fails closed. Legacy absence returns `not-published`
and “Not published by this Run's Judge”, without recomputation or error.

The reader accepts versions 1 and 2, with envelope and evidence equal. A
version 1 artifact reads as before and returns `signalDelay: null` on every
split and `latestCrossSection: null`. Version 2 is checked strictly: each
delay entry has exactly `delay`, `value`, `observations` and `shortSample`
with an integer delay, the delay axis is exactly 0..H, each entry is a bounded
correlation statistic within the split population, and delay 0 equals the
primary-horizon IC-decay entry. The cross-section header has exactly the keys
above (`ranked` may be absent), and the cross-section must list unique names
from the Run's prediction universe with finite factors, `total` equal to the
row count and at most 256, an integer `ranked`, when present, no larger than
the prediction universe and with `total` equal to the smaller of `ranked` and
256, ranks exactly 1..total with non-increasing factor, groups all null or all
in 1..Q and non-increasing, `quantiles` equal to the Study's, a timestamp
inside the panel and a `split` that matches the primary-horizon signal
windows. The Run metric keeps `signalDelay` like `icDecay` and the
cross-section header without its rows, so the artifact and metric reconcile
for both versions.

### Signal-delay half-life

`autoquant/factor_half_life.py` turns each split's `signalDelay` curve into a
`delayHalfLife` record. The Judge keeps the per-bar rank IC at every delay
(each delay inside its own split window, as for `signalDelay`) and:

- fits `log|IC(d)|` on `d` over the delays that keep the delay-0 sign
  (`fit`: `ic0`, `tauBars`, `halfLifeBars`, `r2`, `points`; `tauBars` is null
  when the slope is not negative);
- resamples whole bars in moving blocks of `min(primary, bars // 4)` bars,
  500 draws, seed 117, so one bar's delays stay together, and publishes each
  delay's 90% percentile interval (`intervals[]`) and the half-life interval
  (`lowerBars`, `upperBars`; `upperBars` is null when any draw does not decay,
  with `finiteShare` the share that did);
- labels `shape`: `noise` when no delay's interval excludes zero,
  `sign-reversal` when delay 0 and delay H are both significant with opposite
  signs, `persistent` when the fit does not fall, `decaying` when it falls with
  R² >= 0.5, `irregular` otherwise, and `short-sample` under 60 bars (no
  bootstrap, no fit);
- publishes `halfIcDelayBars`, the longest delay `d` such that delays 0..d all
  keep at least half of the delay-0 IC with its sign, read from the curve
  without a fit (null for noise, sign reversal and short samples).

`status` is `estimated` only for `decaying`; then `halfLifeBars` equals the
fit's. Each split is estimated on its own bars; the test split stays an audit.
The record is diagnostic only and changes no verdict, selection or promotion.

The reader recomputes everything the published means determine: it refits
from `signalDelay[].value`, recomputes the shape from those means and the
published intervals, recomputes `halfIcDelayBars` and the block length, and
checks the record's keys, method, interval axis 0..H, ordered finite bounds,
and the status/null pattern. The bootstrap draws themselves are not
re-run. Versions 1 and 2 read with `delayHalfLife: null`.

Method reference: the QuantSkills skill-factor-decay notes (GPL-3.0), read for
method only; see `THIRD_PARTY_NOTICES.md`. Their curve is IC over cumulative
forward horizons; AutoQuant uses signal delay, which holds the outcome fixed
and so measures how fast the signal itself goes stale.

### Read-side derived statistics

After a split's full path validates and before it is thinned,
`autoquant/factor_derived.py` reduces those same rows to `derived`. It reads
no market data, runs no candidate and regroups nothing, so it needs no Judge
change and applies to every Run that already publishes a tear sheet. Thinning
the drawn path never changes a statistic.

- `derived.groups`, `derived.universe` and `derived.spread.gross`/`net` each
  carry observations, mean per bar, sample volatility per bar, Sharpe per bar,
  the Newey-West t statistic of the mean, hit rate, calendar-month hit rate
  with the month count, compounded total return and maximum drawdown. Groups
  add the mean excess over the universe and the mean turnover.
- Each group also carries `excess`, the statistics of its per-bar outcome
  minus the universe outcome of the same bar: observations, `shortSample`,
  `meanPerBar`, `volatilityPerBar` (the sample deviation with n - 1, i.e. the
  tracking error per bar, null with fewer than two bars),
  `informationRatioPerBar` (mean over that deviation, null when the deviation
  is null or effectively zero), `hacTStatistic` (same estimator and lag as
  below), `hitRate` (share of bars with an excess above zero) and
  `maximumDrawdown`, the largest fall of `relativeCumulative` from a running
  peak that starts at 1. The drawdown is null when the split has no bar or
  any of its relative values is unavailable, which includes every outcome
  that is not a forward return. The group's `meanExcessPerBar` equals
  `excess.meanPerBar`. Its only annualized figures are the optional
  `annualized` block described below.
- The universe outcome of a bar is the group-size-weighted mean of the group
  means. Groups are disjoint and cover every grouped name, so this equals the
  equal-weight mean of those names exactly.
- `derived.monotonicity` is the rank correlation between each group's mean
  outcome and its group index over all declared groups, with average ranks for
  ties and null when the means do not vary.
- Every path row gains `universeReturn`, `universeCumulative` and
  `relativeCumulative`. Cumulative values are indices from 1, like
  `groupCumulative`; a relative value is the group index divided by the
  universe index.
- The HAC lag is the larger of 5 and the primary horizon minus one, and the
  estimator is the Judge's Bartlett-weighted formula. Tests hold the two equal.
- Nothing above is annualized; the optional annualized blocks are described
  below. When the primary horizon exceeds one bar the per-bar outcomes
  overlap, so a compounded figure describes the published index and is not an
  investable return.
- For an outcome that is not a forward return the compounded fields and the
  cumulative indices are null. `net` is null when the Study has no cost model.

Annualized derived figures (2026-12-07, owner decision, issue 91).
`derived.periodsPerYear` echoes the frozen Study's declared bars per year
(`judge.periods_per_year`) or is null. Every series block (`groups[*]`,
`universe`, `spread.gross`, `spread.net`) carries `annualized`: null or
`{return, volatility, sharpe}`; every group's `excess` carries `annualized`:
null or `{return, volatility, informationRatio}`. With P the declared bars per
year and h the primary horizon: return = meanPerBar x P / h, volatility =
volatilityPerBar x sqrt(P / h), ratio = return / volatility (null when the
per-bar volatility is null or at most 1e-15). Blocks are null when nothing is
declared or the outcome is not a forward return. Drawdowns, hit rates, HAC t,
monotonicity and IC statistics are never annualized. For h > 1 the per-bar
outcomes overlap, so the scaling is an approximation that assumes independent
bars. Without a declaration `basis` is byte-identical to before; with one it
reads "per bar" and appends the formula sentence. An explicit declaration
overrides a new fixed Factor intake's verified clock default (see
[[docs/design/research-intake-and-dataset-snapshots]]). The reader never
infers a basis. It refuses a
frozen value outside the Study parser's own rule with
`factor.periods-per-year`. Diagnostic only; never enters an objective, gate or
verdict.

The block states `authority: diagnostic-only`. It never enters an objective,
a gate or a verdict.

The Factor Evidence tab shows the workbench FigureCards for group means, all
group cumulative indices, gross/net spread, group turnover, IC decay and rank
autocorrelation, plus the derived group index relative to the universe and a
statistics table with one row per group, the universe and the gross and net
spread. Each has a takeaway, metric-catalogue help and a data table.
The existing test-audit gate applies before values, captions, tables or split
controls are read; validation is the default. Charts use neutral strokes and
line patterns. Labels and definitions are English/Chinese; evidence numbers
come exclusively from the published read model. Core publishes bar times
without an offset; Studio reads them as UTC, so a printed date never shifts
with the viewer's time zone.
