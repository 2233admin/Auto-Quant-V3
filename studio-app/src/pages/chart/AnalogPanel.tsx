import { Button, DateField, DateTimeField, Select } from '../../components/ui'
import { useEffect, useRef } from 'react'
import { uiTemplate, uiText } from '../../i18n'
import { Info } from '../../components/Info'
import { ANALOG_DISTANCES, type AnalogParams, type AnalogSearch, type Brush } from './analogs'
import { finite, formatTime, indexAtOrBefore, type RunChart } from './chartModel'

const K_CHOICES = [5, 10, 20, 50]
const FORWARD_CHOICES = [5, 12, 24, 48, 96]
const DISTANCE_LABEL: Record<string, string> = { 'znorm-euclidean': 'Z-normalized Euclidean', lorentzian: 'Lorentzian' }
const pct = (v: number | null | undefined, digits = 2) => (finite(v) ? `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(v * 100).toFixed(digits)}%` : '—')

export type AnalogLoad = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; payload: AnalogSearch } | { state: 'error'; message: string }

/** Median forward path with its interquartile band, each path rebased to 1.0 at its match end (Core's normalization). */
export function ForwardBand({ forward, width = 280, height = 150 }: { forward: AnalogSearch['forward']; width?: number; height?: number }) {
  const { median, q25, q75, steps } = forward
  if (!median || !q25 || !q75 || steps.length < 2) return <p className="small muted">{uiText('No forward path is summarized: every match reaches the selection.')}</p>
  const m = { l: 44, r: 8, t: 8, b: 20 }
  const values = [...q25, ...q75, ...median, 1]
  const lo = Math.min(...values), hi = Math.max(...values)
  const x = (i: number) => m.l + (i / (steps.length - 1)) * (width - m.l - m.r)
  const y = (v: number) => m.t + ((hi - v) / (hi - lo || 1)) * (height - m.t - m.b)
  const band = `${q75.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')} ${[...q25].reverse().map((v, k) => `L${x(q25.length - 1 - k).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')} Z`
  const line = median.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  return (
    <svg className="an-band" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={uiText('Median path after the earlier matches, with the interquartile band')}>
      <path d={band} fill="var(--muted)" opacity=".22" />
      <line x1={m.l} x2={width - m.r} y1={y(1)} y2={y(1)} stroke="var(--line-strong)" strokeDasharray="3 3" />
      <path d={line} fill="none" stroke="var(--text)" strokeWidth="1.6" />
      <text x={m.l - 4} y={y(hi)} textAnchor="end" dominantBaseline="hanging" className="rp-axis">{pct(hi - 1, 1)}</text>
      <text x={m.l - 4} y={y(lo)} textAnchor="end" className="rp-axis">{pct(lo - 1, 1)}</text>
      <text x={m.l} y={height - 4} className="rp-axis">0</text>
      <text x={width - m.r} y={height - 4} textAnchor="end" className="rp-axis">{uiTemplate('+{0} bars', [steps[steps.length - 1]])}</text>
    </svg>
  )
}

/**
 * Side panel for similar earlier windows. Choosing a range (Shift-drag on the chart, [ then ] on the focused chart, or
 * the start and end fields here) asks Core; the panel lists Core's matches with their distance and draws Core's forward
 * band. Copy frames every path as history, not a forecast.
 */
export function AnalogPanel({ chart, brush, params, load, active, cursor, onBrush, onParams, onSubmit, onClear, onJump }: {
  chart: RunChart
  brush: Brush | null
  params: AnalogParams
  load: AnalogLoad
  active: number | null
  cursor: number | null
  onBrush: (brush: Brush) => void
  onParams: (params: AnalogParams) => void
  onSubmit: () => void
  onClear: () => void
  onJump: (rank: number) => void
}) {
  const times = chart.bars.time
  const basis = chart.dataset.timeBasis
  const last = Math.min(times.length - 1, cursor ?? times.length - 1)
  const BoundField = basis === 'date' ? DateField : DateTimeField
  const value = (i: number | undefined) => (i === undefined || !times.length ? '' : basis === 'date' ? formatTime(times[i], 'date') : new Date(times[i]).toISOString().slice(0, 16))
  const parse = (text: string) => { const t = Date.parse(text + (basis === 'date' ? 'T00:00:00Z' : ':00Z')); return Number.isFinite(t) ? Math.max(0, Math.min(last, indexAtOrBefore(times, t))) : null }
  const setBound = (which: 'i0' | 'i1', text: string) => {
    const i = parse(text)
    if (i === null) return
    const next = { i0: brush?.i0 ?? i, i1: brush?.i1 ?? i, [which]: i }
    onBrush({ i0: Math.min(next.i0, next.i1), i1: Math.max(next.i0, next.i1) })
  }
  const search = load.state === 'ready' ? load.payload : null
  // The panel scrolls on its own; bring a fresh result into view instead of leaving it below the form.
  const resultRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = resultRef.current
    const panel = el?.closest('.an-panel')
    if (search && el && panel instanceof HTMLElement && el.offsetParent === panel) panel.scrollTop = Math.max(0, el.offsetTop - 8)
  }, [search])
  return (
    <aside className="an-panel" aria-label={uiText('Similar earlier windows')}>
      <h2>{uiText('Similar earlier windows')}<Info label={uiText('About similar windows')}>
        <p>{uiText('Earlier stretches of this asset whose closing-price shape resembled the selected range, and what happened after them. This is history, not a forecast: Core gives it no forecast, selection or trading authority.')}</p>
        <p>{uiText('Shift-drag across the price chart, focus the chart and press [ then ] at two bars, or enter a start and end above.')}</p>
        <p>{uiText('Lower distance means a closer shape. Click a match to show it on the chart.')}</p>
      </Info></h2>
      <form className="an-form" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
        <label className="an-wide">{uiText('Start (UTC)')}<BoundField aria-label={uiText('Start (UTC)')} value={value(brush?.i0)} max={value(last)} onChange={event => setBound('i0', event.target.value)} /></label>
        <label className="an-wide">{uiText('End (UTC)')}<BoundField aria-label={uiText('End (UTC)')} value={value(brush?.i1)} max={value(last)} onChange={event => setBound('i1', event.target.value)} /></label>
        <label>{uiText('Matches')}<Select value={String(params.k)} onChange={next => onParams({ ...params, k: Number(next) })}
          options={K_CHOICES.map(k => ({ value: String(k), label: String(k) }))} /></label>
        <label>{uiText('Bars after')}<Select value={String(params.forwardBars)} onChange={next => onParams({ ...params, forwardBars: Number(next) })}
          options={FORWARD_CHOICES.map(h => ({ value: String(h), label: String(h) }))} /></label>
        <label className="an-wide">{uiText('Distance')}<Select value={params.distance} onChange={next => onParams({ ...params, distance: next as AnalogParams['distance'] })}
          options={ANALOG_DISTANCES.map(d => ({ value: d, label: uiText(DISTANCE_LABEL[d]) }))} /></label>
        <div className="an-actions an-wide">
          <Button type="submit" disabled={!brush || brush.i1 <= brush.i0 || load.state === 'loading'}>{uiText('Find similar windows')}</Button>
          {brush && <Button type="button" onClick={onClear}>{uiText('Clear')}</Button>}
        </div>
      </form>
      {brush && <p className="small muted" translate="no">{uiTemplate('{0} to {1} · {2} bars', [formatTime(times[brush.i0], basis), formatTime(times[brush.i1], basis), brush.i1 - brush.i0 + 1])}</p>}
      {load.state === 'loading' && <p className="small muted" aria-live="polite">{uiText('Searching earlier bars…')}</p>}
      {load.state === 'error' && <p className="small an-error" role="alert">{load.message}</p>}
      {search && (
        <div className="an-result" aria-live="polite" ref={resultRef}>
          <p className="small muted">{uiTemplate('{0} earlier windows of {1} bars compared ({2} unusable); {3}.', [search.candidates.windows, search.parameters.windowBars, search.candidates.unusable, uiText(DISTANCE_LABEL[search.parameters.distance] ?? search.parameters.distance)])}</p>
          <h3>{uiTemplate('What followed, over {0} bars', [search.parameters.forwardBars])}</h3>
          <ForwardBand forward={search.forward} />
          <dl className="an-kv">
            <dt>{uiText('Paths ending higher')}</dt><dd className="num">{search.forward.hitRate === null ? '—' : pct(search.forward.hitRate, 0).replace(/^\+/, '')}</dd>
            <dt>{uiText('Median end')}</dt><dd className="num">{pct(search.forward.medianFinalReturn)}</dd>
            <dt>{uiText('Summarized matches')}</dt><dd className="num">{uiTemplate('{0} of {1}', [search.forward.includedMatches, search.matches.length])}</dd>
          </dl>
          {search.forward.excludedReachesSelection > 0 && <p className="small muted">{uiTemplate('{0} matches end too close to the selection for a full forward path; they are listed but not summarized.', [search.forward.excludedReachesSelection])}</p>}
          <ol className="an-matches">
            {search.matches.map((m) => (
              <li key={m.rank} data-match={m.rank}>
                <button type="button" className={`an-match${active === m.rank ? ' is-active' : ''}`} aria-pressed={active === m.rank} onClick={() => onJump(m.rank)}>
                  <span className="mono">#{m.rank}</span>
                  <span className="mono an-range" translate="no"><span>{formatTime(m.startTime, basis)}</span> – <span>{formatTime(m.endTime, basis)}</span></span>
                  <span className="an-facts">
                    <span className="num">{uiTemplate('distance {0}', [m.distance.toFixed(3)])}</span>
                    <span className="num">{m.forward.status === 'included' ? uiTemplate('after: {0}', [pct(m.forward.finalReturn)]) : uiText('after: reaches the selection')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  )
}
