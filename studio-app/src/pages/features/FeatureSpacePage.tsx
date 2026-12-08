import { Button } from '../../components/ui'
import { PageHeader } from '../../components/ui/PageHeader'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ApiError, getJson, type ProjectSnapshot } from '../../api'
import { uiTemplate, uiText, uiValue } from '../../i18n'
import { Notice } from '../../Notice'
import { Info } from '../../components/Info'
import { routeHref } from '../../route'
import { useMotionPlays } from '../chart/RunChartPage'
import { RunSelect } from '../run/RunSelect'
import { CAMERA_PRESETS, type CameraPreset, type FeatureSpace, type FeatureSpacePublished } from './cloudModel'
import type { Hovered } from './PointCloud'
import './features.css'

// three.js is loaded only when this view draws a published cloud.
const PointCloud = lazy(() => import('./PointCloud'))

const LABEL: Record<string, string> = { '1': 'Up', '-1': 'Down', '0': 'Unchanged' }
const labelText = (v: number | null) => (v === null ? '—' : uiText(LABEL[String(v)]))
const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')
const PRESETS: Record<CameraPreset, string> = { iso: 'Isometric view', front: 'Front view', top: 'Top view', side: 'Side view' }

/** Text alternative and no-WebGL fallback: the requested bar and Core's neighbour ids, in Core order. */
export function NeighbourList({ space }: { space: FeatureSpacePublished }) {
  const q = space.query
  return (
    <section className="fs-list" aria-labelledby="fs-neighbours">
      <h2 id="fs-neighbours">{uiTemplate('Neighbours of bar {0}', [q.index])}</h2>
      <p className="small muted">{uiTemplate('{0} at {1} UTC · label {2} · {3} neighbours by {4}', [q.index, when(q.time), labelText(q.label), q.neighbours.length, space.neighbourSearch.id])}</p>
      {q.neighbours.length === 0 ? <p className="small">{uiText('No bar is eligible yet: a neighbour needs its label to be known at this bar.')}</p> : (
        <div className="tablewrap"><table className="tbl" data-neighbour-ids={q.neighbours.map((n) => n.index).join(',')}>
          <thead><tr><th scope="col">{uiText('Rank')}</th><th scope="col">{uiText('Bar')}</th><th scope="col">{uiText('Time (UTC)')}</th><th scope="col" className="r">{uiText('Lorentzian distance')}</th><th scope="col">{uiText('Label')}</th></tr></thead>
          <tbody>{q.neighbours.map((n, k) => (
            <tr key={n.index}><td>{k + 1}</td><td className="mono">{n.index}</td><td className="mono">{when(n.time)}</td><td className="r num">{n.distance.toFixed(4)}</td><td>{labelText(n.label)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  )
}

function Readout({ space, hovered }: { space: FeatureSpacePublished; hovered: NonNullable<Hovered> }) {
  const i = hovered.index
  return (
    <dl className="fs-readout" style={{ left: hovered.x + 12, top: hovered.y + 12 }}>
      <dt>{uiText('Bar')}</dt><dd className="mono">{i} · {when(space.points.time[i])}</dd>
      <dt>{uiText('Label')}</dt><dd>{labelText(space.points.label[i])}</dd>
      {space.features.map((f, k) => <span key={f.id} className="fs-pair"><dt translate="no">{f.label}</dt><dd className="num">{space.points.vectors[i][k]?.toFixed(4) ?? '—'}</dd></span>)}
    </dl>
  )
}

export function FeatureSpacePage({ project, runId, bar, go }: { project: ProjectSnapshot; runId: string; bar?: number; go: (href: string) => void }) {
  const [load, setLoad] = useState<{ state: 'loading' } | { state: 'ready'; space: FeatureSpace } | { state: 'error'; message: string }>({ state: 'loading' })
  const [preset, setPreset] = useState<CameraPreset>('iso')
  const [hovered, setHovered] = useState<Hovered>(null)
  const [webgl, setWebgl] = useState(true)
  const motion = useMotionPlays()
  useEffect(() => {
    const controller = new AbortController()
    getJson<FeatureSpace>(`/api/v1/run-feature-space?${new URLSearchParams({ project: project.id, id: runId, ...(bar !== undefined ? { bar: String(bar) } : {}) })}`, controller.signal)
      .then((space) => setLoad({ state: 'ready', space }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoad({ state: 'error', message: reason instanceof ApiError || reason instanceof Error ? reason.message : String(reason) }) })
    return () => controller.abort()
  }, [project.id, runId, bar])
  const space = load.state === 'ready' ? load.space : null
  const pickBar = (index: number) => go(routeHref({ view: 'features', id: project.id, run: runId, bar: index }))
  return (
    <div className="pg fs-page">
      <PageHeader
        title={uiText('Feature space')}
        back={{ label: uiText('Run'), href: routeHref({ view: 'run', id: project.id, run: runId }) }}
        titleAction={<Info label={uiText('About the feature space')}>{uiText('Each point is one bar placed by its feature vector and coloured by the label that followed it. The highlighted points are the neighbours Core chose for the selected bar.')}</Info>}
      />
      <div className="pc-controls">
        <RunSelect bar label={uiText('Run')} runs={project.runs} value={runId} onChange={(id) => go(routeHref({ view: 'features', id: project.id, run: id }))} />
        <a href={routeHref({ view: 'chart', id: project.id, run: runId })}>{uiText('Price and signal')}</a>
      </div>
      {load.state === 'loading' && <p className="muted">{uiText('Loading…')}</p>}
      {load.state === 'error' && <Notice kind="error" label={uiText('Error')} title={uiText('Could not load the feature space')} subtitle={load.message} />}
      {space?.status === 'not-published' && <Notice kind="info" label={uiText('Info')} title={uiText('This Run publishes no feature vectors.')} subtitle={uiValue(space.reason)} />}
      {space?.status === 'published' && (
        <>
          <div className="fs-toolbar">
            <div role="group" aria-label={uiText('Camera')} className="fs-presets">
              {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((key) => <Button key={key} type="button" aria-pressed={preset === key} onClick={() => setPreset(key)}>{uiText(PRESETS[key])}</Button>)}
            </div>
            <form className="fs-bar" onSubmit={(event) => { event.preventDefault(); const value = Number(new FormData(event.currentTarget).get('bar')); if (Number.isInteger(value) && value >= 0 && value < space.points.count) pickBar(value) }}>
              <label>{uiText('Bar')} <input name="bar" type="number" min={0} max={space.points.count - 1} defaultValue={space.query.index} key={space.query.index} /></label>
              <Button type="submit">{uiText('Show neighbours')}</Button>
            </form>
            <p className="small muted">{uiTemplate('{0} points · placement {1} · k = {2} · label horizon {3} bars', [space.points.count.toLocaleString('en-US'), space.placement.method, space.neighbourSearch.k, space.label.horizonBars])}</p>
          </div>
          <ul className="pc-legend" aria-label={uiText('Legend')}>
            <li><i className="sw sw-up" aria-hidden="true" />{uiText('Up label')}</li>
            <li><i className="sw sw-dn" aria-hidden="true" />{uiText('Down label')}</li>
            <li><i className="sw sw-flat" aria-hidden="true" />{uiText('Flat or unknown')}</li>
            <li><i className="sw sw-glow" aria-hidden="true" />{uiText('Selected bar and its neighbours')}</li>
          </ul>
          <div className="fs-stage">
            {webgl ? (
              <Suspense fallback={<p className="muted fs-wait">{uiText('Loading the 3D view…')}</p>}>
                <PointCloud space={space} preset={preset} motion={motion} onPick={pickBar} onHover={setHovered} onUnavailable={() => setWebgl(false)} />
              </Suspense>
            ) : <p className="fs-wait">{uiText('WebGL is not available here. The neighbour list below carries the same ids.')}</p>}
            {hovered && <Readout space={space} hovered={hovered} />}
          </div>
          <NeighbourList space={space} />
        </>
      )}
    </div>
  )
}
