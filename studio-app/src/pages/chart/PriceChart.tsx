import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { uiTemplate, uiText } from '../../i18n'
import { clampView, equityPositions, finite, formatTime, panView, tailView, zoomView, type RunChart, type View } from './chartModel'
import { drawAnalogOverlay, drawPrice, indexOfX, readPalette, xOf, yOf, type Layout, type Palette } from './drawPrice'
import { normalizeBrush, type Brush, type OverlayWindow } from './analogs'

const DEFAULT_SPAN = 240
const num = (v: number | null | undefined, digits = 4) => (finite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—')
const STATE: Record<string, string> = { '1': 'Long', '-1': 'Short', '0': 'Flat' }
const SPLIT: Record<string, string> = { train: 'Train', validation: 'Validation', test: 'Test' }

type Bench = { draws: number[] }
declare global {
  interface Window { __aqChartBench?: Bench }
}

export type AnalogLayer = { selection: Brush | null; windows: OverlayWindow[]; active: number | null }
/** A bar range to bring into view; a new `seq` re-applies the same range. */
export type Focus = { i0: number; i1: number; seq: number }

/** The view that shows bars i0..i1 with context around them (at least 60 bars, the range in the middle third). */
export function focusView(focus: Brush, count: number): View {
  const span = Math.max(60, (focus.i1 - focus.i0 + 1) * 3)
  const mid = (focus.i0 + focus.i1 + 1) / 2
  return clampView({ start: mid - span / 2, end: mid + span / 2 }, count)
}

/**
 * Canvas 2D candlestick chart for one Run: regime shading, component and factor lines, executed-position markers and a
 * linked equity pane. Wheel or +/− zooms, drag or PageUp/PageDown pans, arrows move the readout bar, Home resets.
 * `follow` keeps the latest bar in view (bar replay). With `onBrush`, Shift-drag (or [ then ] at the readout bar)
 * selects a bar range; `analogs` draws Core's analog matches and `focus` brings a range into view (eased only when
 * `motion` plays, instant otherwise). `volume` adds a volume pane; `span` is the bar count of the initial and reset view.
 */
export function PriceChart({ chart, height = 460, follow = false, label, onBrush, analogs, focus, motion = false, volume = false, span = DEFAULT_SPAN }: { chart: RunChart; height?: number; follow?: boolean; label: string; onBrush?: (brush: Brush) => void; analogs?: AnalogLayer | null; focus?: Focus | null; motion?: boolean; volume?: boolean; span?: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const base = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const layoutRef = useRef<Layout | null>(null)
  const [width, setWidth] = useState(0)
  const count = chart.bars.time.length
  const [view, setView] = useState<View>(() => tailView(count, span))
  const [hover, setHover] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const [palette, setPalette] = useState<Palette | null>(null)
  const equity = useMemo(() => equityPositions(chart), [chart])
  const identity = `${chart.projectId}/${chart.runId}/${chart.asset}`
  const [live, setLive] = useState<Brush | null>(null)
  const brushing = useRef<number | null>(null)
  const keyAnchor = useRef<number | null>(null)
  const easing = useRef(0)
  const stopEasing = () => { cancelAnimationFrame(easing.current); easing.current = 0 }

  useEffect(() => setView(tailView(count, span)), [identity]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (follow) setView((v) => tailView(count, Math.max(v.end - v.start, Math.min(span, count))))
    else setView((v) => clampView(v, count))
  }, [count, follow])

  // Bring a requested range into view. Eased (ease-out, 220 ms) only while Studio motion plays; any wheel, drag or key
  // input interrupts it and continues from the current view.
  useEffect(() => {
    if (!focus || count === 0) return
    const target = focusView({ i0: Math.max(0, focus.i0), i1: Math.min(count - 1, focus.i1) }, count)
    stopEasing()
    if (!motion) { setView(target); return }
    let from: View | null = null
    const started = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, (now - started) / 220)
      const e = 1 - (1 - k) ** 3
      setView((v) => {
        const a = (from ??= v)
        return { start: a.start + (target.start - a.start) * e, end: a.end + (target.end - a.end) * e }
      })
      easing.current = k < 1 ? requestAnimationFrame(step) : 0
    }
    easing.current = requestAnimationFrame(step)
    return stopEasing
  }, [focus?.seq]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const read = () => setWidth(Math.floor(el.getBoundingClientRect().width))
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Theme and sign-convention changes re-resolve the canvas colours.
  useEffect(() => {
    const read = () => wrap.current && setPalette(readPalette(wrap.current))
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-sign-convention'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = base.current
    if (!canvas || !palette || width <= 0) return
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const started = performance.now()
      layoutRef.current = drawPrice(ctx, chart, view, width, height, palette, equity, (name) => uiText(SPLIT[name] ?? name), { volume })
      if (analogs) drawAnalogOverlay(ctx, layoutRef.current, view, palette, analogs)
      window.__aqChartBench?.draws.push(performance.now() - started)
    })
    return () => cancelAnimationFrame(frame)
  }, [chart, view, width, height, palette, equity, analogs, volume])

  useEffect(() => {
    const canvas = overlay.current
    const layout = layoutRef.current
    if (!canvas || !palette || width <= 0) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx || !layout) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    if (live) {
      const x0 = xOf(layout, view, live.i0 - 0.5), x1 = xOf(layout, view, live.i1 + 0.5)
      ctx.fillStyle = palette.muted
      ctx.globalAlpha = 0.18
      ctx.fillRect(x0, layout.panes[0].top, Math.max(1, x1 - x0), layout.panes[0].height)
      ctx.globalAlpha = 1
    }
    if (hover === null) return
    const x = Math.round(xOf(layout, view, hover)) + 0.5
    ctx.strokeStyle = palette.muted
    ctx.setLineDash([2, 2])
    ctx.beginPath(); ctx.moveTo(x, layout.panes[0].top); ctx.lineTo(x, layout.axis); ctx.stroke()
    const close = chart.bars.close[hover]
    if (finite(close)) {
      const y = Math.round(yOf(layout.panes[0], close)) + 0.5
      ctx.beginPath(); ctx.moveTo(layout.left, y); ctx.lineTo(layout.right, y); ctx.stroke()
    }
  }, [hover, view, width, height, palette, chart, live])

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const el = overlay.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      const layout = layoutRef.current
      if (!layout) return
      event.preventDefault()
      stopEasing()
      const anchor = Math.min(1, Math.max(0, (event.offsetX - layout.left) / (layout.right - layout.left)))
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) setView((v) => panView(v, count, (event.deltaX / (layout.right - layout.left)) * (v.end - v.start)))
      else setView((v) => zoomView(v, count, anchor, event.deltaY > 0 ? 1.15 : 1 / 1.15))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [count])

  const drag = useRef<{ x: number; view: View } | null>(null)
  const barAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const layout = layoutRef.current
    if (!layout) return null
    return Math.round(indexOfX(layout, view, event.clientX - event.currentTarget.getBoundingClientRect().left))
  }
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    stopEasing()
    event.currentTarget.setPointerCapture(event.pointerId)
    const at = onBrush && event.shiftKey ? barAt(event) : null
    if (at !== null) {
      brushing.current = at
      setLive(normalizeBrush(at, at, count))
      return
    }
    drag.current = { x: event.clientX, view }
  }
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const layout = layoutRef.current
    if (!layout) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (brushing.current !== null) {
      const at = Math.round(indexOfX(layout, view, event.clientX - rect.left))
      setLive(normalizeBrush(brushing.current, at, count))
    } else if (drag.current) {
      const start = drag.current
      const bars = ((start.x - event.clientX) / (layout.right - layout.left)) * (start.view.end - start.view.start)
      setView(panView(start.view, count, bars))
    }
    const i = Math.round(indexOfX(layout, view, event.clientX - rect.left))
    setKeyboard(false)
    setHover(i >= 0 && i < count ? i : null)
  }
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    drag.current = null
    if (brushing.current !== null) {
      const at = barAt(event)
      const range = at === null ? null : normalizeBrush(brushing.current, at, count)
      brushing.current = null
      setLive(null)
      if (range && range.i1 > range.i0 && event.type === 'pointerup') onBrush?.(range)
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLCanvasElement>) => {
    const span = view.end - view.start
    const current = hover ?? Math.min(count - 1, Math.floor(view.end) - 1)
    const move = (i: number) => { const next = Math.max(0, Math.min(count - 1, i)); setKeyboard(true); setHover(next); if (next < view.start || next >= view.end) setView((v) => panView(v, count, next < v.start ? next - v.start : next - v.end + 1)) }
    const actions: Record<string, () => void> = {
      ArrowLeft: () => move(current - (event.shiftKey ? 10 : 1)),
      ArrowRight: () => move(current + (event.shiftKey ? 10 : 1)),
      PageUp: () => setView((v) => panView(v, count, -span / 2)),
      PageDown: () => setView((v) => panView(v, count, span / 2)),
      '+': () => setView((v) => zoomView(v, count, 0.5, 1 / 1.25)),
      '=': () => setView((v) => zoomView(v, count, 0.5, 1 / 1.25)),
      '-': () => setView((v) => zoomView(v, count, 0.5, 1.25)),
      Home: () => { setView(tailView(count, span)); setHover(null) },
      '[': () => { if (onBrush) { keyAnchor.current = current; setKeyboard(true); setHover(current); setLive(normalizeBrush(current, current, count)) } },
      ']': () => {
        const range = onBrush && keyAnchor.current !== null ? normalizeBrush(keyAnchor.current, current, count) : null
        keyAnchor.current = null
        setLive(null)
        if (range && range.i1 > range.i0) onBrush?.(range)
      },
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    stopEasing()
    action()
  }, [count, hover, view, onBrush, span])

  const i = hover
  const state = i !== null ? chart.signal.state?.[i] : null
  const markers = i !== null ? chart.markers.items.filter((m) => m.time === chart.bars.time[i]) : []
  return (
    <div className="pc" ref={wrap} style={{ height }} data-bars={count} data-last-time={count ? chart.bars.time[count - 1] : ''} data-analog-overlay={analogs ? analogs.windows.map((w) => w.id).join(' ') : undefined}>
      <canvas ref={base} className="pc-base" style={{ width, height }} aria-hidden="true" />
      <canvas
        ref={overlay}
        className="pc-overlay"
        style={{ width, height }}
        tabIndex={0}
        role="img"
        aria-label={uiTemplate('{0}: {1} bars from {2} to {3}. Arrow keys read one bar; + and − zoom; Page Up and Page Down pan; Home resets.', [label, count, count ? formatTime(chart.bars.time[0], chart.dataset.timeBasis) : '—', count ? formatTime(chart.bars.time[count - 1], chart.dataset.timeBasis) : '—']) + (onBrush ? ' ' + uiText('Shift-drag, or [ then ] at the readout bar, selects a range to find similar earlier windows.') : '')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { if (!drag.current) setHover(null) }}
        onDoubleClick={() => setView(tailView(count, span))}
        onKeyDown={onKeyDown}
      />
      {i !== null && i < count && (
        <dl className="pc-readout" aria-live={keyboard ? 'polite' : 'off'}>
          <dt className="sr-only">{uiText('Bar')}</dt><dd className="pc-time" translate="no">{formatTime(chart.bars.time[i], chart.dataset.timeBasis)}</dd>
          <dt>O</dt><dd>{num(chart.bars.open[i])}</dd>
          <dt>H</dt><dd>{num(chart.bars.high[i])}</dd>
          <dt>L</dt><dd>{num(chart.bars.low[i])}</dd>
          <dt>C</dt><dd>{num(chart.bars.close[i])}</dd>
          <dt>{uiText('Vol')}</dt><dd>{num(chart.bars.volume[i], 0)}</dd>
          {chart.signal.state && <><dt>{uiText('Signal')}</dt><dd>{state === null || state === undefined ? '—' : uiText(STATE[String(state)])}</dd></>}
          {chart.signal.factor && <><dt>{uiText('Factor')}</dt><dd>{num(chart.signal.factor[i])}</dd></>}
          {chart.signal.executedWeight && <><dt>{uiText('Weight')}</dt><dd>{num(chart.signal.executedWeight[i])}</dd></>}
          {chart.components.series.map((s) => <span key={s.id} className="pc-pair"><dt translate="no">{s.label ?? s.id}</dt><dd>{num(s.values[i])}</dd></span>)}
          {chart.equity.status === 'published' && <><dt>{uiText('Equity')}</dt><dd>{num(equity[i])}</dd></>}
          {markers.map((m) => <span key={m.episodeId + m.kind} className="pc-pair"><dt>{uiText(m.kind === 'entry' ? 'Entry' : 'Exit')}</dt><dd translate="no">{m.action}</dd></span>)}
        </dl>
      )}
    </div>
  )
}
