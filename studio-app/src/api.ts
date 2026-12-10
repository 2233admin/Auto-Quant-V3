import type { ActionsBootstrap } from './actions/types'
import type { FactorTearSheet } from './pages/tearSheetTypes'
import type { PortfolioDiagnostics } from './pages/portfolio/portfolioTypes'
/** Wire types for the Studio routes this app reads. Only fields the pages use are typed. */

export type HoldoutState = { present: boolean; status: string | null }

export type LibraryPoint = { split: string; value: number }
/** Which chart a compact Factor point list is (`docs/STUDIO.md`, "Factor chart points on compact read surfaces"). */
export type FactorCurveKind = 'long-short-growth' | 'rank-ic-by-horizon'
/** `long-short-growth` points carry `value` (and `timestamp`); `rank-ic-by-horizon` points carry `horizon` and `meanRankIc`. */
export type FactorPoint = { split: string; value?: number; timestamp?: string; horizon?: number; meanRankIc?: number | null }
/**
 * The groups a published long-short spread or curve is formed from, e.g. `{groups:5,long:'Q5',short:'Q1'}`; a Run without a
 * tear sheet publishes the three-group `Q3`/`Q1`. Absent from older Cores. A compact long-short curve says how its levels
 * compound: `split-local` restarts at 1 in each split, `continuous` compounds from the first published bar; absent from
 * older Cores, whose curves restart in each split exactly when they name their groups.
 */
export type SpreadPartition = { groups?: number | null; long?: string | null; short?: string | null; compounding?: 'split-local' | 'continuous' | null }
/** How Core annualized a spread: `declared` with the Study's frozen bars per year, else the reason the annualized fields are null. */
export type SpreadAnnualization = { status: string; periodsPerYear?: number | null }
/** The validation row of a Run's long-short spread summary, fields only where published; returns and drawdown are fractions. */
export type ValidationSpread = SpreadPartition & {
  meanPerBar?: number | null; sharpePerBar?: number | null; observations?: number | null
  totalReturn?: number | null; maximumDrawdown?: number | null; annualizedReturn?: number | null; annualizedSharpe?: number | null
  annualization?: SpreadAnnualization | null
}
/** A Session trial as `factor.variant` accepts it: that Session's baseline or Experiment Run. */
export type TrialRef = { session: string; run: string }
/** A Portfolio trial's validation net figures (`docs/STUDIO.md`, "Session trial evidence"); returns and drawdown are fractions. */
export type ValidationNet = { totalReturn?: number | null; sharpe?: number | null; maximumDrawdown?: number | null; sortino?: number | null }
/** Why a history, compare or trial row carries no figures; `cause` is the failed check's own code. */
export type RowDiagnostic = { code: string; path?: string; cause?: string | null }
export const RUN_EVIDENCE_INVALID = 'studio.run-evidence-invalid'
/** One row of `GET /api/v1/session-trials`: the baseline (`sequence` 0) or one Experiment. Every field past `trial` may be absent on older Cores. */
export type SessionTrialRow = SpreadPartition & {
  trial: TrialRef; sequence: number; experimentId?: string | null; role?: string; verdict?: string | null; status?: string
  sourceHash?: string; objective?: { metric?: string; direction?: string; minimumImprovement?: number | null } | null
  objectiveValue?: number | null; parameters?: Record<string, unknown> | null
  /** Factor rows carry a Factor curve kind; Portfolio rows `portfolio-net-growth`, whose points are `{timestamp,split,value}`. */
  curveKind?: FactorCurveKind | 'portfolio-net-growth' | null; points?: FactorPoint[]
  /** Whether the Run's test audit is visible, as on history rows; not published yet, and test points draw only when true. */
  testAuditVisible?: boolean | null
  validationSpread?: ValidationSpread | null; validationNet?: ValidationNet | null
  /** The decision-matrix label: `Fixed Session baseline` or the Experiment's recorded hypothesis. */
  hypothesis?: string | null
  diagnostic?: RowDiagnostic | null
}
/** A queued or running evaluation of this Session that has no Run yet. */
export type LiveTrial = { jobId: string; status: string; hypothesis?: string | null }
export type SessionTrials = { kind?: string; projectId: string; studyId: string; sessionId: string; trials: SessionTrialRow[]; liveTrial?: LiveTrial | null }
/** How a Project's market data was verified: `recorded-manifest` means only the recorded manifest, not the bytes. */
export type MarketDataVerification = { verification: string }
export const RECORDED_MANIFEST = 'recorded-manifest'
/** `GET /api/v1/project-data-check?project=P`: the on-demand byte check of a Project's materialized data. */
export type ProjectDataCheck = {
  projectId: string; verification: string; valid: boolean; checkedAt: string | null
  diagnostics: { code: string; message: string; path?: string }[]
}
/** An archived Project as `/api/v1/workspace` lists it; `archivedAt` is null for a legacy archive. */
export type ArchivedProject = { id: string; name: string; kind?: string | null; archivedAt?: string | null }
export type FactorRedundancy = {
  schemaVersion: number; status: 'available' | 'no-comparable-peers' | 'unavailable'
  reason: string | null; split: 'validation'; authority: 'diagnostic-only'; evaluationMode?: string
  peers: { projectId: string; label: string; studyId: string; runId: string; sourceHash: string
    correlation: number | null; residualRankIc: number | null; observations: number
    pairedAssetObservations: number; residualObservations: number; residualReason: string | null }[]
  excluded: { projectId: string; reason: string }[]
}
/** A Run's role for its Factor Study: the Session baseline or leader, or the latest Run when there is no Session. */
export type FactorRunRole = 'baseline' | 'leader' | 'latest'
export type FactorSummary = SpreadPartition & {
  /** The Run this card describes, and its role; both null when untested, absent from older Cores (then the latest Run). */
  runId?: string | null
  role?: FactorRunRole | string | null
  /** The latest attempt when it is not the described Run, with its own development verdict; absent otherwise. */
  latestRunId?: string | null
  latestVerdict?: string | null
  redundancy?: FactorRedundancy | null
  buildStrategy?: StrategyRoute
  /** The Factor Study this card is: a Project lists one card per Factor Study. */
  studyId: string; studyName?: string | null; verdict: 'Supported' | 'Inconclusive' | 'Not tested' | 'Could not be tested'
  question: string; expression: string; bound: boolean
  /** The Project's request file as written; one made by `aq project intake` carries neither policy, so both are optional. */
  request: { horizonPolicy?: { primaryForwardBars?: number }; factorPolicy?: { predictionAssets?: string[] } } | null
  evidence: { runId: string; researchFamily: SelectionIntegrity['researchFamily']; selectionAdjustment: SelectionIntegrity['selectionAdjustment'] } | null
  /** The latest Run's validation summary as the factor explorer publishes it (`summary.validation`): per bar, never annualised. */
  validation: { meanRankIc?: number | null; hacTStatistic?: number | null; rankIcir?: number | null; rankHitRate?: number | null } | null
  trials: number; updatedAt: string | null; points: FactorPoint[]
  /** Absent with no evidence and from older Cores: then the points are not drawn. */
  curveKind?: FactorCurveKind | null
  protocol: { testRole?: string }; testAudit: boolean
  /** Dataset the latest Run bound, as that Run or its dataset snapshot publishes it; null fields are not published. Older Cores omit it. */
  dataset?: { id: string | null; version: string | null; frequency: string | null } | null
  /** The latest Run's validation long-short spread figures; null without a cross-sectional spread. Older Cores omit it or its newer fields. */
  validationSpread?: ValidationSpread | null
}
export type StrategyMandate = {
  schemaVersion: 1; kind: 'autoquant-strategy-mandate'; question: string; direction: 'long' | 'short' | 'long-short'
  positionRoles: Record<string, 'long-only' | 'short-only' | 'two-sided' | 'context-only'>
  benchmarkPolicy: { kind: 'cash'; symbol: null } | { kind: 'asset'; symbol: string } | { kind: 'fixed-weights'; weights: Record<string, number> }
  portfolioPolicy: { grossLimit: number; maxAbsWeight: number; assetMaxAbsWeights: Record<string, number>; annualizedVolatilityCeiling: number; baseCostBps: number; noTradeOneWay: number; referenceNav: number; decisionSchedule: { kind: 'every-bars'; bars: number; anchor: 'dataset-start' | 'session-start' } | { kind: 'calendar-month-end' } }
  callerConfirmed: boolean
}
export type StrategyConversion = {
  sourceRunId: string; sourceHash: string; inheritedSourceTrials: number
  sourceFamilies: { id: string; studyId: string; uniqueSourceTrials: number; totalExecutions: number }[]
  assets: string[]; predictionAssets: string[]; datasetPackage: string; observations: number; rlLaneSufficient: boolean
  suggestedProjectId: string; defaults: StrategyMandate; defaultsNotice: string
}
/** A forked desk's seed (`strategy.fork`): the parent desk's Portfolio Session leader. Absent on a desk built from a Factor. */
export type ParentDesk = { projectId: string; studyId: string; sessionId: string; leaderRunId: string; resultHash: string; sourceHash: string; lineageHash: string }
export type StrategyLineage = {
  valid: boolean; error?: string; lineageHash?: string; parentDesk?: ParentDesk; sourceProjectId?: string; sourceRunId?: string
  sourceQualificationStage?: string | null; sourceSelectionAdjustment?: { status: string; method: string | null; passes: boolean | null }
  sourceRunCount?: number; sourceHash?: string; inheritedSourceTrials?: number; sameMarketData?: boolean; marketIdentity?: string
  observations?: number; rlLaneSufficient?: boolean; rlRequiredObservations?: number; callerProvidedFields?: string[]
  /** `question` is the desk's own bound question; older servers omit it. */
  mandate?: { question?: string | null; direction: string | null; positionRoles: Record<string, string | null>; benchmarkPolicy: StrategyMandate['benchmarkPolicy'] | null; portfolioPolicy: StrategyMandate['portfolioPolicy'] | null }
  factorGate?: { status: string; explanation: string } | null
}
export type StrategySummary = {
  state: 'Backtested' | 'Defined' | 'Tuned'; updatedAt: string | null; points: LibraryPoint[]
  /** The Portfolio Study this card is: a Project lists one card per Portfolio Study. */
  studyId: string; studyName?: string | null; lineage?: StrategyLineage | null
  evidence?: { runId: string; researchFamily: SelectionIntegrity['researchFamily']; selectionAdjustment: StrategyAdjustment; noiseFrontier?: PortfolioNoiseFrontier } | null
  net: { totalReturn?: number | null; sharpe?: number | null; maximumDrawdown?: number | null } | null
  /** The desk's bound Research Request (same shape as a factor card's `request`); null without verified intake, absent on older servers. */
  request?: unknown
  /** Completed validation position episodes of the card's Run; the key is omitted when unpublished. */
  trades?: number | null
}
export type StrategyAdjustment = Omit<NonNullable<SelectionIntegrity['selectionAdjustment']>, 'statistics'> & {
  statistics: { deflatedSharpeProbability?: number | null; minimumTrackRecordObservations?: number | null } | null
}
export type StrategyRoute = {
  mode: 'blocked' | 'start' | 'open' | 'convert'; reasonCode: string; reason: string
  conversion?: StrategyConversion
  template: string; argv: string[]; display: string; studyId: string | null; runId: string | null
  factorRunId?: string | null
}
export type FactorReference = {
  id: string; name: string; formula: string; direction: 'higher' | 'lower' | 'diagnostic'
  evidence: string; source: string; market?: string; tags?: string[]
  evidenceUniverse?: string; plannedUniverses?: string[]
  meaning?: string; usage?: string; strategyUrl?: string
  strategyUses?: { id?: string; name: string; rule: string }[]
  replay?: {
    runId: string; dates: number; triggered: number
    versusMomentumBp: number; versusSameExposureBp: number
    daily: { day: string; first: string; second: string; cash: boolean; momentum: number; kit: number; control: number }[]
  }
}
/**
 * A Project's research lines as library cards (`autoquant/studio_library.py`): one factor card per Factor Study and one
 * strategy card per Portfolio Study, in the Project's Study order. A Project with both lanes is in both libraries.
 */
export type LibrarySummary = {
  factors: FactorSummary[]; strategies: StrategySummary[]
  factorReferences?: { factors: FactorReference[]; invalid: boolean }
}

export type ResearchState = 'none' | 'ready' | 'unavailable' | 'invalid'

/** The Project list projection inside the workspace summary (notebook.json only). */
export type ResearchSummary = {
  state: ResearchState
  direction?: string | null
  hypotheses?: number
  statusCounts?: Record<string, number>
  latestVerdict?: { hypothesis: string; label: string; at: string | null } | null
  lockbox?: 'none' | 'sealed' | 'opened'
  demo: string | null
}

export type ProjectSummary = {
  library?: LibrarySummary
  /** Shinka research direction of this Project (notebook.json projection), null when it has none. */
  research?: ResearchSummary | null
  id: string
  name: string
  description: string | null
  valid: boolean
  marketData?: MarketDataVerification | null
  diagnostics: number
  /** Active Sessions that need a new Session (`SessionSnapshot.stale`); they leave the Project valid. Older Cores omit it. */
  staleSessions?: StaleSession[]
  counts: Record<string, number | Record<string, number>>
  studies: { id: string; name: string; subjectKind: string }[]
  runCount: number
  latestRunAt: string | null
  brief: { headline: string | null; lane: string | null; stage: string | null; mode: string | null }
  externalHoldout: HoldoutState
}

export type Harness = { id: string; version: string; commit: string | null; dirty: boolean; sourceHash?: string; python?: string; buildProvenance?: string }

export type WorkspaceSummary = {
  kind: 'autoquant-studio-workspace-summary'
  generatedAt: string
  harness: Harness
  source: { scope: string; rootDir: string; workspace: { name: string; rootDir?: string; projectsDir?: string; defaultProject?: string; configurationPath?: string } | null }
  valid: boolean
  diagnostics: { path?: string; code?: string; message?: string }[]
  projects: ProjectSummary[]
  /** Archived Projects, excluded from `projects`; older Cores omit it and publish them only as restore targets. */
  archivedProjects?: ArchivedProject[]
  /** Present only when Studio was started with --allow-actions; absent means read-only. */
  actions?: ActionsBootstrap
  /** Present only under a managed (Harness) launch: a host owns the research conversation. */
  host?: { kind: string; capability: string }
}

export type BoundFactorParameters = {
  quantiles: number; evaluationMode: string; predictionAssets: string[]; scoreDirection: string
  costModel: { model: string; baseCostBps: number } | null; splitMethod: string | null
  selectionAuthority: string; testRole: string; crossSection: CrossSectionDeclaration | null
}
export type BoundFactorIntake = {
  study: { id: string; factorParameters?: BoundFactorParameters }
  dataset: { id: string; version: string; timeRange: { start: string; end: string }; frequency?: string; intervalSurface?: { baseInterval: string } }
}

export type StudyRow = {
  id: string
  name: string
  description: string
  subjectKind: string
  primaryMetric: string
  direction: string
}

export type RunRow = {
  id: string
  status: string
  studyId: string
  subject: { kind: string; name: string }
  primaryMetric: string
  primaryValue: number | null
  startedAt: string
  summary: string
  /** Present on current servers; the shape of an error entry is not fixed, so it is rendered defensively. */
  errors?: unknown[]
  failureDisposition?: string | null
  durationMs?: number | null
}

export type TimelineRow = {
  kind: string
  id: string
  at: string
  status: string
  title: string
  value: number | null
}

/** One plotted abscissa of a server-computed noise frontier; the browser draws these and computes nothing. */
export type NoiseFrontierPoint = { trials: number; expected: number; passLine?: number }
export type NoiseFrontierUnavailable = {
  schemaVersion: 1
  kind: 'factor-mean-ic' | 'portfolio-net-sharpe'
  status: 'unavailable'
  reasonCode: string
  detail: { status?: string | null; reason?: string | null; trials?: number; successfulTrials?: number | null } | null
}
/** Best mean IC expected from N noise-only trials and the IC the family-wise HAC rule demands (autoquant/studio_frontier.py). */
export type FactorNoiseFrontierSeries = {
  schemaVersion: 1; kind: 'factor-mean-ic'; status: 'available'; reasonCode: null; detail: null
  method: string | null; trials: number; axisMaximumTrials: number
  standardError: number; selectedValue: number; rawPValue: number; adjustedPValue: number
  /** Core's published family-wise verdict; null when the ledger publishes none. */
  passes: boolean | null
  expectedAtTrials: number; passLineAtTrials: number
  trialCountAssumption: string | null; totalExecutions: number | null
  leaderRunId: string | null
  curve: (NoiseFrontierPoint & { passLine: number })[]
  table: (NoiseFrontierPoint & { passLine: number })[]
}
/** Best annualized net Sharpe expected from N noise-only trials, scaled by the trial dispersion Core measured. */
export type PortfolioNoiseFrontierSeries = {
  schemaVersion: 1; kind: 'portfolio-net-sharpe'; status: 'available'; reasonCode: null; detail: null
  method: string | null; trials: number; axisMaximumTrials: number
  successfulTrials: number | null; trialDispersion: number; selectedValue: number
  passes: boolean | null; deflatedSharpeProbability: number | null
  expectedAtTrials: number
  trialCountAssumption: string | null; totalExecutions: number | null
  curve: NoiseFrontierPoint[]
  table: NoiseFrontierPoint[]
}
export type FactorNoiseFrontier = FactorNoiseFrontierSeries | NoiseFrontierUnavailable
export type PortfolioNoiseFrontier = PortfolioNoiseFrontierSeries | NoiseFrontierUnavailable

export type ProjectSnapshot = {
  rootDir?: string
  library?: LibrarySummary
  research?: ResearchSummary | null
  id: string
  name: string
  description: string
  valid: boolean
  marketData?: MarketDataVerification | null
  diagnostics: { category?: string; code?: string; message?: string }[]
  counts: Record<string, number | Record<string, number>>
  studies: StudyRow[]
  intake?: BoundFactorIntake | null
  runs: RunRow[]
  sessions: SessionSnapshot[]
  timeline: TimelineRow[]
  externalHoldout: { status?: string; state?: string } | null
  runReports?: ReportRow[]
  reviews?: ReportRow[]
  dossiers?: ReportRow[]
  agentWorkBrief: {
    focus?: { laneName?: string | null; studyName?: string; scientificStage?: string; operatingMode?: string }
    question?: { title?: string; text?: string; origin?: string } | null
    researchAgenda?: ResearchAgenda | null
    review?: { status?: string; label?: string; detail?: string; next?: string; boundary?: string } | null
    reasons?: { code?: string; message?: string }[]
    primaryAction?: { id: string; argv?: string[]; description?: string; display?: string; effect?: string }
    authority?: { selectionSplit?: string; testRole?: string; testEntersSelection?: boolean; tradingAuthority?: string }
  } | null
  factorExplorer: FactorDiagnostics | null
  /** Present when `factorExplorer` is null because that Run's hidden audit is withheld. */
  factorExplorerWithheld?: { code: string; runId: string } | null
  /** Server-computed noise frontier of the Factor selection ledger; absent from servers that predate it. */
  noiseFrontier?: FactorNoiseFrontier
  /** Lane explorers other than Factor: present means the lane has evidence; each has a native page here (Portfolio, RL, Book Risk, event study, path stress, Allocation). */
  portfolioExplorer: PortfolioDiagnostics | null
  rlExplorer: object | null
  bookRiskExplorer: object | null
  eventStudyExplorer: EventStudyDiagnostics | null
  bookPathStressExplorer: object | null
  allocationExplorer: object | null
}

export type ProjectResponse = { harness: Harness; projects: ProjectSnapshot[] }

export class ApiError extends Error {
  status?: number
  /** The server's `error.code`, when the body carried one. */
  code?: string
}

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const message = body?.error?.message ?? `${response.status} ${response.statusText}`
    const error = new ApiError(message)
    error.status = response.status
    if (typeof body?.error?.code === 'string') error.code = body.error.code
    throw error
  }
  return body as T
}

/** One rate: N and successes always present; estimate and ci95 are null when the guard withholds them. */
export type EnvelopeRate = {
  n: number
  successes: number
  guard: 'ok' | 'small-sample' | 'withheld'
  estimate: number | null
  ci95: [number, number] | null
}

export type EnvelopeStability = { firstHalf: EnvelopeRate; secondHalf: EnvelopeRate; agree: boolean | null }

export type EnvelopeOutcome = EnvelopeRate & { stability: EnvelopeStability; perYear: (EnvelopeRate & { year: number })[] }

export type EnvelopeDistribution = {
  n: number
  mean: number | null
  minimum: number | null
  maximum: number | null
  quantiles: Record<'p10' | 'p25' | 'p50' | 'p75' | 'p90', number | null>
}

export type EventStudyEvent = {
  eventIndex: number
  eventTimestamp: string
  entryTimestamp: string | null
  exitTimestamp: string | null
  gapReturn: number
  outcomeStatus: 'complete' | 'right-censored'
  primaryEligible: boolean
  overlapReason: string
  assetReturn: number | null
  referenceReturn: number | null
  excessReturn: number | null
}

export type EventStudyDiagnostics = {
  run: { id: string; status: string }
  dataset: { asset: string; referenceAsset: string; alignedObservations: number; timeRange: { start?: string; end?: string } | null }
  policy: {
    event: { asset: string; comparator: string; thresholdReturn: number }
    timing: { waitBars: number; holdingBars: number }
    references: { matchedAsset: string }
    population: { minimumEvents: number }
  }
  populations: {
    qualifyingEvents: number
    completeEvents: number
    rightCensoredEvents: number
    primaryEvents: number
    overlapExcludedEvents: number
    unconditionalObservations: number
  }
  conclusion: { status: string; minimumEvents: number; observedPrimaryEvents: number; tradingAuthority: string }
  envelope: {
    method: string
    confidenceLevel: number
    population: string
    guards: { warnBelow: number; withholdBelow: number }
    outcomes: { primaryPositiveReturn: EnvelopeOutcome; primaryPositiveExcess: EnvelopeOutcome }
    unconditionalPositiveReturn: { n: number; successes: number; estimate: number | null; ci95: null; intervalWithheldReason: string }
    returnDistribution: EnvelopeDistribution
    excessDistribution: EnvelopeDistribution
    disclaimer: string
  }
  events: EventStudyEvent[]
  warning: string
}

export type FactorSplit = 'train' | 'validation' | 'test'

/** One split's rank-IC summary. HAC t and p are null when the variance estimate is degenerate. */
export type RankSummary = {
  meanRankIc: number | null
  rankIcStandardDeviation: number | null
  rankIcir: number | null
  rankHitRate: number | null
  observations: number
  minimumObservations: number
  sufficient: boolean
  hacTStatistic: number | null
  hacNormalPValue: number | null
  /** Pearson IC mean for the same split; present on current servers. */
  meanPearsonIc?: number | null
  pearsonIcir?: number | null
}

/** One row of `stability.chronologicalFolds` (and the qualification fold lists): a rank-IC summary with its fold id. */
export type FactorFold = RankSummary & { id: string; split: FactorSplit; role: string }
export type FactorRegimeRow = RankSummary & { split: FactorSplit; role: string; regime: string }
export type FactorAssetRow = { split: FactorSplit; role: string; asset: string; rankCorrelation: number | null; observations: number }
export type FactorStyleRow = {
  split: FactorSplit
  role: string
  style: string
  meanRankCorrelation: number | null
  meanAbsoluteRankCorrelation: number | null
  observations: number
}
/** The four factor variants the qualification funnel compares, per split. */
export type FactorQualificationSplit = {
  role: string
  candidate: RankSummary
  dominantStyle: RankSummary
  styleNeutralCandidate: RankSummary
  equalRankBlend: RankSummary
  incremental: Record<string, number | null>
  candidateChronologicalFolds: FactorFold[]
  weakestCandidateFold: FactorFold | null
}

export type FactorHorizonRow = { horizon: number } & Record<FactorSplit, RankSummary & { role: string }>

export type FactorSplitWindow = { start: string; end: string; rows: number; role: string }

export type FactorIcPoint = {
  timestamp: string
  split: FactorSplit
  role: string
  regime: string
} & Record<string, string | number | null>

export type FactorQuantileRow = {
  horizon: number
  split: FactorSplit
  role: string
  low: number | null
  middle: number | null
  high: number | null
  highMinusLow: number | null
  monotonicity: number | null
  observations: number
}

/** One point of the compounded group curves: growth multiples starting near 1.0 (1.23 = +23%), gross of costs. */
export type FactorCumulativePoint = {
  timestamp: string
  split: FactorSplit
  role: string
  low: number
  middle: number
  high: number
  /** Compounded high-minus-low long-short curve. */
  spread: number
}

/** Long-short (high minus low) statistics of one split, per bar, gross of costs. Every field optional: older Cores send none. */
export type FactorSpreadStats = {
  observations?: number
  meanPerBar?: number | null
  volatilityPerBar?: number | null
  sharpePerBar?: number | null
  totalReturn?: number | null
  /** At most 0. */
  maximumDrawdown?: number | null
  hitRate?: number | null
  basis?: string
  /** Mean per bar x P / h, from the Study's declared bars per year P. Null when nothing is declared; absent from an older Core. */
  annualizedReturn?: number | null
  /** Volatility per bar x sqrt(P / h). Null when nothing is declared. */
  annualizedVolatility?: number | null
  /** Annualized return / annualized volatility. Null when nothing is declared. */
  annualizedSharpe?: number | null
}

export type FactorSpreadSplit = FactorSpreadStats & { split: FactorSplit; role?: string }

/** One asset of the Run's input panel: how many bars it has, over what span, and how much of the panel and of its factor values are present. */
export type FactorAssetAvailability = { asset: string; observations: number; start: string; end: string; inputCoverage: number; factorCoverage: number }

/** Distribution of one kind of per-bar IC (rank or Pearson) inside one split, at the primary horizon. */
export type FactorIcKind = {
  observations: number
  shortSample: boolean
  mean: number | null
  /** Population formula. */
  standardDeviation: number | null
  /** Share of bars with IC above +tailThreshold. */
  shareAbove: number | null
  /** Share of bars with IC below -tailThreshold. */
  shareBelow: number | null
  /** `binEdges` has one more value than `counts` and is symmetric about 0. */
  histogram: { binEdges: number[]; counts: number[] }
  autocorrelation: { lag: number; value: number | null; observations: number; shortSample: boolean }[]
}

/** Tail shares, histogram and autocorrelation of the published per-bar IC; splits arrive in the order train, validation, test. */
export type FactorIcDistribution = {
  horizon: number
  tailThreshold: number
  bins: number
  maximumLag: number
  minimumSampleBars: number
  basis: string
  authority: 'diagnostic-only'
  splits: { split: FactorSplit; role: string; rank: FactorIcKind; pearson: FactorIcKind }[]
}

type CoverageWindow = { start: string; end: string }
export type CrossSectionDeclaration = {
  method: 'declared-cross-section-v1'
  table?: { path: string; sha256: string }
  universe?: { name: string; coverage: 'complete' | 'partial'; membership: 'constant-in-window' | 'changes-in-window' }
  exclude?: ('suspended' | 'special-treatment' | 'limit-locked' | 'newly-listed' | 'one-price-bar')[]
  min_listed_days?: number
  winsorize_tail_bps?: 100 | 250 | 500
  neutralize?: { groups: string }
}
type SectionCoverage = { name: string; coverage: CoverageWindow; changesInWindow: number }
type CrossSectionTable = {
  name: string; sha256: string; path: string; authenticated: false; coverage: CoverageWindow
  source: { name: string; retrievedAt: string | null; sourceUri: string | null; terms: string }
  universe?: SectionCoverage & { snapshotDates?: string[] }
  groups?: SectionCoverage & { asOf?: string }
  status?: Record<string, { coverage: CoverageWindow }>
}
export type CrossSectionSplit = {
  observedCells: number
  removed: Record<'notMember' | 'suspended' | 'specialTreatment' | 'limitLocked' | 'newlyListed' | 'onePriceBar' | 'candidateMissing' | 'unlabelled' | 'smallGroup' | 'belowMinimum', number>
  bars: number; barsEvaluated: number; barsBelowMinimum: number; evaluatedCells: number; pairedCells: number
  lossShare: number | null
  membership: { tableMemberCells: number; coveredMemberCells: number; coverage: number | null }
  clippedLow: number; clippedHigh: number; tied: number; tieCutBars: number; zeroed: number; exitBarFlagged: number
}
export type CrossSection =
  | { status: 'not-declared' }
  | { status: 'error' | 'unavailable'; reason: string }
  | { status: 'available'; declared: CrossSectionDeclaration; limits: string[]; table: CrossSectionTable | null; splits: Record<FactorSplit, CrossSectionSplit> }
export type PortfolioHandoff = { blocked: false } | { blocked: true; reason: string }
export type SplitOverlap =
  | { status: 'unavailable'; reason?: string }
  | { status: 'available'; truncated: boolean; scannedRuns: number; scanLimit: number; entries: {
      projectId: string; studyId: string; window: CoverageWindow; sharedAssetCount: number; totalAssetCount: number
      sameFamily: boolean | null; familyId: string | null; selectionOverlapsEarlierTest: boolean; testOverlapsEarlierSelection: boolean
    }[] }

export type FactorDiagnostics = {
  crossSection?: CrossSection
  portfolioHandoff?: PortfolioHandoff
  splitOverlap?: SplitOverlap
  tearSheet?: FactorTearSheet
  redundancy?: FactorRedundancy
  run: { id: string; studyId: string; startedAt: string; completedAt: string; inputHash?: string; studyHash?: string; sourceHash?: string }
  dataset: {
    id: string; version: string; hash?: string; universe: string[]; timeRange: { start?: string; end?: string } | null
    /** The bar interval the Run's hashed dataset snapshot records ("1d", "1h", ...); null when it records none. Older servers do not send it. */
    baseInterval?: string | null
  }
  /** The outcome the factor claims to predict and its fixed score direction. Typed optional: a payload without it shows the direction as not published. */
  factorOutcome?: { kind: string; label: string; targetSemantics: string; scoreDirection: string }
  harness?: { id?: string; version?: string; commit?: string; dirty?: boolean; buildProvenance?: string; python?: string; sourceHash?: string }
  researchHorizon?: {
    primaryForwardBars: number
    diagnosticForwardBars: number[]
    targetSemantics: string
    selectionAuthority: { primary: string; diagnostics: string }
    source: { horizonPolicy: string; horizon: string; kind: string }
  }
  stability?: { chronologicalFolds: FactorFold[]; causalRegimes: FactorRegimeRow[]; assets: FactorAssetRow[]; styles: FactorStyleRow[] }
  predictionUniverse: { evaluationMode?: string; predictionAssets?: string[] }
  protocol: {
    selectionSplit: string
    testRole: string
    testEntersSelection: boolean
    horizons: number[]
    primaryHorizon: number
    /** Bars per year the frozen Study declares; null when it declares none, absent from an older Core. */
    periodsPerYear?: number | null
    semantics: { inference?: string; measure?: string; regimes?: string }
    splits: {
      method: string
      candidateDependent: boolean
      targetCrossesBoundary: boolean
      splits: Record<FactorSplit, FactorSplitWindow>
      horizons: Record<string, Record<FactorSplit, { purgedBoundaryRows: number; eligibleSignalRows: number }>>
    }
    /** Added with the Factor evidence page; older servers do not send it. */
    causality?: { available: boolean; reason: string | null; audit?: string; cuts?: string[]; crossAssetContext?: string | null }
  }
  summary: {
    validation?: RankSummary
    testAudit?: RankSummary
    weakestValidationFold?: { id: string; meanRankIc: number | null }
    maximumValidationStyleOverlap?: { style: string; meanRankCorrelation: number | null }
    /** Mean absolute bar-to-bar change of the factor percentile rank over the whole Run, 0..1. */
    meanRankTurnover?: number | null
  }
  /** Observed-only input availability of the Run's panel; `byAsset` is present when `available`. */
  inputAvailability: {
    available: boolean
    reason?: string
    timestamps?: number
    completeTimestamps?: number
    observationCoverage?: number
    observedRows?: number
    possibleRows?: number
    byAsset?: FactorAssetAvailability[]
  }
  /** Per-asset share of finite factor values, as the Run's factor report published it. */
  coverage?: { asset: string; coverage: number }[]
  factorQualification: {
    available: boolean
    diagnosis?: { stage: string; iterationFocus?: string; explanation: string; qualifiesForPortfolio: boolean }
    claim?: { claim: string; outcome: string; testRole: string; knownStyle?: string | null; selectionAuthority?: string; tradingAuthority?: string }
    semantics?: { diagnosticThresholds?: { minimumPositiveHacTStatistic?: number; selectionAdjustedSignificanceRequiredSeparately?: boolean } }
    selection?: { dominantStyle?: string }
    validation?: FactorQualificationSplit
    testAudit?: FactorQualificationSplit
  }
  horizonProfile: FactorHorizonRow[]
  quantileEvidence: { status: string; evaluationMode: string; reasonCode: string | null; reason: string | null; artifactRows: number }
  quantileSummary: FactorQuantileRow[]
  icPath: { totalRows: number; sampledRows: number; sampling: string; points: FactorIcPoint[] }
  /** Added with the derived factor statistics; an older Core does not send it. */
  icDistribution?: FactorIcDistribution
  /** Added with the group-return chart; older snapshots do not send it. */
  quantilePath?: {
    totalRows?: number
    sampledRows?: number
    cumulative?: { horizon: number; basis?: string; totalRows: number; sampledRows: number; points: FactorCumulativePoint[] }
  }
  /** Long-short (high minus low) statistics per split; `splits` is empty when the evaluation mode has no groups. */
  spreadSummary?: SpreadPartition & { status: string; evaluationMode?: string; horizon: number; basis: string; reasonCode: string | null; authority?: string; splits: FactorSpreadSplit[]
    /** Bars per year the frozen Study declares; null when it declares none, absent from an older Core. */
    periodsPerYear?: number | null
    annualization?: SpreadAnnualization | null }
  warning: string
}

export type SelectionIntegrity = {
  selectionMetric?: string
  selectionSplit?: string
  testRole?: string
  testEntersSelection?: boolean | null
  testExposureState?: string
  candidateTrials?: number
  evaluatedRuns?: number
  externalHoldoutRequired?: boolean | null
  externalHoldoutReason?: string
  warning?: string
  researchFamily?: { id: string; uniqueSourceTrials: number; inheritedSourceTrials?: number; effectiveSourceTrials?: number; inheritance?: { sourceProjectId: string; lineageHash: string }; failedSourceTrials?: number; successfulSourceTrials?: number; totalExecutions: number; trialCountAssumption: string; reproducible: boolean }
  selectionAdjustment?: {
    status: string
    method: string | null
    reason: string | null
    passes: boolean | null
    interpretation: string
    confidenceLevel: number
    statistics: {
      observedMeanIc: number
      rawHacPValue: number
      familywiseAdjustedPValue: number
      uniqueTrials: number
    } | null
  }
}

/** Report, Review and Dossier rows: no sample was available when this was typed, so every key is optional and read defensively. */
export type ReportRow = { id?: string; title?: string; status?: string; createdAt?: string; runId?: string } & Record<string, unknown>

export type ExperimentRow = {
  id: string
  sequence: number
  verdict: string
  hypothesis: string
  leaderValue: number | null
  candidateValue: number | null
  improvement: number | null
  runId: string
  completedAt: string
}

export type TrialRow = {
  role: string
  sequence: number
  experimentId: string | null
  runId: string
  status: string
  verdict: string
  hypothesis: string
  primaryValue: number | null
  objectiveImprovementVsBaseline: number | null
  isCurrentLeader: boolean
  /** Validation values keyed by the matrix metric descriptors; null where a trial published none. */
  metrics?: Record<string, number | null>
  /** The Run that was the Session leader when this trial was judged; null for the baseline. Absent on older servers. */
  priorLeaderRunId?: string | null
  /** The primary objective's change against the previous kept result, as Core states it; null for the baseline. */
  objectiveImprovementVsPriorLeader?: number | null
  errors: unknown[]
}

/** One column of the Session decision matrix: the descriptor behind a `TrialRow.metrics` key. */
export type MatrixMetric = { key: string; label: string; group?: string; split: string; unit: string; preference: string; selectionEligible: boolean; primary: boolean }

export type ResearchAgenda = {
  status?: string
  reason?: string | null
  moveRole?: string
  diagnosis?: { stage?: string; iterationFocus?: string; explanation?: string }
  moves?: { priority: number; id: string; title: string; hypothesis?: string; rationale?: string }[]
}

export type CampaignRow = {
  id: string
  status: string
  reason: string
  turnsCompleted: number
  experiments: number
  verdicts: { KEEP: number; REVERT: number; CRASH: number }
  startedAt: string
  completedAt: string
}

export type CampaignProgressRow = {
  campaignId: string
  status: string
  phase: string
  message: string
  turn: number
  updatedAt: string
}

/** An active Session Core marks stale (`summary.staleSessions`): it can no longer act and needs a new Session. */
export type StaleSession = { id: string; studyId: string; reason: string }

export type SessionSnapshot = {
  authority?: { valid: boolean; issues?: { code?: string; message: string }[] }
  /** A Session-level state, not a Project error: the Harness changed since the Session started, so it needs a new Session. */
  stale?: { code: string; reason: string } | null
  session?: { id?: string; status?: string; studyId?: string; createdAt?: string; updatedAt?: string; baseline?: { runId?: string }; leader?: { runId?: string; sourceHash?: string } }
  /** The Session worktree's candidate as Core hashed it when the snapshot was built (`sessions.session_snapshot`); null when unreadable. */
  candidate?: { sourceHash?: string; sourceHashes?: Record<string, string>; differsFromLeader?: boolean } | null
  /** Older snapshots: kept so a flat shape still renders. */
  id?: string
  status?: string
  studyId?: string
  selectionIntegrity?: SelectionIntegrity
  delegation?: { request?: { title?: string; question?: string; decisionContext?: string; horizon?: string; hypotheses?: string[]; constraints?: string[]; deliverables?: string[] } } | null
  experiments?: ExperimentRow[]
  campaigns?: CampaignRow[]
  progress?: CampaignProgressRow[]
  decisionMatrix?: {
    objective?: { direction?: string; metric?: string; minimumImprovement?: number }
    scope?: { trialLimit: number; totalCandidateTrials: number; displayedCandidateTrials: number; omittedCandidateTrials: number }
    metrics?: MatrixMetric[]
    trials?: TrialRow[]
  } | null
  reports?: ReportRow[]
}
