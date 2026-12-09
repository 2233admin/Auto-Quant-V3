import { equityPositions, extent, finite, formatTime, indexAtOrBefore, lineEnvelope, minMaxColumns, stateRuns, timeTicks, volumeColumns, type RunChart, type View } from './chartModel'

/** Colours resolved from Studio tokens (canvas cannot read CSS variables itself). */
export type Palette = { text: string; muted: string; faint: string; grid: string; line: string; positive: string; negative: string; bg: string; font: string; accent: string }

export function readPalette(element: Element): Palette {
  const style = getComputedStyle(element)
  const v = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    text: v('--text', '#ececec'), muted: v('--muted', '#9b9b9b'), faint: v('--faint', '#808080'), grid: v('--grid', '#2a2a2a'), line: v('--line-strong', '#383838'),
    positive: v('--sign-positive', '#e06a82'), negative: v('--sign-negative', '#5bd0a0'), bg: v('--bg', '#080808'),
    font: v('--font-mono', 'ui-monospace, monospace'), accent: v('--signal', '#6ea8fe'),
  }
}

export type Pane = { kind: 'price' | 'volume' | 'signal' | 'equity'; top: number; height: number; lo: number; hi: number }
export type Layout = { left: number; right: number; width: number; height: number; panes: Pane[]; axis: number }
/** `volume` adds a volume pane under the price pane when any bar publishes volume. */
export type DrawOptions = { volume?: boolean }

export const MARGIN = { left: 8, right: 64, top: 36, bottom: 24, gap: 16 }

/** Fractional bar index → x pixel (bar centres). */
export const xOf = (layout: Layout, view: View, i: number) => layout.left + ((i + 0.5 - view.start) / (view.end - view.start)) * (layout.right - layout.left)
export const indexOfX = (layout: Layout, view: View, x: number) => view.start + ((x - layout.left) / (layout.right - layout.left)) * (view.end - view.start) - 0.5
export const yOf = (pane: Pane, v: number) => pane.top + ((pane.hi - v) / (pane.hi - pane.lo || 1)) * pane.height

function padded([lo, hi]: [number, number], pad = 0.06): [number, number] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1]
  if (hi === lo) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1 }
  const p = (hi - lo) * pad
  return [lo - p, hi + p]
}

/** Panes and their visible value ranges. Only published layers get a pane. */
export function layoutChart(chart: RunChart, view: View, width: number, height: number, equity: (number | null)[], options: DrawOptions = {}): Layout {
  const hasVolume = !!options.volume && chart.bars.volume.some(finite)
  const hasSignal = !!chart.signal.factor || chart.components.series.length > 0
  const hasEquity = chart.equity.status === 'published' && chart.equity.value.length > 0
  const weights = [3, ...(hasVolume ? [0.8] : []), ...(hasSignal ? [1] : []), ...(hasEquity ? [1.1] : [])]
  const kinds: Pane['kind'][] = ['price', ...(hasVolume ? (['volume'] as const) : []), ...(hasSignal ? (['signal'] as const) : []), ...(hasEquity ? (['equity'] as const) : [])]
  const usable = height - MARGIN.top - MARGIN.bottom - MARGIN.gap * (kinds.length - 1)
  const total = weights.reduce((a, b) => a + b, 0)
  let top = MARGIN.top
  const panes: Pane[] = kinds.map((kind, k) => {
    const h = Math.max(24, (usable * weights[k]) / total)
    let lo = 0, hi = 1
    if (kind === 'price') {
      ;[lo, hi] = padded(extent(chart.bars.high, view, extent(chart.bars.low, view)))
    } else if (kind === 'volume') {
      const top = extent(chart.bars.volume, view)[1]
      ;[lo, hi] = [0, Number.isFinite(top) && top > 0 ? top * 1.08 : 1]
    } else if (kind === 'signal') {
      ;[lo, hi] = chart.signal.factor ? padded(extent(chart.signal.factor, view), 0.1) : [0, 1]
    } else {
      ;[lo, hi] = padded(extent(equity, view, [1, 1]), 0.08)
    }
    const pane = { kind, top, height: h, lo, hi }
    top += h + MARGIN.gap
    return pane
  })
  return { left: MARGIN.left, right: width - MARGIN.right, width, height, panes, axis: height - MARGIN.bottom }
}

function niceStep(span: number, target: number) {
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag
}

function axisLabels(ctx: CanvasRenderingContext2D, layout: Layout, pane: Pane, p: Palette, digits?: number) {
  const step = niceStep(pane.hi - pane.lo, pane.kind === 'price' ? 5 : 2)
  const places = digits ?? Math.max(0, Math.min(6, -Math.floor(Math.log10(step))))
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (let v = Math.ceil(pane.lo / step) * step; v <= pane.hi; v += step) {
    const y = yOf(pane, v)
    ctx.strokeStyle = p.grid
    ctx.beginPath(); ctx.moveTo(layout.left, Math.round(y) + 0.5); ctx.lineTo(layout.right, Math.round(y) + 0.5); ctx.stroke()
    ctx.fillStyle = p.muted
    ctx.fillText(v.toFixed(places), layout.right + 6, y)
  }
}

const alpha = (color: string, a: number) => {
  const m = /^#([0-9a-f]{6})$/i.exec(color)
  if (!m) return color
  const n = parseInt(m[1], 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}

function drawLine(ctx: CanvasRenderingContext2D, layout: Layout, view: View, pane: Pane, values: readonly (number | null)[], scale?: [number, number]) {
  const env = lineEnvelope(values, view, layout.right - layout.left)
  const map = (v: number) => (scale ? pane.top + ((scale[1] - v) / (scale[1] - scale[0] || 1)) * pane.height : yOf(pane, v))
  ctx.beginPath()
  env.forEach((pt, k) => {
    const x = xOf(layout, view, pt.i)
    if (k === 0) ctx.moveTo(x, map(pt.last))
    if (pt.max !== pt.min) { ctx.lineTo(x, map(pt.max)); ctx.lineTo(x, map(pt.min)) }
    ctx.lineTo(x, map(pt.last))
  })
  ctx.stroke()
}

/** Draws every published layer for the view. Pure function of its inputs; returns the layout used. */
export function drawPrice(ctx: CanvasRenderingContext2D, chart: RunChart, view: View, width: number, height: number, p: Palette, equity = equityPositions(chart), splitLabel: (name: string) => string = (name) => name.toUpperCase(), options: DrawOptions = {}): Layout {
  const layout = layoutChart(chart, view, width, height, equity, options)
  const plot = layout.right - layout.left
  ctx.clearRect(0, 0, width, height)
  ctx.font = `10px ${p.font}`
  ctx.lineWidth = 1
  const price = layout.panes[0]
  const bottom = layout.panes[layout.panes.length - 1]
  ctx.save()
  ctx.beginPath(); ctx.rect(layout.left, 0, plot, height); ctx.clip()

  // Regime shading: the published signal state, long and short.
  for (const run of stateRuns(chart.signal.state, view)) {
    const x0 = xOf(layout, view, run.from - 0.5), x1 = xOf(layout, view, run.to + 0.5)
    ctx.fillStyle = alpha(run.state === 1 ? p.positive : p.negative, 0.1)
    ctx.fillRect(x0, price.top, Math.max(1, x1 - x0), price.height)
  }

  // Split boundaries.
  ctx.setLineDash([3, 3])
  ctx.strokeStyle = p.line
  ctx.fillStyle = p.faint
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  for (const split of chart.splits) {
    const i = indexAtOrBefore(chart.bars.time, split.start - 1) + 1
    if (i >= chart.bars.time.length || i < view.start - 1 || i > view.end) continue
    const x = Math.round(xOf(layout, view, i - 0.5)) + 0.5
    ctx.beginPath(); ctx.moveTo(x, price.top - 12); ctx.lineTo(x, bottom.top + bottom.height); ctx.stroke()
    ctx.fillText(splitLabel(split.name), x + 4, price.top - 12)
  }
  ctx.setLineDash([])

  // Candles: exact min-max envelope per pixel column; full bodies when there is room.
  const columns = minMaxColumns(chart.bars, view, plot)
  const barPx = plot / (view.end - view.start)
  const body = Math.max(1, Math.min(barPx * 0.7, 14))
  for (const c of columns) {
    const up = c.close >= c.open
    const x = layout.left + c.px
    const color = up ? p.positive : p.negative
    ctx.fillStyle = color
    const yh = yOf(price, c.high), yl = yOf(price, c.low)
    ctx.fillRect(x, yh, 1, Math.max(1, yl - yh))
    if (c.i0 === c.i1 && barPx >= 3) {
      const yo = yOf(price, c.open), yc = yOf(price, c.close)
      ctx.fillRect(Math.round(x - body / 2 + 0.5), Math.min(yo, yc), Math.max(1, Math.round(body)), Math.max(1, Math.abs(yc - yo)))
    }
  }

  // Volume: the tallest published bar per pixel column, coloured by its own candle.
  const volume = layout.panes.find((pane) => pane.kind === 'volume')
  if (volume) {
    const base = volume.top + volume.height
    for (const c of volumeColumns(chart.bars, view, plot)) {
      const o = chart.bars.open[c.i], cl = chart.bars.close[c.i]
      ctx.fillStyle = alpha(finite(o) && finite(cl) && cl < o ? p.negative : p.positive, 0.55)
      const y = yOf(volume, c.volume)
      const w = barPx >= 3 ? Math.max(1, Math.round(body)) : 1
      ctx.fillRect(barPx >= 3 ? Math.round(layout.left + c.px - body / 2 + 0.5) : layout.left + c.px, y, w, Math.max(1, base - y))
    }
  }

  // Executed-position markers.
  for (const m of chart.markers.items) {
    const i = indexAtOrBefore(chart.bars.time, m.time)
    if (i < 0 || chart.bars.time[i] !== m.time || i < view.start - 1 || i > view.end) continue
    const x = xOf(layout, view, i)
    const long = m.side === 'long'
    const hi = chart.bars.high[i], lo = chart.bars.low[i]
    if (!finite(hi) || !finite(lo)) continue
    if (m.kind === 'entry') {
      ctx.fillStyle = long ? p.positive : p.negative
      const y = long ? yOf(price, lo) + 6 : yOf(price, hi) - 6
      const dir = long ? 1 : -1
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 4, y + 7 * dir); ctx.lineTo(x + 4, y + 7 * dir); ctx.closePath(); ctx.fill()
    } else {
      ctx.strokeStyle = p.text
      const y = long ? yOf(price, hi) - 8 : yOf(price, lo) + 8
      ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke()
    }
  }

  // Factor score and component series.
  const signal = layout.panes.find((pane) => pane.kind === 'signal')
  if (signal) {
    if (chart.signal.factor) {
      if (signal.lo < 0 && signal.hi > 0) {
        ctx.strokeStyle = p.line
        ctx.beginPath(); ctx.moveTo(layout.left, yOf(signal, 0)); ctx.lineTo(layout.right, yOf(signal, 0)); ctx.stroke()
      }
      ctx.strokeStyle = p.text
      drawLine(ctx, layout, view, signal, chart.signal.factor)
    }
    const dashes = [[], [4, 3], [1, 3], [6, 2, 1, 2]]
    chart.components.series.forEach((series, k) => {
      ctx.strokeStyle = k % 2 ? p.faint : p.muted
      ctx.setLineDash(dashes[k % dashes.length])
      drawLine(ctx, layout, view, signal, series.values, padded(extent(series.values, view), 0.1))
    })
    ctx.setLineDash([])
  }

  // Executed equity.
  const eq = layout.panes.find((pane) => pane.kind === 'equity')
  if (eq) {
    ctx.strokeStyle = p.line
    ctx.setLineDash([2, 3])
    ctx.beginPath(); ctx.moveTo(layout.left, yOf(eq, 1)); ctx.lineTo(layout.right, yOf(eq, 1)); ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = p.text
    ctx.lineWidth = 1.5
    drawLine(ctx, layout, view, eq, equity)
    ctx.lineWidth = 1
  }
  ctx.restore()

  // Axes outside the clip.
  for (const pane of layout.panes) {
    axisLabels(ctx, layout, pane, p, pane.kind === 'equity' ? 2 : pane.kind === 'volume' ? 0 : undefined)
    ctx.strokeStyle = p.line
    ctx.strokeRect(layout.left + 0.5, Math.round(pane.top) + 0.5, plot - 1, Math.round(pane.height))
  }
  ctx.fillStyle = p.muted
  ctx.textBaseline = 'top'
  ctx.textAlign = 'center'
  for (const i of timeTicks(view, chart.bars.time.length, Math.max(2, Math.floor(plot / 120)))) {
    const x = xOf(layout, view, i)
    if (x < layout.left + 30 || x > layout.right - 30) continue
    ctx.fillText(formatTime(chart.bars.time[i], chart.dataset.timeBasis), x, layout.axis + 6)
  }
  return layout
}

/**
 * Analog overlay on the price pane: the brushed selection (accent band), every Core match window (outlined, ranked by
 * Core) and, for matches Core summarized, the forward bars that followed (dashed). Draws positions only; no evidence.
 */
export function drawAnalogOverlay(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  view: View,
  p: Palette,
  overlay: { selection: { i0: number; i1: number } | null; windows: { id: number; i0: number; i1: number; forwardTo: number | null; onChart: boolean }[]; active: number | null },
) {
  const price = layout.panes[0]
  const left = (i: number) => xOf(layout, view, i - 0.5)
  const right = (i: number) => xOf(layout, view, i + 0.5)
  ctx.save()
  ctx.beginPath(); ctx.rect(layout.left, 0, layout.right - layout.left, layout.height); ctx.clip()
  ctx.font = `10px ${p.font}`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  if (overlay.selection) {
    const x0 = left(overlay.selection.i0), x1 = right(overlay.selection.i1)
    ctx.fillStyle = alpha(p.accent, 0.16)
    ctx.fillRect(x0, price.top, Math.max(1, x1 - x0), price.height)
    ctx.strokeStyle = p.accent
    ctx.strokeRect(Math.round(x0) + 0.5, Math.round(price.top) + 0.5, Math.max(1, Math.round(x1 - x0)), Math.round(price.height))
  }
  for (const w of overlay.windows) {
    if (!w.onChart || w.i1 < view.start - 1 || w.i0 > view.end) continue
    const on = overlay.active === w.id
    const x0 = left(w.i0), x1 = right(w.i1)
    ctx.fillStyle = alpha(p.text, on ? 0.14 : 0.06)
    ctx.fillRect(x0, price.top, Math.max(1, x1 - x0), price.height)
    ctx.strokeStyle = on ? p.text : p.muted
    ctx.lineWidth = on ? 1.5 : 1
    ctx.strokeRect(Math.round(x0) + 0.5, Math.round(price.top) + 0.5, Math.max(1, Math.round(x1 - x0)), Math.round(price.height))
    if (w.forwardTo !== null && w.forwardTo > w.i1) {
      const f1 = right(w.forwardTo)
      ctx.setLineDash([3, 3])
      ctx.strokeRect(Math.round(x1) + 0.5, Math.round(price.top) + 0.5, Math.max(1, Math.round(f1 - x1)), Math.round(price.height))
      ctx.setLineDash([])
    }
    ctx.lineWidth = 1
    ctx.fillStyle = on ? p.text : p.muted
    ctx.fillText(`#${w.id}`, x0 + 3, price.top + 3)
  }
  ctx.restore()
}
