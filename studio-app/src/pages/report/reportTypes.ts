/**
 * The strategy report read model (GET /api/v1/run-report, `aq run report --json`). Studio draws these values as Core
 * published them; nothing here derives evidence. See docs/design/strategy-report.md for every definition.
 */

export type Split = 'train' | 'validation' | 'test'
export const REPORT_SPLITS: readonly Split[] = ['train', 'validation', 'test']

/** A section with no value. `unsupported` is what selection adjustment publishes (statistics null) when the evidence cannot justify it. */
export type Unavailable = { status: 'unavailable' | 'not-applicable' | 'unsupported'; reason: string }

export type PerformanceLayer = {
  totalReturn?: number | null
  annualReturn?: number | null
  annualVolatility?: number | null
  sharpe?: number | null
  sortino?: number | null
  maximumDrawdown?: number | null
  calmar?: number | null
  positiveRate?: number | null
  expectedShortfall95?: number | null
  benchmarkBeta?: number | null
  activeAnnualReturn?: number | null
  trackingError?: number | null
  informationRatio?: number | null
  observations?: number | null
  [key: string]: unknown
}

export type CurvePoint = {
  timestamp: string
  netGrowth: number
  grossGrowth: number
  benchmarkGrowth: number
  netPnl: number
  grossPnl: number
  benchmarkPnl: number
  drawdown: number
  runup: number
}

export type ExtremeRow = {
  startTimestamp: string
  extremeTimestamp: string
  endTimestamp: string | null
  depth: number
  barsToExtreme: number
  barsToRecovery: number | null
  durationBars: number
  recovered: boolean
}

export type ExtremeTable = {
  kind: 'drawdown' | 'run-up' | string
  basis: string
  count: number
  recovered: number
  maximumDepth: number | null
  averageDepth: number | null
  averageDurationBars: number | null
  rowLimit: number
  rows: ExtremeRow[]
}

export type PeriodRow = { period: string; bars: number; return: number; benchmarkReturn: number; activeReturn: number }
export type PeriodTable = {
  period: string
  periods: number
  meanReturn: number | null
  positiveRate: number | null
  best: { period: string; return: number } | null
  worst: { period: string; return: number } | null
  benchmarkCorrelation: number | null
  rowLimit: number
  truncated: boolean
  rows: PeriodRow[]
}
export const PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type Period = (typeof PERIODS)[number]

export type TradeColumn = {
  episodes: number
  wins: number
  losses: number
  flats: number
  winRate: number | null
  lossRate: number | null
  flatRate: number | null
  netContribution: number
  grossContribution: number
  totalCost: number
  grossProfit: number
  grossLoss: number
  averageWin: number | null
  averageLoss: number | null
  largestWin: number | null
  largestLoss: number | null
  payoffRatio: number | null
  profitFactor: number | null
  expectancy: number | null
  averageHoldingBars: number | null
  averageMfe: number | null
  averageMae: number | null
  largestMfe: number | null
  deepestMae: number | null
}

export type CalendarRow = { bucket: string | number; episodes: number; wins: number; losses: number; winRate: number | null; netContribution: number; meanNetContribution: number | null }

export type TradeAnalysis =
  | {
      status: 'available' | 'no-positions'
      population: string
      unit: string
      histogram: { binCount: number; bins: { lower: number; upper: number; count: number }[]; mean: number | null; median: number | null }
      streaks: { longestWinStreak: number; longestLossStreak: number; currentStreak: { outcome: 'win' | 'loss' | 'flat'; length: number } | null; order: string }
      calendar: { basis: string; hour: { status: 'available' | 'unavailable'; reason?: string; rows: CalendarRow[] }; weekday: CalendarRow[]; month: CalendarRow[] }
      columns: { all: TradeColumn; long: TradeColumn; short: TradeColumn }
      censoredSegments: { segments: number; netContribution: number; entersWinLossClaims: boolean }
    }
  | Unavailable

export type Metric = { value: number | null; source: string; [key: string]: unknown }

export type DeflatedSharpe =
  | {
      status: 'available' | string
      method: string
      passes: boolean | null
      reason: string | null
      family: { effectiveTrials: number; deskInheritedTrials: number; uniqueSourceTrials: number; inheritedSourceTrials: number; id?: string }
      statistics: { deflatedSharpeProbability: number | null; observedAnnualizedSharpe: number | null; expectedMaximumAnnualizedSharpe: number | null; [key: string]: unknown }
    }
  | Unavailable

export type SplitReport = {
  role: string
  rows: number
  performance: { gross: PerformanceLayer; net: PerformanceLayer; benchmark: PerformanceLayer | Unavailable; source: Record<string, string> }
  curve: { pointLimit: number; sampledRows: number; totalRows: number; sampling: string; points: CurvePoint[] }
  drawdowns: ExtremeTable
  runups: ExtremeTable
  periodicReturns: Record<Period, PeriodTable>
  benchmark: { totalReturn: number | null; dailyCorrelation: number | null; beta: number | null; activeAnnualReturn: number | null; trackingError: number | null; informationRatio: number | null }
  tradeAnalysis: TradeAnalysis
  metrics: {
    omega: Metric
    calmar: Metric
    recoveryFactor: Metric
    profitFactor: Metric
    expectancy: Metric
    deflatedSharpe: DeflatedSharpe
    excursion: {
      resolution: string
      unit: string
      averageSegmentMfe: number | null
      averageSegmentMae: number | null
      completeEpisodes: { averageMfe: number | null; averageMae: number | null; largestMfe: number | null; deepestMae: number | null } | null
      intrabarPrice: Unavailable
    }
  }
}

export type EpisodeRow = {
  id: string
  split: string
  role: string
  asset: string
  side: string
  entryTimestamp: string
  lastEarningTimestamp: string
  exitTimestamp: string
  entryAction: string
  exitAction: string
  leftCensored: boolean
  rightCensored: boolean
  complete: boolean
  decisionBars: number
  entryWeight: number
  peakAbsWeight: number
  averageAbsWeight: number
  grossContribution: number
  totalCost: number
  netContribution: number
  maximumFavorableExcursion: number
  maximumAdverseExcursion: number
}

export type EpisodePage = { split: Split | null; page: number; pageSize: number; pages: number; totalRows: number; order: string; rows: EpisodeRow[] }

export type ReconciliationCheck = { split: string; check: string; observed: number; reference: number; absoluteError: number; passed: boolean }

export type StrategyReport = {
  schemaVersion: number
  kind: 'autoquant-strategy-report'
  method: string
  authority: string
  selectionAuthority: string
  tradingAuthority: string
  run: { id: string; studyId: string; status: string; startedAt: string; primaryMetric: string; primaryValue: number | null; datasetHash: string; inputHash: string }
  artifacts: Record<string, { path: string; sha256: string }>
  selection: { selectionSplit: string; testRole: string; testEntersSelection: boolean; externalHoldoutRule: string; splits: Record<Split, { start: string; end: string; signalEnd: string; role: string }> }
  benchmark: { kind: string; asset: string | null; source: string; weights: Record<string, number> }
  scale: { percent: string; regular: string; referenceNav: number }
  splits: Record<Split, SplitReport>
  episodes: EpisodePage | Unavailable
  export: unknown
  reconciliation: { passed: boolean; tolerance: number; checks: ReconciliationCheck[] }
  summary: Record<string, unknown>
}

export const isUnavailable = (value: unknown): value is Unavailable =>
  !!value && typeof value === 'object' && ['unavailable', 'not-applicable', 'unsupported'].includes((value as Unavailable).status)

/** Test-split numbers are drawn only when the Run publishes its test audit as a visible diagnostic (the rule everywhere in Studio). */
export const testVisibleIn = (report: StrategyReport) => report.selection.testRole === 'visible-diagnostic'

/** The query the report page sends; the same parameters as `aq run report` (split, page, page size, points). */
export function reportQuery(project: string, run: string, split: Split, page: number, pageSize: number): URLSearchParams {
  return new URLSearchParams({ project, id: run, split, page: String(page), pageSize: String(pageSize) })
}
