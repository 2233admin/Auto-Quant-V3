/**
 * Similar-pattern analog read model (GET /api/v1/run-analogs, `aq analogs --json`) and the pure functions the chart uses
 * to ask for it and to place Core's matches on the drawn bars. Nothing here searches, ranks or summarizes: Core owns
 * the matches, distances, forward band and hit rate. See plans/similar-pattern-analogs.md.
 */
import { indexAtOrBefore } from './chartModel'

export type AnalogDistance = 'znorm-euclidean' | 'lorentzian'
export const ANALOG_DISTANCES: readonly AnalogDistance[] = ['znorm-euclidean', 'lorentzian']

export type AnalogMatch = {
  rank: number
  startIndex: number
  endIndex: number
  distance: number
  startTime: number
  endTime: number
  startTimestamp: string
  endTimestamp: string
  forward: { status: 'included' | 'excluded-reaches-selection'; finalReturn: number | null; path: number[] | null }
}

export type AnalogSearch = {
  schemaVersion: number
  kind: 'autoquant-analog-search'
  projectId: string
  asset: string
  source: { kind: string; path: string; [key: string]: unknown }
  totalBars: number
  parameters: { windowBars: number; k: number; forwardBars: number; distance: string; normalization: string; overlap: string; tieBreak: string }
  selection: { startIndex: number; endIndex: number; startTime: number; endTime: number; startTimestamp: string; endTimestamp: string; anchorClose: number }
  candidates: { windows: number; eligible: number; unusable: number }
  matches: AnalogMatch[]
  forward: {
    includedMatches: number
    excludedReachesSelection: number
    steps: number[]
    median: number[] | null
    q25: number[] | null
    q75: number[] | null
    hitRate: number | null
    meanFinalReturn: number | null
    medianFinalReturn: number | null
  }
  authority: { evidence: string; forecast: string; selection: string; trading: string }
}

/** An inclusive bar range on the drawn chart. */
export type Brush = { i0: number; i1: number }
export type AnalogParams = { k: number; forwardBars: number; distance: AnalogDistance }
/** Core's defaults (`aq analogs`): 10 matches, 24 forward bars, z-normalized Euclidean. */
export const DEFAULT_ANALOG_PARAMS: AnalogParams = { k: 10, forwardBars: 24, distance: 'znorm-euclidean' }

/**
 * Two brushed bar positions as an ordered range, clamped to the bars on the chart and to the replay cursor, so a
 * brush can never reach past the cursor. Null when nothing of the range is at or before the cursor.
 */
export function normalizeBrush(a: number, b: number, count: number, cursor: number | null = null): Brush | null {
  const last = Math.min(count - 1, cursor ?? count - 1)
  const lo = Math.max(0, Math.round(Math.min(a, b)))
  const hi = Math.min(last, Math.round(Math.max(a, b)))
  return last < 0 || lo > hi ? null : { i0: lo, i1: hi }
}

/** The bar time as Core reads a selection bound: the session date for date bars, the UTC instant otherwise. */
export function boundOf(ms: number, basis: 'date' | 'instant'): string {
  const iso = new Date(ms).toISOString()
  return basis === 'date' ? iso.slice(0, 10) : `${iso.slice(0, 19)}Z`
}

/** The GET /api/v1/run-analogs query for one brushed range: the same parameters as `aq analogs --run`. */
export function analogQuery(projectId: string, runId: string, asset: string, times: readonly number[], basis: 'date' | 'instant', brush: Brush, params: AnalogParams): URLSearchParams {
  return new URLSearchParams({
    project: projectId,
    id: runId,
    asset,
    start: boundOf(times[brush.i0], basis),
    end: boundOf(times[brush.i1], basis),
    k: String(params.k),
    forwardBars: String(params.forwardBars),
    distance: params.distance,
  })
}

/** One Core match placed on the drawn bars; `id` is Core's match rank. `forwardTo` marks the bars the forward path covers. */
export type OverlayWindow = { id: number; i0: number; i1: number; forwardTo: number | null; onChart: boolean }

const barAt = (times: readonly number[], t: number) => {
  const i = indexAtOrBefore(times, t)
  return i >= 0 && times[i] === t ? i : -1
}

/**
 * Core's matches and selection on the chart's own bar positions, matched by bar time. A match outside the drawn window
 * (a truncated chart) keeps its id and is marked off-chart; nothing is moved, merged or re-ranked.
 */
export function analogOverlay(times: readonly number[], search: AnalogSearch): { selection: Brush | null; windows: OverlayWindow[] } {
  const s0 = barAt(times, search.selection.startTime)
  const s1 = barAt(times, search.selection.endTime)
  const windows = search.matches.map((m) => {
    const i0 = barAt(times, m.startTime)
    const i1 = barAt(times, m.endTime)
    const onChart = i0 >= 0 && i1 >= 0
    const forwardTo = onChart && m.forward.status === 'included' ? Math.min(times.length - 1, i1 + search.parameters.forwardBars) : null
    return { id: m.rank, i0, i1, forwardTo, onChart }
  })
  return { selection: s0 >= 0 && s1 >= 0 ? { i0: s0, i1: s1 } : null, windows }
}

/** A Core result stays on screen only while its whole selection is at or before the replay cursor. */
/** A result belongs to the chart only when Core searched the asset the chart shows. */
export const searchForAsset = (search: AnalogSearch | null, asset: string | undefined) => (search && search.asset === asset ? search : null)

export const searchVisibleAt =(search: AnalogSearch | null, cursorTime: number | null) => (search && (cursorTime === null || search.selection.endTime <= cursorTime) ? search : null)
