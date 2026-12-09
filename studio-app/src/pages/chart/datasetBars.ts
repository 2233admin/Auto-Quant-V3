import { useEffect, useRef, useState } from 'react'
import { ApiError, getJson } from '../../api'
import { REQUEST_TIMEOUT_MS } from '../../actions/client'
import { uiTemplate, uiText } from '../../i18n'
import { latestOnly } from '../factorVariant'
import type { RunChart } from './chartModel'

/**
 * The read-only price bars of a Project's bound dataset (GET /api/v1/dataset-bars). The server selects the range and
 * aggregates `bucket` base bars into one; the browser draws what it sent and computes nothing.
 */

/** One bar: close time (UTC ISO), open, high, low, close, volume (null when the dataset has none). */
export type BarRow = [string, number | null, number | null, number | null, number | null, number | null]
export type DatasetBars = {
  schemaVersion: number
  kind: 'autoquant-studio-dataset-bars'
  dataset: { id: string; interval: string; clock: string | null; assetClass: string | null; venue: string | null }
  asset: string
  bucket: number
  from: string | null
  to: string | null
  columns: string[]
  bars: BarRow[]
  /** Bars the server left out, and the bucket that would fit the range. */
  truncated: { omitted: number; suggestedBucket: number } | null
  assets: string[]
  splits?: { name: string; from: string; to: string }[]
}
/** What the researcher chose; an absent field is left to the server. `from`/`to` are UTC closes. */
export type BarsQuery = { asset?: string; from?: string; to?: string; bucket?: number }

export const DATASET_BARS_PATH = '/api/v1/dataset-bars'
const KIND = 'autoquant-studio-dataset-bars'

export function datasetBarsUrl(project: string, query: BarsQuery & { limit?: number } = {}): string {
  const params = new URLSearchParams({ project })
  if (query.asset) params.set('asset', query.asset)
  if (query.from) params.set('from', query.from)
  if (query.to) params.set('to', query.to)
  if (query.bucket) params.set('bucket', String(query.bucket))
  if (query.limit) params.set('limit', String(query.limit))
  return `${DATASET_BARS_PATH}?${params}`
}

/** The one-bar read that decides whether the tab is offered: 404 (older server, unknown Project or dataset) hides it. */
export const barsProbeUrl = (project: string) => datasetBarsUrl(project, { limit: 1 })

export type BarsLoad =
  | { state: 'loading' }
  | { state: 'ready'; payload: DatasetBars }
  /** 404: the route, the Project or its dataset is unknown. */
  | { state: 'absent'; code: string | null; message: string }
  | { state: 'error'; code: string | null; message: string }

/** GET with the Studio read timeout. Rejects with `ApiError`; an abort by `signal` rejects as the abort. */
export async function readDatasetBars(url: string, signal?: AbortSignal, limit = REQUEST_TIMEOUT_MS): Promise<DatasetBars> {
  const controller = new AbortController()
  let timedOut = false
  const timer = globalThis.setTimeout(() => { timedOut = true; controller.abort() }, limit)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const payload = await getJson<DatasetBars | null>(url, controller.signal)
    if (!payload || payload.kind !== KIND || !Array.isArray(payload.bars)) {
      const error = new ApiError(uiText('The server answered without price bars.'))
      error.code = 'client.payload'
      throw error
    }
    return payload
  } catch (reason) {
    if (timedOut && !signal?.aborted) {
      const error = new ApiError(uiTemplate('Studio did not answer within {0} seconds.', [limit / 1000]))
      error.code = 'client.timeout'
      throw error
    }
    throw reason
  } finally {
    globalThis.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

// The server refuses with a code and no text: the reason shown is the catalogue's.
const BARS_REASONS: Record<string, () => string> = {
  'studio.bars-query': () => uiText('The range, bars per candle or limit is not valid.'),
  'studio.asset-unknown': () => uiText('The dataset does not declare this asset.'),
  'studio.dataset-invalid': () => uiText('The dataset could not be verified.'),
  'studio.dataset-unknown': () => uiText('No recorded dataset is bound.'),
  'studio.project-unknown': () => uiText('Unknown Project.'),
}

export function barsFailure(reason: unknown): BarsLoad {
  const code = reason instanceof ApiError ? reason.code ?? null : null
  const message = (code && BARS_REASONS[code]?.()) || (reason instanceof Error ? reason.message : String(reason))
  return { state: reason instanceof ApiError && reason.status === 404 ? 'absent' : 'error', code, message }
}

// Answers the server gave (bars, or 404), shared by the tab probe and the panel; failures are retried.
const settled = new Map<string, Extract<BarsLoad, { state: 'ready' | 'absent' }>>()
const CACHE_LIMIT = 24
export const cachedBars = (url: string) => settled.get(url)

/** One read as a load; never rejects. An answer read after `signal` aborted is still cached but reported as loading. */
export async function readBarsLoad(url: string, signal?: AbortSignal, read: typeof readDatasetBars = readDatasetBars): Promise<BarsLoad> {
  const hit = settled.get(url)
  if (hit) return hit
  let load: BarsLoad
  try { load = { state: 'ready', payload: await read(url, signal) } } catch (reason) { load = barsFailure(reason) }
  if (load.state === 'ready' || load.state === 'absent') {
    settled.set(url, load)
    if (settled.size > CACHE_LIMIT) settled.delete(settled.keys().next().value as string)
  }
  return signal?.aborted ? { state: 'loading' } : load
}

/**
 * Only the newest request's answer is applied: starting another (asset, range or bucket changed) or `cancel` aborts
 * the one before, and its late answer is dropped (the request token of FactorVariantDialog).
 */
export function barsLoader(apply: (url: string, load: BarsLoad) => void, read: (url: string, signal: AbortSignal) => Promise<BarsLoad> = readBarsLoad) {
  const requests = latestOnly()
  return {
    load(url: string) {
      const request = requests.begin()
      const hit = settled.get(url)
      apply(url, hit ?? { state: 'loading' })
      if (hit) return
      void read(url, request.signal).then((load) => { if (request.current()) apply(url, load) })
    },
    cancel: () => requests.cancel(),
  }
}

const UNBOUND: BarsLoad = { state: 'absent', code: null, message: '' }

/** The bars at `url`, starting from a cached answer when there is one; a null `url` asks nothing. */
export function useDatasetBars(url: string | null): BarsLoad {
  const [state, setState] = useState<{ url: string | null; load: BarsLoad }>(() => ({ url, load: (url && settled.get(url)) || { state: 'loading' } }))
  const loader = useRef<ReturnType<typeof barsLoader> | null>(null)
  loader.current ??= barsLoader((at, load) => setState({ url: at, load }))
  useEffect(() => {
    const own = loader.current!
    if (url) own.load(url)
    return () => own.cancel()
  }, [url])
  if (!url) return UNBOUND
  return state.url === url ? state.load : settled.get(url) ?? { state: 'loading' }
}

/** Whether a page offers the bars tab: not while the probe is out, never after a 404. */
export const barsTabShown = (probe: BarsLoad) => probe.state === 'ready' || probe.state === 'error'

/** Asked only for a Project the server reports as bound to verified intake: a 404 is never the expected answer. */
export const useDatasetBarsProbe = (project: string, bound: boolean) => useDatasetBars(bound ? barsProbeUrl(project) : null)

/**
 * The response as the price chart's read model: bars and split starts as published, every Run layer absent. A row
 * whose close time does not parse is not drawn.
 */
export function barsChart(projectId: string, payload: DatasetBars): RunChart {
  const rows = payload.bars.filter((row) => Number.isFinite(Date.parse(row[0])))
  const column = (k: 1 | 2 | 3 | 4 | 5) => rows.map((row) => row[k] ?? null)
  const absent = { status: 'not-published' as const, source: null, reason: null }
  return {
    schemaVersion: payload.schemaVersion,
    kind: 'autoquant-run-price-chart',
    projectId,
    // The chart resets its view when this identity changes: a new range or bucket starts from the whole response.
    runId: [payload.dataset.id, payload.bucket, payload.from ?? '', payload.to ?? ''].join('|'),
    studyId: '',
    lane: '',
    asset: payload.asset,
    assets: payload.assets,
    dataset: { id: payload.dataset.id, hash: null, path: '', sha256: '', verified: false, timeBasis: payload.dataset.interval === '1d' ? 'date' : 'instant' },
    window: { totalBars: rows.length, firstIndex: 0, returnedBars: rows.length, truncated: !!payload.truncated, maxBars: rows.length },
    testVisible: true,
    splits: (payload.splits ?? []).map((s) => ({ name: s.name, start: Date.parse(s.from), end: Date.parse(s.to) })).filter((s) => Number.isFinite(s.start)),
    bars: { time: rows.map((row) => Date.parse(row[0])), open: column(1), high: column(2), low: column(3), close: column(4), volume: column(5) },
    signal: { ...absent, factor: null, state: null, executedWeight: null },
    components: { ...absent, declared: [], series: [] },
    markers: { ...absent, items: [] },
    equity: { ...absent, time: [], value: [] },
  }
}

/** The bucket sizes to offer: 1, the one shown, and every size the server suggested for this view. */
export const bucketChoices = (bucket: number, suggested: readonly number[]) => [...new Set([1, bucket, ...suggested])].filter((k) => Number.isInteger(k) && k >= 1).sort((a, b) => a - b)
