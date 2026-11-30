import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { uiTemplate, uiText } from '../../i18n'
import { clampView, equityPositions, finite, formatTime, panView, tailView, zoomView, type RunChart, type View } from './chartModel'
import { drawPrice, indexOfX, readPalette, xOf, yOf, type Layout, type Palette } from './drawPrice'

const DEFAULT_SPAN = 240
const num = (v: number | null | undefined, digits = 4) => (finite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—')
const STATE: Record<string, string> = { '1': 'Long', '-1': 'Short', '0': 'Flat' }
const SPLIT: Record<string, string> = { train: 'Train', validation: 'Validation', test: 'Test' }

type Bench = { draws: number[] }
declare global {
  interface Window { __aqChartBench?: Bench }
}

/**
 * Canvas 2D candlestick chart for one Run: regime shading, component and factor lines, executed-position markers and a
 * linked equity pane. Wheel or +/− zooms, drag or PageUp/PageDown pans, arrows move the readout bar, Home resets.
 * `follow` keeps the latest bar in view (bar replay).
 */
export function PriceChart({ chart, height = 460, follow = false, label }: { chart: RunChart; height?: number; follow?: boolean; label: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const base = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const layoutRef = useRef<Layout | null>(null)
  const [width, setWidth] = useState(0)
  const count = chart.bars.time.length
  const [view, setView] = useState<View>(() => tailView(count, DEFAULT_SPAN))
  const [hover, setHover] = useState<number | null>(null)
  const [keyboard, setKeyboard] = useState(false)
  const [palette, setPalette] = useState<Palette | null>(null)
  const equity = useMemo(() => equityPositions(chart), [chart])
  const identity = `${chart.projectId}/${chart.runId}/${chart.asset}`

  useEffect(() => setView(tailView(count, DEFAULT_SPAN)), [identity]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (follow) setView((v) => tailView(count, Math.max(v.end - v.start, Math.min(DEFAULT_SPAN, count))))
    else setView((v) => clampView(v, count))
  }, [count, follow])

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
      layoutRef.current = drawPrice(ctx, chart, view, width, height, palette, equity, (name) => uiText(SPLIT[name] ?? name))
      window.__aqChartBench?.draws.push(performance.now() - started)
    })
    return () => cancelAnimationFrame(frame)
  }, [chart, view, width, height, palette, equity])

  useEffect(() => {
    const canvas = overlay.current
    const layout = layoutRef.current
    if (!canvas || !palette || width <= 0) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx || !layout || hover === null) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const x = Math.round(xOf(layout, view, hover)) + 0.5
    ctx.strokeStyle = palette.muted
    ctx.setLineDash([2, 2])
    ctx.beginPath(); ctx.moveTo(x, layout.panes[0].top); ctx.lineTo(x, layout.axis); ctx.stroke()
    const close = chart.bars.close[hover]
    if (finite(close)) {
      const y = Math.round(yOf(layout.panes[0], close)) + 0.5
      ctx.beginPath(); ctx.moveTo(layout.left, y); ctx.lineTo(layout.right, y); ctx.stroke()
    }
  }, [hover, view, width, height, palette, chart])

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const el = overlay.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      const layout = layoutRef.current
      if (!layout) return
      event.preventDefault()
      const anchor = Math.min(1, Math.max(0, (event.offsetX - layout.left) / (layout.right - layout.left)))
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) setView((v) => panView(v, count, (event.deltaX / (layout.right - layout.left)) * (v.end - v.start)))
      else setView((v) => zoomView(v, count, anchor, event.deltaY > 0 ? 1.15 : 1 / 1.15))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [count])

  const drag = useRef<{ x: number; view: View } | null>(null)
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, view }
  }
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const layout = layoutRef.current
    if (!layout) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (drag.current) {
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
      Home: () => { setView(tailView(count, DEFAULT_SPAN)); setHover(null) },
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }, [count, hover, view])

  const i = hover
  const state = i !== null ? chart.signal.state?.[i] : null
  const markers = i !== null ? chart.markers.items.filter((m) => m.time === chart.bars.time[i]) : []
  return (
    <div className="pc" ref={wrap} style={{ height }} data-bars={count} data-last-time={count ? chart.bars.time[count - 1] : ''}>
      <canvas ref={base} className="pc-base" style={{ width, height }} aria-hidden="true" />
      <canvas
        ref={overlay}
        className="pc-overlay"
        style={{ width, height }}
        tabIndex={0}
        role="img"
        aria-label={uiTemplate('{0}: {1} bars from {2} to {3}. Arrow keys read one bar; + and − zoom; Page Up and Page Down pan; Home resets.', [label, count, count ? formatTime(chart.bars.time[0], chart.dataset.timeBasis) : '—', count ? formatTime(chart.bars.time[count - 1], chart.dataset.timeBasis) : '—'])}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { if (!drag.current) setHover(null) }}
        onDoubleClick={() => setView(tailView(count, DEFAULT_SPAN))}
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
