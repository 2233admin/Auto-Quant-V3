export type TearStatistic = { value: number | null; observations: number; shortSample: boolean }
export type TearPoint = {
  timestamp: string; groupReturns: number[]; groupSizes: number[]; turnover: (number | null)[]
  gross: number; net: number | null; tradedNotional: number
  groupCumulative: (number | null)[]; grossCumulative: number | null; netCumulative: number | null
  /** Added with `derived`; an older Core sends none of the three. Indices start at 1, like `groupCumulative`. */
  universeReturn?: number; universeCumulative?: number | null
  /** One per group: group index / universe index; 1.0 is level with the universe. */
  relativeCumulative?: (number | null)[]
}
/**
 * Core's scaling of the per-bar mean and volatility by the Study's declared bars per year P and primary horizon h:
 * return = mean per bar x P / h, volatility = volatility per bar x sqrt(P / h), the ratio is their quotient.
 */
export type TearAnnualized = { return: number | null; volatility: number | null; sharpe: number | null }
export type TearExcessAnnualized = { return: number | null; volatility: number | null; informationRatio: number | null }
/**
 * Per-bar statistics of one published series (a group, the universe or the long-short spread). `annualized` is null unless
 * the Study declares bars per year and the outcome is a return; absent from an older Core.
 */
export type TearSeriesBlock = {
  observations: number; shortSample: boolean
  meanPerBar: number | null; volatilityPerBar: number | null; sharpePerBar: number | null
  /** Newey-West t of the mean. */
  hacTStatistic: number | null
  hitRate: number | null; months: number; monthlyHitRate: number | null
  /** Compounded; null when the outcome is not a return. At most 0 for the drawdown. */
  totalReturn: number | null; maximumDrawdown: number | null
  annualized?: TearAnnualized | null
}
/** A group's per-bar outcome minus the universe mean. `maximumDrawdown` is that of the group index over the universe index. */
export type TearExcessBlock = {
  observations: number; shortSample: boolean
  meanPerBar: number | null; volatilityPerBar: number | null; informationRatioPerBar: number | null
  hacTStatistic: number | null; hitRate: number | null; maximumDrawdown: number | null
  /** Annualized excess, tracking error and information ratio; null or absent like the series block's. */
  annualized?: TearExcessAnnualized | null
}
/** `group` is 1-based, 1 = lowest factor. `excess` is absent from a Core that predates it. */
export type TearGroupBlock = TearSeriesBlock & { group: number; meanExcessPerBar: number | null; excess?: TearExcessBlock; meanTurnover: number | null }
/** Core-derived statistics of one split's full group path; Studio draws them and computes none. */
export type TearDerived = {
  basis: string; authority: 'diagnostic-only'; hacLag: number
  /** Bars per year the frozen Study declares; null when it declares none, absent from an older Core. */
  periodsPerYear?: number | null
  /** Signed rank correlation of group mean against group number over all groups. */
  monotonicity: number | null
  universe: TearSeriesBlock; groups: TearGroupBlock[]
  /** `net` is null when the Study has no cost model. */
  spread: { gross: TearSeriesBlock; net: TearSeriesBlock | null }
}
export type TearSplit = {
  observations: number; shortSample: boolean; refusedBars: number; totalRows: number
  quantileMeans: TearStatistic[]; meanTurnover: TearStatistic[]
  longShortGross: TearStatistic; longShortNet: TearStatistic; path: TearPoint[]
  icDecay: (TearStatistic & { horizon: number })[]; autocorrelation: (TearStatistic & { lag: number })[]
  /** Absent from an older Core. */
  derived?: TearDerived
  /**
   * Mean rank IC between the factor observed `delay` bars earlier (0..maximumLag) and the primary-horizon outcome of the
   * current bar. Null when the Run's Judge published an older artifact; absent from an older Core.
   */
  signalDelay?: (TearStatistic & { delay: number })[] | null
  /** Core inference over `signalDelay` (schema version 3). Null from an older Judge; absent from an older Core. */
  delayHalfLife?: TearDelayHalfLife | null
}
export type TearHalfLifeShape = 'decaying' | 'persistent' | 'sign-reversal' | 'noise' | 'irregular' | 'short-sample'
/**
 * Exponential fit of |IC(delay)| on the delays that keep the delay-0 sign, with a moving-block bootstrap. Studio shows
 * these numbers as published and computes none. `upperBars` null with `finiteShare` < 1 means the upper bound is unbounded.
 */
export type TearDelayHalfLife = {
  method: string; status: 'estimated' | 'no-half-life' | 'short-sample'; shape: TearHalfLifeShape
  confidence: number; bootstrapSamples: number; blockBars: number | null; seed: number; bars: number
  intervals: { delay: number; lower: number | null; upper: number | null }[]
  fit: { ic0: number; tauBars: number | null; halfLifeBars: number | null; r2: number; points: number } | null
  halfLifeBars: number | null; lowerBars: number | null; upperBars: number | null; finiteShare: number | null
  halfIcDelayBars: number | null
}
/** One asset of the latest cross-section: factor value only, no outcome. `rank` 1 = highest factor; `group` 1 = lowest-factor group. */
export type TearCrossSectionAsset = { asset: string; factor: number; rank: number; group: number | null }
/** Factor values on the last bar that has them, sorted by rank ascending. Diagnostic only. */
export type TearCrossSection = {
  timestamp: string
  split: 'train' | 'validation' | 'test' | null
  /** The Study's group count. */
  quantiles: number
  /** Number of assets listed, at most 256. */
  total: number
  /** Number of assets with a factor value on that bar, all ranked; `total` of them are listed. Absent from an older Core. */
  ranked?: number
  assets: TearCrossSectionAsset[]
}
export type FactorTearSheet = {
  schemaVersion: number; status: 'not-published' | 'protocol-unavailable' | 'available'; reason: string | null
  quantiles?: number; primaryHorizon?: number; maximumLag?: number; minimumSampleBars?: number
  minimumGroupMembers?: number; outcome?: string
  costModel?: { model: string; baseCostBps: number; source: string } | null
  splits?: Partial<Record<'train' | 'validation' | 'test', TearSplit>>
  /** Null when the Run's Judge published an older artifact; absent from an older Core. */
  latestCrossSection?: TearCrossSection | null
}
