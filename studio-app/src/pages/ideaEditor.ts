import type { CrossSectionDeclaration } from '../api'

/** Only unwrap the exact expression adapter authored by this UI; arbitrary Python stays Python. */
export function candidateExpression(source: string): string {
  return /^import pandas as pd\r?\n\r?\ndef compute_factor\(panel: pd\.DataFrame\) -> pd\.Series:\r?\n    return \(([\s\S]+)\)\.rename\("idea_factor"\)\r?\n?$/.exec(source)?.[1] ?? ''
}

export function expressionSource(expression: string, fallback: string): string {
  return expression.trim() ? `import pandas as pd\n\ndef compute_factor(panel: pd.DataFrame) -> pd.Series:\n    return (${expression.trim()}).rename("idea_factor")\n` : fallback
}

/**
 * The columns of `panel`, one of the two names the adapter above binds (the other is `pd`). `panel` is Core's long-form
 * factor panel: `asset` and `timestamp` (autoquant/factor_runtime.py PANEL_ID_COLUMNS) plus the Judge's OHLCV columns
 * (ohlcv_factor_lab/judge.py REQUIRED_COLUMNS). There is no operator language beyond pandas.
 */
export const PANEL_COLUMNS = ['asset', 'timestamp', 'open', 'high', 'low', 'close', 'volume'] as const
export const EXPRESSION_EXAMPLES = [
  'panel.groupby("asset")["close"].pct_change(20, fill_method=None)',
  'panel["volume"].groupby(panel["timestamp"]).rank(pct=True)',
] as const

/** Group counts a Study can freeze for the Factor tear sheet. Core and the Studio server accept exactly these. */
export const QUANTILE_CHOICES = [3, 5, 10] as const
export const DEFAULT_QUANTILES = 3

export type AnalysisWindow = { start: string; end: string }
/** Core's UTC close bound (autoquant/intake_windows.py UTC_CLOSE). */
export const UTC_CLOSE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/
/** A UTC close as the `datetime-local` control shows it, to the minute. */
export const closeInput = (value: string) => value.slice(0, 16)
/** The control's value back as a UTC close Core accepts: seconds and `Z` added. */
export const inputClose = (value: string) => (value ? `${value.length === 16 ? `${value}:00` : value.slice(0, 19)}Z` : '')
export type Exclusion = NonNullable<CrossSectionDeclaration['exclude']>[number]
export type SectionPreview = {
  coverage: AnalysisWindow; matchedAssets: string[]; changesInWindow: number; observedCellsRemoved: number
}
export type RuleCounts = Partial<Record<Exclusion, number>>
export type StagedTable = {
  path: string; name: string; sha256: string; coverage: AnalysisWindow; hasListingDates: boolean
  source: { name: string; retrievedAt: string }
  universes: Record<string, SectionPreview & { matchedAssetCount: number }>; status: Partial<Record<Exclusion, SectionPreview>>; groups: Record<string, SectionPreview>
  exclusions: RuleCounts
}
export type CreationProtocol = {
  requestedWindow?: Partial<AnalysisWindow> | null; effectiveWindow?: AnalysisWindow
  crossSection?: CrossSectionDeclaration; table?: Pick<StagedTable, 'name' | 'sha256' | 'coverage' | 'source'> | null
  crossSectionPreview?: { tables: StagedTable[]; exclusions?: RuleCounts; unavailable?: { path: string; issues: { code: string; message: string }[] }[] }
}

export const defaultAnalysis = {
  horizon: 1, quantiles: DEFAULT_QUANTILES, barsPerYear: '', start: '', end: '', table: '', universe: '',
  coverage: 'complete' as 'complete' | 'partial', allowStatic: false, exclude: [] as Exclusion[],
  listedDays: 60, tail: 0, groups: '',
}
export type AnalysisDraft = typeof defaultAnalysis

export function withoutTable(draft: AnalysisDraft, table = ''): AnalysisDraft {
  return { ...draft, table, universe: '', coverage: 'complete', allowStatic: false, groups: '',
    exclude: draft.exclude.filter(rule => rule === 'one-price-bar') }
}

/** The table picker selects a source, not a declaration. Never bind an unused dependency. */
export function analysisParams(draft: AnalysisDraft, periodsPerYear: number | null, inventoryOnly = false) {
  const { horizon, start, end, quantiles, universe, coverage, allowStatic, exclude, listedDays, tail, groups } = draft
  const window: Partial<AnalysisWindow> = { ...(start && { start }), ...(end && { end }) }
  const crossSection = {
    ...((universe || groups || exclude.some(r => r !== 'one-price-bar')) && { table: draft.table }),
    ...(universe && { universe, universeCoverage: coverage, ...(allowStatic && { allowStaticUniverse: true }) }),
    ...(exclude.length > 0 && { exclude: [...exclude].sort() }),
    ...(exclude.includes('newly-listed') && { minListedDays: listedDays }),
    ...(tail && { winsorizeTailBps: tail }), ...(groups && { neutralizeGroups: groups }),
  }
  return { horizon, ...(start || end ? { window } : {}), ...(quantiles !== DEFAULT_QUANTILES && { quantiles }),
    ...(periodsPerYear !== null && { periodsPerYear }),
    ...(!inventoryOnly && Object.keys(crossSection).length > 0 && { crossSection }) }
}

export function intakeParams(dataset: string, predictionAssets: string[], draft: AnalysisDraft, periodsPerYear: number | null, inventoryOnly = false) {
  return { dataset, predictionAssets, ...analysisParams(draft, periodsPerYear, inventoryOnly) }
}
