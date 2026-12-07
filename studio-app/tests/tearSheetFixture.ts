import type { FactorDiagnostics, FactorIcDistribution, FactorIcKind } from '../src/api'
import type { TearCrossSection, TearDerived, TearSeriesBlock, TearSplit } from '../src/pages/tearSheetTypes'

const block = (marker: number): TearSeriesBlock => ({
  observations: 1, shortSample: true, meanPerBar: marker, volatilityPerBar: null, sharpePerBar: null, hacTStatistic: null,
  hitRate: 1, months: 1, monthlyHitRate: 1, totalReturn: marker, maximumDrawdown: 0,
})

const groupBasis = 'per-bar equal-name group outcome at the primary horizon inside each purged split, gross of costs unless stated, not annualized; the universe mean is the group-size-weighted mean of the group means, which equals the equal-weight mean of every grouped name; totalReturn and maximumDrawdown compound the per-bar outcome from a starting value of 1 and overlap when the primary horizon exceeds one bar; a group\'s excess is its per-bar outcome minus the universe mean, its volatility is the tracking error per bar, the information ratio is their quotient, and the excess maximumDrawdown is the largest fall of the group index divided by the universe index'

/** Core-derived statistics as published: five groups, the universe and a gross spread; no cost model, so `net` is null. */
export const tearDerived = (marker = .0123): TearDerived => ({
  basis: groupBasis, authority: 'diagnostic-only', hacLag: 5, monotonicity: .7071,
  universe: block(marker / 5),
  groups: Array.from({ length: 5 }, (_, i) => ({ ...block(i === 4 ? marker : 0), group: i + 1, meanExcessPerBar: i === 4 ? marker * .8 : -marker / 5, excess: { observations: 42, shortSample: false, meanPerBar: i === 4 ? marker * .8 : -marker / 5, volatilityPerBar: i === 4 ? .004 : null, informationRatioPerBar: i === 4 ? 2.46 : null, hacTStatistic: null, hitRate: null, maximumDrawdown: i === 4 ? -.0321 : null }, meanTurnover: null })),
  spread: { gross: block(marker), net: null },
})

export const tearSplit = (marker = .0123): TearSplit => ({
  observations: 1, shortSample: true, refusedBars: 0, totalRows: 1,
  quantileMeans: Array.from({ length: 5 }, (_, i) => ({ value: marker * i, observations: 1, shortSample: true })),
  meanTurnover: Array.from({ length: 5 }, () => ({ value: null, observations: 0, shortSample: true })),
  longShortGross: { value: marker, observations: 1, shortSample: true },
  longShortNet: { value: null, observations: 0, shortSample: true },
  path: [{ timestamp: '2024-01-01T00:00:00', groupReturns: [0, 0, 0, 0, marker], groupSizes: [1, 1, 1, 1, 1], turnover: [null, null, null, null, null],
    gross: marker, net: null, tradedNotional: 2, groupCumulative: [1, 1, 1, 1, 1 + marker], grossCumulative: 1 + marker, netCumulative: null,
    universeReturn: marker / 5, universeCumulative: 1 + marker / 5, relativeCumulative: [.5, .5, .5, .5, marker] }],
  icDecay: [{ horizon: 1, value: marker, observations: 1, shortSample: true }],
  autocorrelation: [{ lag: 1, value: marker, observations: 1, shortSample: true }],
  derived: tearDerived(marker),
  // Delays 0..maximumLag; values distinct from the other figures so a caption can be traced to this series.
  signalDelay: [{ delay: 0, value: marker * .9, observations: 42, shortSample: false }, { delay: 1, value: marker * .4, observations: 41, shortSample: false }],
})

/**
 * The latest cross-section as Core publishes it: `total` assets by rank, five groups of equal size, rank 1 the highest
 * factor and in the highest group, all `ranked` assets listed. Asset names are A01..; factor values fall by 0.1 from 2.5.
 * The timestamp is offset-less, as Core writes a tz-naive bar.
 */
export const crossSection = (total = 25): TearCrossSection => ({
  timestamp: '2024-03-29T00:00:00', split: 'validation', quantiles: 5, total, ranked: total,
  assets: Array.from({ length: total }, (_, i) => ({ asset: `A${String(i + 1).padStart(2, '0')}`, factor: Math.round((2.5 - i * .1) * 10) / 10, rank: i + 1, group: 5 - Math.floor(i * 5 / total) })),
})

/**
 * The same tear sheet when the Study declares `judge.periods_per_year`: every derived block carries Core's annualized figures.
 * The values are fixed literals (Studio scales nothing); excess blocks keep their published nulls where the per-bar ratio is null.
 */
export function declareBarsPerYear(study: FactorDiagnostics, periodsPerYear = 8760): FactorDiagnostics {
  for (const split of Object.values(study.tearSheet!.splits!)) {
    const derived = split.derived!
    derived.periodsPerYear = periodsPerYear
    derived.basis = groupBasis.replace('not annualized;', 'per bar;') + `; the Study declares P = ${periodsPerYear} bars per year; with primary horizon h = ${study.tearSheet!.primaryHorizon} bars the annualized return is the mean per bar x P / h, the annualized volatility is the volatility per bar x sqrt(P / h), and the annualized Sharpe or information ratio is their quotient; for h > 1 the per-bar outcomes overlap, so this scaling is an approximation that assumes independent bars; annualized values exist only for a forward-return outcome and maximumDrawdown, hit rates, HAC t and IC statistics are never annualized`
    for (const block of [derived.universe, derived.spread.gross, ...(derived.spread.net ? [derived.spread.net] : []), ...derived.groups]) block.annualized = { return: .3141, volatility: .2718, sharpe: 1.1557 }
    for (const group of derived.groups) if (group.excess) group.excess.annualized = { return: .0421, volatility: group.excess.volatilityPerBar === null ? null : .1123, informationRatio: group.excess.informationRatioPerBar === null ? null : .3749 }
  }
  return study
}

/** A version-2 tear sheet: per-split `signalDelay` and `latestCrossSection` travel with schema version 2. */
export function tearStudy(): FactorDiagnostics {
  return {
    protocol: { testRole: 'sealed' }, summary: { testAudit: { meanRankIc: .987654 } },
    tearSheet: { schemaVersion: 2, status: 'available', reason: null, quantiles: 5, primaryHorizon: 1,
      maximumLag: 1, minimumSampleBars: 20, outcome: 'forward-return', costModel: null,
      splits: { train: tearSplit(.0234), validation: tearSplit(), test: tearSplit(.987654) }, latestCrossSection: crossSection() },
  } as unknown as FactorDiagnostics
}

/**
 * Turn the study into an older Run, version and fields together: `null` is how Core reads a version-1 artifact (both new
 * fields null), `absent` is an older Core that sends neither key.
 */
export function olderRun(study: FactorDiagnostics, mode: 'null' | 'absent'): FactorDiagnostics {
  const sheet = study.tearSheet!
  sheet.schemaVersion = 1
  if (mode === 'null') sheet.latestCrossSection = null
  else delete sheet.latestCrossSection
  for (const split of Object.values(sheet.splits!)) {
    if (mode === 'null') split.signalDelay = null
    else delete split.signalDelay
  }
  return study
}

/** One IC kind as Core publishes it: 20 bins symmetric about zero, lags 1..5 with one unavailable lag. */
export const icKind = (mean = .031, observations = 40): FactorIcKind => ({
  observations, shortSample: observations < 20, mean, standardDeviation: mean * 4, shareAbove: .55, shareBelow: .3,
  histogram: { binEdges: Array.from({ length: 21 }, (_, i) => Math.round((i - 10) * 10) / 1000), counts: Array.from({ length: 20 }, (_, i) => i === 12 ? observations - 19 : 1) },
  autocorrelation: Array.from({ length: 5 }, (_, i) => ({ lag: i + 1, value: i === 4 ? null : mean * (i + 1), observations: observations - i - 1, shortSample: observations - i - 1 < 20 })),
})

/** Train and validation carry ordinary numbers; every test number is the 0.987654 sentinel that must stay hidden before the audit. */
export const icDistribution = (): FactorIcDistribution => ({
  horizon: 1, tailThreshold: .02, bins: 20, maximumLag: 5, minimumSampleBars: 20, basis: 'per-bar cross-sectional IC at the primary horizon', authority: 'diagnostic-only',
  splits: [
    { split: 'train', role: 'training', rank: icKind(.021), pearson: icKind(.019) },
    { split: 'validation', role: 'selection', rank: icKind(), pearson: icKind(.027) },
    { split: 'test', role: 'visible audit', rank: { ...icKind(.987654), shareAbove: .987654 }, pearson: icKind(.987654) },
  ],
})

export function icStudy(): FactorDiagnostics {
  return { protocol: { testRole: 'sealed' }, summary: { testAudit: { meanRankIc: .987654 }, meanRankTurnover: .1234 }, icDistribution: icDistribution() } as unknown as FactorDiagnostics
}
