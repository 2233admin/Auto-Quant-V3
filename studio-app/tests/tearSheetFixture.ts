import type { FactorDiagnostics, FactorIcDistribution, FactorIcKind } from '../src/api'
import type { TearDerived, TearSeriesBlock, TearSplit } from '../src/pages/tearSheetTypes'

const block = (marker: number): TearSeriesBlock => ({
  observations: 1, shortSample: true, meanPerBar: marker, volatilityPerBar: null, sharpePerBar: null, hacTStatistic: null,
  hitRate: 1, months: 1, monthlyHitRate: 1, totalReturn: marker, maximumDrawdown: 0,
})

/** Core-derived statistics as published: five groups, the universe and a gross spread; no cost model, so `net` is null. */
export const tearDerived = (marker = .0123): TearDerived => ({
  basis: 'per-bar equal-name group outcome at the primary horizon', authority: 'diagnostic-only', hacLag: 5, monotonicity: .7071,
  universe: block(marker / 5),
  groups: Array.from({ length: 5 }, (_, i) => ({ ...block(i === 4 ? marker : 0), group: i + 1, meanExcessPerBar: i === 4 ? marker * .8 : -marker / 5, meanTurnover: null })),
  spread: { gross: block(marker), net: null },
})

export const tearSplit = (marker = .0123): TearSplit => ({
  observations: 1, shortSample: true, refusedBars: 0, totalRows: 1,
  quantileMeans: Array.from({ length: 5 }, (_, i) => ({ value: marker * i, observations: 1, shortSample: true })),
  meanTurnover: Array.from({ length: 5 }, () => ({ value: null, observations: 0, shortSample: true })),
  longShortGross: { value: marker, observations: 1, shortSample: true },
  longShortNet: { value: null, observations: 0, shortSample: true },
  path: [{ timestamp: '2024-01-01', groupReturns: [0, 0, 0, 0, marker], groupSizes: [1, 1, 1, 1, 1], turnover: [null, null, null, null, null],
    gross: marker, net: null, tradedNotional: 2, groupCumulative: [1, 1, 1, 1, 1 + marker], grossCumulative: 1 + marker, netCumulative: null,
    universeReturn: marker / 5, universeCumulative: 1 + marker / 5, relativeCumulative: [.5, .5, .5, .5, marker] }],
  icDecay: [{ horizon: 1, value: marker, observations: 1, shortSample: true }],
  autocorrelation: [{ lag: 1, value: marker, observations: 1, shortSample: true }],
  derived: tearDerived(marker),
})

export function tearStudy(): FactorDiagnostics {
  return {
    protocol: { testRole: 'sealed' }, summary: { testAudit: { meanRankIc: .987654 } },
    tearSheet: { schemaVersion: 1, status: 'available', reason: null, quantiles: 5, primaryHorizon: 1,
      maximumLag: 1, minimumSampleBars: 20, outcome: 'forward-return', costModel: null,
      splits: { train: tearSplit(.0234), validation: tearSplit(), test: tearSplit(.987654) } },
  } as unknown as FactorDiagnostics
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
