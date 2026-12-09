/**
 * The Run price chart read model (GET /api/v1/run-chart, `aq run chart --json`) and the pure functions the renderer
 * uses. Nothing here derives evidence: values are drawn as Core published them. Viewport decimation keeps every
 * pixel column's exact high/low envelope (min-max), chosen over LTTB by experiment (plans/studio-price-signal-chart).
 */

export type Source = { kind: string; path: string; sha256: string } | null
type Layer = { status: 'published' | 'not-published'; source: Source; reason: string | null }

export type Bars = { time: number[]; open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }
export type ChartMarker = { time: number; kind: 'entry' | 'exit'; side: string; action: string; episodeId: string; split: string }
export type ComponentDecl = { id: string; label: string | null; role: string | null; hypothesis: string | null }

export type RunChart = {
  schemaVersion: number
  kind: 'autoquant-run-price-chart'
  projectId: string
  runId: string
  studyId: string
  lane: string
  asset: string
  assets: string[]
  dataset: { id: string | null; hash: string | null; path: string; sha256: string; verified: boolean; timeBasis: 'date' | 'instant' }
  window: { totalBars: number; firstIndex: number; returnedBars: number; truncated: boolean; maxBars: number }
  testVisible: boolean
  splits: { name: string; start: number; end: number }[]
  bars: Bars
  signal: Layer & { factor: (number | null)[] | null; state: (number | null)[] | null; stateBasis?: 'signal_state' | 'factor-direction' | 'state' | null; executedWeight: (number | null)[] | null }
  components: Layer & { declared: ComponentDecl[]; series: { id: string; label: string | null; values: (number | null)[] }[] }
  markers: Layer & { items: ChartMarker[] }
  equity: Layer & { basis?: string; time: number[]; value: number[] }
}

export type ChartDifference = { field: string; reason: string; a: unknown; b: unknown }
export type RunChartPair =
  | { kind: 'autoquant-run-price-chart-pair'; status: 'comparable'; differences: []; a: RunChart; b: RunChart }
  | { kind: 'autoquant-run-price-chart-pair'; status: 'not-comparable'; differences: ChartDifference[]; a: { projectId: string; runId: string }; b: { projectId: string; runId: string } }

export const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** Last index with time <= t (binary search); -1 when every bar is later. */
export function indexAtOrBefore(times: readonly number[], t: number): number {
  let lo = 0, hi = times.length - 1, found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) { found = mid; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

/**
 * Replay: the payload as it stood at the cursor. Every layer keeps only rows at or before `cursorTime`, so nothing after
 * the cursor reaches the renderer. Values are cut, never recomputed (equity keeps its published compounded values).
 */
export function sliceToCursor(chart: RunChart, cursorTime: number): RunChart {
  const n = indexAtOrBefore(chart.bars.time, cursorTime) + 1
  const cut = <T,>(values: T[] | null): T[] | null => (values ? values.slice(0, n) : values)
  const bars = Object.fromEntries(Object.entries(chart.bars).map(([key, values]) => [key, values.slice(0, n)])) as Bars
  const equityCount = indexAtOrBefore(chart.equity.time, cursorTime) + 1
  return {
    ...chart,
    bars,
    signal: { ...chart.signal, factor: cut(chart.signal.factor), state: cut(chart.signal.state), executedWeight: cut(chart.signal.executedWeight) },
    components: { ...chart.components, series: chart.components.series.map((s) => ({ ...s, values: s.values.slice(0, n) })) },
    markers: { ...chart.markers, items: chart.markers.items.filter((m) => m.time <= cursorTime) },
    equity: { ...chart.equity, time: chart.equity.time.slice(0, equityCount), value: chart.equity.value.slice(0, equityCount) },
    splits: chart.splits.filter((s) => s.start <= cursorTime).map((s) => ({ ...s, end: Math.min(s.end, cursorTime) })),
  }
}

/** Visible bar range: fractional indices [start, end) over the bar array. */
export type View = { start: number; end: number }
export const MIN_VISIBLE_BARS = 12

export function clampView(view: View, count: number): View {
  const span = Math.min(Math.max(view.end - view.start, Math.min(MIN_VISIBLE_BARS, count)), Math.max(count, 1))
  let start = Math.max(0, Math.min(view.start, count - span))
  if (!Number.isFinite(start)) start = 0
  return { start, end: start + span }
}

export function zoomView(view: View, count: number, anchor: number, factor: number): View {
  const span = view.end - view.start
  const next = span * factor
  const at = view.start + anchor * span
  return clampView({ start: at - anchor * next, end: at - anchor * next + next }, count)
}

export const panView = (view: View, count: number, bars: number): View => clampView({ start: view.start + bars, end: view.end + bars }, count)

/** The latest `span` bars, used for the default view and to follow a replay cursor. */
export const tailView = (count: number, span: number): View => clampView({ start: count - span, end: count }, count)

/** One drawn pixel column: the exact OHLC envelope of the bars whose centres fall in pixel `px` of the plot. */
export type Column = { px: number; i0: number; i1: number; open: number; high: number; low: number; close: number }

/** Plot pixel (0-based, from the plot's left edge) of bar `i`'s centre; the same mapping the renderer draws with. */
export const pixelOf = (view: View, width: number, i: number) => Math.floor(((i + 0.5 - view.start) / (view.end - view.start)) * width)

/**
 * Min-max decimation: every visible bar goes to the pixel column its centre maps to; a column keeps the first open, last
 * close, max high and min low of its bars. Drawn at that pixel, the result is pixel-identical to drawing every bar's wick,
 * so no extreme is lost. With fewer bars than pixels every bar is its own column (drawn as a candle).
 */
export function minMaxColumns(bars: Bars, view: View, width: number): Column[] {
  const first = Math.max(0, Math.floor(view.start))
  const last = Math.min(bars.time.length - 1, Math.ceil(view.end) - 1)
  if (last < first || width <= 0) return []
  const out: Column[] = []
  let current: Column | null = null
  for (let i = first; i <= last; i++) {
    const h = bars.high[i], l = bars.low[i], o = bars.open[i], c = bars.close[i]
    if (!finite(h) || !finite(l) || !finite(o) || !finite(c)) continue
    const px = pixelOf(view, width, i)
    if (current && current.px === px) {
      current.i1 = i
      current.close = c
      if (h > current.high) current.high = h
      if (l < current.low) current.low = l
    } else {
      current = { px, i0: i, i1: i, open: o, high: h, low: l, close: c }
      out.push(current)
    }
  }
  return out
}

/**
 * The tallest published volume bar per pixel column, with the bar it belongs to (its colour). Drawn at that pixel this
 * is what drawing every overlapping volume bar shows; nothing is summed or resampled.
 */
export function volumeColumns(bars: Bars, view: View, width: number): { px: number; i: number; volume: number }[] {
  const first = Math.max(0, Math.floor(view.start))
  const last = Math.min(bars.volume.length - 1, Math.ceil(view.end) - 1)
  const out: { px: number; i: number; volume: number }[] = []
  for (let i = first; i <= last; i++) {
    const v = bars.volume[i]
    if (!finite(v)) continue
    const px = pixelOf(view, width, i)
    const tail = out[out.length - 1]
    if (tail && tail.px === px) { if (v > tail.volume) { tail.volume = v; tail.i = i } }
    else out.push({ px, i, volume: v })
  }
  return out
}

/** Min, max and last value of one line series per pixel column, so spikes survive decimation. */
export function lineEnvelope(values: readonly (number | null)[], view: View, width: number): { i: number; min: number; max: number; last: number }[] {
  const first = Math.max(0, Math.floor(view.start))
  const last = Math.min(values.length - 1, Math.ceil(view.end) - 1)
  const out: { i: number; min: number; max: number; last: number; px: number }[] = []
  for (let i = first; i <= last; i++) {
    const v = values[i]
    if (!finite(v)) continue
    const px = pixelOf(view, width, i)
    const tail = out[out.length - 1]
    if (tail && tail.px === px) {
      if (v < tail.min) tail.min = v
      if (v > tail.max) tail.max = v
      tail.last = v
      tail.i = i
    } else out.push({ i, min: v, max: v, last: v, px })
  }
  return out
}

/** Smallest and largest finite value of a series over the view. */
export function extent(values: readonly (number | null)[], view: View, into: [number, number] = [Infinity, -Infinity]): [number, number] {
  const first = Math.max(0, Math.floor(view.start)), last = Math.min(values.length - 1, Math.ceil(view.end) - 1)
  for (let i = first; i <= last; i++) {
    const v = values[i]
    if (!finite(v)) continue
    if (v < into[0]) into[0] = v
    if (v > into[1]) into[1] = v
  }
  return into
}

/** Contiguous runs of one published signal state (+1 long, -1 short, 0 flat) for regime shading. */
export function stateRuns(state: readonly (number | null)[] | null, view: View): { from: number; to: number; state: 1 | -1 }[] {
  if (!state) return []
  const first = Math.max(0, Math.floor(view.start)), last = Math.min(state.length - 1, Math.ceil(view.end) - 1)
  const runs: { from: number; to: number; state: 1 | -1 }[] = []
  for (let i = first; i <= last; i++) {
    const s = state[i]
    if (s !== 1 && s !== -1) continue
    const prev = runs[runs.length - 1]
    if (prev && prev.state === s && prev.to === i - 1) prev.to = i
    else runs.push({ from: i, to: i, state: s })
  }
  return runs
}

/** Equity points mapped onto bar positions (equity has its own published calendar). */
export function equityPositions(chart: RunChart): (number | null)[] {
  const out: (number | null)[] = new Array(chart.bars.time.length).fill(null)
  const index = new Map(chart.bars.time.map((t, i) => [t, i]))
  chart.equity.time.forEach((t, k) => {
    const i = index.get(t)
    if (i !== undefined) out[i] = chart.equity.value[k]
  })
  return out
}

export function formatTime(ms: number, basis: 'date' | 'instant'): string {
  const iso = new Date(ms).toISOString()
  return basis === 'date' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

/** Readable bar-index ticks for the shared x axis. */
export function timeTicks(view: View, count: number, target = 6): number[] {
  const first = Math.max(0, Math.ceil(view.start)), last = Math.min(count - 1, Math.floor(view.end - 1e-9))
  if (last < first) return []
  const step = Math.max(1, Math.ceil((last - first + 1) / target))
  const ticks: number[] = []
  for (let i = first; i <= last; i += step) ticks.push(i)
  return ticks
}
