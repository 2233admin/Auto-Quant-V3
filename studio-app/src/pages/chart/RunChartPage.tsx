import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ApiError, getJson, type ProjectSnapshot } from '../../api'
import { uiTemplate, uiText, uiValue } from '../../i18n'
import { Notice } from '../../Notice'
import { motionPlays, subscribeMotion } from '../../motion/motion'
import { routeHref } from '../../route'
import { fieldLabel } from '../compare/comparisonCopy'
import { RunSelect } from '../run/RunSelect'
import { otherLaneOf } from '../run/runTypes'
import { AnalogPanel, type AnalogLoad } from './AnalogPanel'
import { analogOverlay, analogQuery, DEFAULT_ANALOG_PARAMS, searchForAsset, searchVisibleAt, type AnalogParams, type AnalogSearch, type Brush } from './analogs'
import { formatTime, indexAtOrBefore, sliceToCursor, type ChartDifference, type RunChart, type RunChartPair } from './chartModel'
import { PriceChart, type AnalogLayer, type Focus } from './PriceChart'
import './chart.css'

type Load<T> = { state: 'loading' } | { state: 'ready'; payload: T } | { state: 'error'; message: string }

function useChart<T>(url: string): Load<T> {
  const [load, setLoad] = useState<Load<T>>({ state: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    setLoad({ state: 'loading' })
    getJson<T>(url, controller.signal)
      .then((payload) => setLoad({ state: 'ready', payload }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoad({ state: 'error', message: reason instanceof ApiError || reason instanceof Error ? reason.message : String(reason) }) })
    return () => controller.abort()
  }, [url])
  return load
}

export const useMotionPlays = () => useSyncExternalStore(subscribeMotion, motionPlays, () => false)

const LAYERS = [['signal', 'Signal and factor'], ['components', 'Components'], ['markers', 'Position markers'], ['equity', 'Equity']] as const

/** Which layers Core published for this Run, with the artifact read or the reason it is absent. */
export function LayerStatus({ chart }: { chart: RunChart }) {
  return (
    <dl className="pc-layers">
      {LAYERS.map(([key, label]) => {
        const layer = chart[key]
        return (
          <div key={key} data-status={layer.status}>
            <dt>{uiText(label)}</dt>
            <dd>{layer.status === 'published' ? <><span className="mono" translate="no">{layer.source?.path}</span>{layer.reason && <span className="muted"> · {uiValue(layer.reason)}</span>}</> : <span className="muted">{uiText('Not published')} · {uiValue(layer.reason ?? '')}</span>}</dd>
          </div>
        )
      })}
      {chart.components.declared.length > 0 && (
        <div><dt>{uiText('Declared components')}</dt><dd translate="no" lang="und">{chart.components.declared.length ? <ul className="pc-components">{chart.components.declared.map((c) => <li key={c.id} title={c.id}>{c.label ?? c.id}</li>)}</ul> : '—'}</dd></div>
      )}
    </dl>
  )
}

function Legend({ chart }: { chart: RunChart }) {
  return (
    <ul className="pc-legend" aria-label={uiText('Legend')}>
      <li><i className="sw sw-up" aria-hidden="true" />{uiText('Close ≥ open')}</li>
      <li><i className="sw sw-dn" aria-hidden="true" />{uiText('Close < open')}</li>
      {chart.signal.state && <li><i className="sw sw-long" aria-hidden="true" />{uiText('Long signal')} · <i className="sw sw-short" aria-hidden="true" />{uiText('Short signal')}</li>}
      {chart.markers.status === 'published' && <li><span aria-hidden="true">▲▼</span> {uiText('Entry')} · <span aria-hidden="true">×</span> {uiText('Exit')}</li>}
      {chart.signal.factor && <li><i className="sw sw-line" aria-hidden="true" />{uiText('Factor score')}</li>}
      {chart.equity.status === 'published' && <li><i className="sw sw-line" aria-hidden="true" />{uiText('Net equity (growth of 1)')}</li>}
    </ul>
  )
}

/** Two Runs are drawn side by side only under one evaluation authority; otherwise every differing field is named. */
export function ChartRefusal({ differences }: { differences: ChartDifference[] }) {
  return (
    <section className="pc-refusal" role="alert">
      <h2>{uiText('Not shown side by side')}</h2>
      <p>{uiText('These Runs do not share one evaluation authority. Differing fields:')}</p>
      <ul>{differences.map((d) => <li key={d.field} data-field={d.field}>{fieldLabel(d.field)} · {uiText(d.reason === 'missing' ? 'Missing' : d.reason === 'same-run' ? 'Same Run' : 'Different')}</li>)}</ul>
    </section>
  )
}

export type Replay = { cursor: number; playing: boolean; speed: number }
const SPEEDS = [1, 4, 16, 64]

/** Bar replay controls. The cursor is a bar index; the chart receives only data at or before it. */
export function ReplayBar({ chart, replay, onChange, motion }: { chart: RunChart; replay: Replay; onChange: (next: Replay | null) => void; motion: boolean }) {
  const times = chart.bars.time
  const last = times.length - 1
  const at = times[replay.cursor]
  const basis = chart.dataset.timeBasis
  const value = basis === 'date' ? formatTime(at, 'date') : new Date(at).toISOString().slice(0, 16)
  const step = (delta: number) => onChange({ ...replay, playing: false, cursor: Math.max(0, Math.min(last, replay.cursor + delta)) })
  return (
    <div className="pc-replay" role="group" aria-label={uiText('Bar replay')}>
      <label>{uiText('Start bar (UTC)')}{' '}
        <input type={basis === 'date' ? 'date' : 'datetime-local'} value={value} min={formatTime(times[0], basis).replace(' ', 'T')} max={formatTime(times[last], basis).replace(' ', 'T')}
          onChange={(event) => { const t = Date.parse(event.target.value + (basis === 'date' ? 'T00:00:00Z' : ':00Z')); if (Number.isFinite(t)) onChange({ ...replay, playing: false, cursor: Math.max(0, indexAtOrBefore(times, t)) }) }} />
      </label>
      <button type="button" className="abtn" onClick={() => step(-1)} disabled={replay.cursor <= 0} aria-label={uiText('Step back one bar')}>‹</button>
      <button type="button" className="abtn" onClick={() => onChange({ ...replay, playing: !replay.playing })} disabled={!motion || replay.cursor >= last} aria-pressed={replay.playing}>
        {uiText(replay.playing ? 'Pause' : 'Play')}
      </button>
      <button type="button" className="abtn" onClick={() => step(1)} disabled={replay.cursor >= last} aria-label={uiText('Step forward one bar')}>›</button>
      <label>{uiText('Speed')}{' '}
        <select value={replay.speed} onChange={(event) => onChange({ ...replay, speed: Number(event.target.value) })}>
          {SPEEDS.map((s) => <option key={s} value={s}>{uiTemplate('{0} bars/s', [s])}</option>)}
        </select>
      </label>
      <span className="mono small" aria-live="polite" translate="no">{formatTime(at, basis)} · {replay.cursor + 1}/{times.length}</span>
      <button type="button" className="abtn" onClick={() => onChange(null)}>{uiText('Exit replay')}</button>
      {!motion && <p className="small muted">{uiText('Reduced motion is on, so playback is step by step. Use the step buttons.')}</p>}
    </div>
  )
}

function useReplayClock(replay: Replay | null, last: number, motion: boolean, set: (r: Replay | null) => void) {
  useEffect(() => {
    if (!replay?.playing || !motion) return
    const timer = window.setInterval(() => set({ ...replay, cursor: Math.min(last, replay.cursor + 1), playing: replay.cursor + 1 < last }), 1000 / replay.speed)
    return () => window.clearInterval(timer)
  }, [replay, last, motion, set])
}

type BodyExtras = { onBrush?: (brush: Brush) => void; analogs?: AnalogLayer | null; focus?: Focus | null; motion?: boolean }

function ChartBody({ chart, cursorTime, title, onBrush, analogs, focus, motion }: { chart: RunChart; cursorTime: number | null; title: string } & BodyExtras) {
  const shown = useMemo(() => (cursorTime === null ? chart : sliceToCursor(chart, cursorTime)), [chart, cursorTime])
  return (
    <figure className="pc-figure">
      <figcaption className="pc-caption"><strong translate="no">{title}</strong> <span className="muted small">{uiTemplate('{0} · {1} bars · dataset {2} (hash verified)', [chart.lane, chart.window.returnedBars, chart.dataset.path])}</span></figcaption>
      {chart.window.truncated && <p className="small muted">{uiTemplate('Latest {0} of {1} bars.', [chart.window.returnedBars, chart.window.totalBars])}</p>}
      <PriceChart chart={shown} follow={cursorTime !== null} label={uiTemplate('Price and signal chart for {0}', [chart.asset])} onBrush={onBrush} analogs={analogs} focus={focus} motion={motion} />
      <Legend chart={chart} />
      {!chart.testVisible && <p className="small muted">{uiText('Test-split evidence is withheld until the Run publishes a visible test audit.')}</p>}
    </figure>
  )
}

/** Similar-pattern analogs for the single-chart view: the brushed range, Core's result and the match brought into view. */
function useAnalogs(projectId: string, runId: string, chart: RunChart | undefined) {
  const [brush, setBrush] = useState<Brush | null>(null)
  const [params, setParams] = useState<AnalogParams>(DEFAULT_ANALOG_PARAMS)
  const [load, setLoad] = useState<AnalogLoad>({ state: 'idle' })
  const [active, setActive] = useState<number | null>(null)
  const pending = useRef<AbortController | null>(null)
  const request = useCallback((range: Brush, with_: AnalogParams) => {
    if (!chart) return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoad({ state: 'loading' })
    setActive(null)
    getJson<AnalogSearch>(`/api/v1/run-analogs?${analogQuery(projectId, runId, chart.asset, chart.bars.time, chart.dataset.timeBasis, range, with_)}`, controller.signal)
      .then((payload) => setLoad({ state: 'ready', payload }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoad({ state: 'error', message: reason instanceof ApiError || reason instanceof Error ? reason.message : String(reason) }) })
  }, [chart, projectId, runId])
  useEffect(() => () => pending.current?.abort(), [])
  const clear = useCallback(() => { pending.current?.abort(); setBrush(null); setLoad({ state: 'idle' }); setActive(null) }, [])
  // The page is keyed by Run, not asset: a brush and result from another asset or dataset must not carry over.
  const identity = chart ? `${chart.runId}|${chart.asset}|${chart.dataset.path}` : null
  useEffect(() => clear(), [identity, clear])
  return { brush, setBrush, params, setParams, load, active, setActive, request, clear }
}

export function RunChartPage({ project, runId, b, asset, at, to, go }: { project: ProjectSnapshot; runId: string; b?: string; asset?: string; at?: string; to?: string; go: (href: string) => void }) {
  const params = new URLSearchParams({ project: project.id, id: runId, ...(b ? { b } : {}), ...(asset ? { asset } : {}) })
  const load = useChart<RunChart | RunChartPair>(`/api/v1/run-chart?${params}`)
  const motion = useMotionPlays()
  const [replay, setReplay] = useState<Replay | null>(null)
  const set = (next: { run?: string; b?: string; asset?: string }) => go(routeHref({ view: 'chart', id: project.id, run: runId, b, asset, ...next }))
  const payload = load.state === 'ready' ? load.payload : null
  const charts: RunChart[] = !payload ? [] : payload.kind === 'autoquant-run-price-chart' ? [payload] : payload.status === 'comparable' ? [payload.a, payload.b] : []
  const lead = charts[0]
  useReplayClock(replay, lead ? lead.bars.time.length - 1 : 0, motion, setReplay)
  const single = charts.length === 1 ? lead : undefined
  const analogs = useAnalogs(project.id, runId, single)
  const cursorTime = replay && lead ? lead.bars.time[replay.cursor] : null
  const cursor = replay ? replay.cursor : null
  const result = searchForAsset(analogs.load.state === 'ready' ? analogs.load.payload : null, single?.asset)
  const search = searchVisibleAt(result, cursorTime)
  const shownBrush = analogs.brush && (cursor === null || analogs.brush.i1 <= cursor) ? analogs.brush : null
  const layer = useMemo<AnalogLayer | null>(() => {
    if (!single) return null
    const placed = search ? analogOverlay(single.bars.time, search) : { selection: null, windows: [] }
    return { selection: shownBrush ?? placed.selection, windows: placed.windows, active: analogs.active }
  }, [single, search, shownBrush, analogs.active])
  const [focus, setFocus] = useState<Focus | null>(null)
  // A trade-list link (`at`, optional `to`) opens the chart on that episode's bars.
  useEffect(() => {
    if (!lead || !at) return
    const i0 = indexAtOrBefore(lead.bars.time, Date.parse(at))
    const i1 = to ? indexAtOrBefore(lead.bars.time, Date.parse(to)) : i0
    if (i0 >= 0) setFocus({ i0, i1: Math.max(i0, i1), seq: 1 })
  }, [lead, at, to])
  const jump = (rank: number) => {
    analogs.setActive(rank)
    const w = layer?.windows.find((item) => item.id === rank)
    if (w?.onChart) setFocus((f) => ({ i0: w.i0, i1: w.forwardTo ?? w.i1, seq: (f?.seq ?? 0) + 1 }))
  }
  const onBrush = (range: Brush) => { analogs.setBrush(range); analogs.request(range, analogs.params) }
  const portfolio = otherLaneOf(project, runId)?.view === 'portfolio'
  return (
    <div className="pg pc-page">
      <header className="pg-head">
        <h1>{uiText('Price and signal')}</h1>
        <p className="small muted">{uiText('Frozen dataset bars with the signal, positions and equity this Run published. Read-only; nothing is recomputed in the browser.')}</p>
        <div className="pc-controls">
          <RunSelect bar label={uiText('Run')} runs={project.runs} value={runId} onChange={(id) => set({ run: id })} />
          <RunSelect bar allowEmpty label={uiText('Side by side with')} runs={project.runs} value={b} onChange={(id) => set({ b: id || undefined })} />
          {lead && lead.assets.length > 1 && (
            <label>{uiText('Asset')}{' '}
              <select value={lead.asset} onChange={(event) => set({ asset: event.target.value })}>{lead.assets.map((a) => <option key={a} value={a} translate="no">{a}</option>)}</select>
            </label>
          )}
          {lead && !replay && <button type="button" className="abtn" onClick={() => setReplay({ cursor: Math.min(lead.bars.time.length - 1, 60), playing: false, speed: 4 })}>{uiText('Replay bars')}</button>}
        </div>
        <nav className="rp-links" aria-label={uiText('Related pages')}>
          <a href={routeHref({ view: 'run', id: project.id, run: runId })}>{uiText('Run')}</a>
          <a href={routeHref({ view: 'features', id: project.id, run: runId })}>{uiText('Feature space')}</a>
          {b && <a href={routeHref({ view: 'compare', id: project.id, a: runId, b })}>{uiText('Compare')}</a>}
          {portfolio && <a href={routeHref({ view: 'report', id: project.id, run: runId })}>{uiText('Strategy report')}</a>}
        </nav>
      </header>
      {load.state === 'loading' && <p className="muted">{uiText('Loading…')}</p>}
      {load.state === 'error' && <Notice kind="error" label={uiText('Error')} title={uiText('Could not load the price chart')} subtitle={load.message} />}
      {payload && payload.kind === 'autoquant-run-price-chart-pair' && payload.status === 'not-comparable' && <ChartRefusal differences={payload.differences} />}
      {lead && replay && <ReplayBar chart={lead} replay={replay} onChange={setReplay} motion={motion} />}
      <div className={charts.length > 1 ? 'pc-pair-grid' : single ? 'pc-with-panel' : undefined}>
        {charts.map((chart, k) => (
          <section key={chart.runId + k} aria-label={uiText(k === 0 ? 'Baseline (A)' : 'Subject (B)')}>
            <ChartBody
              chart={chart} cursorTime={cursorTime} title={`${charts.length > 1 ? (k === 0 ? 'A · ' : 'B · ') : ''}${chart.asset} · ${chart.runId.replace(/^run-/, '')}`}
              {...(single ? { onBrush, analogs: layer, focus, motion } : { focus })}
            />
            <LayerStatus chart={chart} />
          </section>
        ))}
        {single && (
          <AnalogPanel
            chart={single} brush={shownBrush} params={analogs.params} load={search ? analogs.load : analogs.load.state === 'ready' ? { state: 'idle' } : analogs.load}
            active={analogs.active} cursor={cursor}
            onBrush={analogs.setBrush} onParams={analogs.setParams}
            onSubmit={() => shownBrush && analogs.request(shownBrush, analogs.params)} onClear={analogs.clear} onJump={jump}
          />
        )}
      </div>
      {single && result && !search &&<p className="small muted">{uiText('The replay cursor is before the selected range, so the analog result is hidden.')}</p>}
    </div>
  )
}
