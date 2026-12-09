import { useEffect, useState } from 'react'
import { uiTemplate, uiText, uiValue } from '../../i18n'
import { closeInput, inputClose } from '../ideaEditor'
import { barsChart, bucketChoices, datasetBarsUrl, useDatasetBars, type BarsLoad, type BarsQuery, type DatasetBars } from './datasetBars'
import { PriceChart } from './PriceChart'
import './chart.css'

/** The range inputs as typed (`datetime-local`, UTC); applied to the query on Show. */
export type RangeDraft = { from: string; to: string }
const draftOf = (payload: DatasetBars | null): RangeDraft => ({ from: closeInput(payload?.from ?? ''), to: closeInput(payload?.to ?? '') })

/**
 * The controls and chart for one load. `controls` is the newest answer, kept while the next one loads so the asset and
 * bucket stay selectable; the chart draws only `load`'s own answer. `suggested` are the buckets the server offered.
 */
export function BarsView({ projectId, load, controls, query, draft, suggested, onQuery, onDraft }: {
  projectId: string; load: BarsLoad; controls: DatasetBars | null; query: BarsQuery; draft: RangeDraft; suggested: readonly number[]
  onQuery: (next: BarsQuery) => void; onDraft: (next: RangeDraft) => void
}) {
  const ready = load.state === 'ready' ? load.payload : null
  const bucket = query.bucket ?? controls?.bucket ?? 1
  const truncated = ready?.truncated
  const chart = ready && barsChart(projectId, ready)
  return <section className="db-panel" aria-label={uiText('Price bars')}>
    {controls && <form className="db-controls" onSubmit={(event) => { event.preventDefault(); onQuery({ ...query, from: inputClose(draft.from) || undefined, to: inputClose(draft.to) || undefined }) }}>
      <label>{uiText('Asset')}
        <select value={query.asset ?? controls.asset} onChange={(event) => onQuery({ ...query, asset: event.target.value })}>
          {controls.assets.map((a) => <option key={a} value={a} translate="no">{a}</option>)}
        </select>
      </label>
      <label>{uiText('Range start (UTC)')}<input type="datetime-local" value={draft.from} max={draft.to || undefined} onChange={(event) => onDraft({ ...draft, from: event.target.value })} /></label>
      <label>{uiText('Range end (UTC)')}<input type="datetime-local" value={draft.to} min={draft.from || undefined} onChange={(event) => onDraft({ ...draft, to: event.target.value })} /></label>
      <button type="submit" className="abtn">{uiText('Show')}</button>
      <label>{uiText('Bars per candle')}
        <select value={bucket} onChange={(event) => onQuery({ ...query, bucket: Number(event.target.value) })}>
          {bucketChoices(bucket, suggested).map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
    </form>}
    {truncated && <p className="small db-truncated" role="status" data-omitted={truncated.omitted}>
      {uiTemplate('{0} bars omitted', [truncated.omitted])}{' '}
      <button type="button" className="abtn" onClick={() => onQuery({ ...query, bucket: truncated.suggestedBucket })}>{uiTemplate('Use bucket {0}', [truncated.suggestedBucket])}</button>
    </p>}
    {load.state === 'loading' && <p className="small muted" role="status">{uiText('Loading…')}</p>}
    {(load.state === 'error' || load.state === 'absent') && <p className="small an-error" role="alert" data-code={load.code ?? undefined}>{uiValue(load.message)}</p>}
    {ready && chart && <figure className="pc-figure">
      <figcaption className="pc-caption mono" translate="no">{[ready.dataset.id, ready.dataset.interval, ready.dataset.venue, ready.asset].filter(Boolean).join(' · ')}</figcaption>
      <PriceChart chart={chart} volume span={chart.bars.time.length} label={uiTemplate('Price bars for {0}', [ready.asset])} />
    </figure>}
  </section>
}

/**
 * The bound dataset's price bars for a Project: asset, UTC range and bucket go to the server, which answers the bars to
 * draw. A quick change of any of them drops the answers still on their way.
 */
export function DatasetBarsPanel({ projectId }: { projectId: string }) {
  const [query, setQuery] = useState<BarsQuery>({})
  const load = useDatasetBars(datasetBarsUrl(projectId, query))
  const ready = load.state === 'ready' ? load.payload : null
  const [last, setLast] = useState<DatasetBars | null>(ready)
  const [suggested, setSuggested] = useState<number[]>([])
  const [draft, setDraft] = useState<RangeDraft>(() => draftOf(ready))
  useEffect(() => {
    if (!ready) return
    setLast(ready)
    setDraft(draftOf(ready))
    const k = ready.truncated?.suggestedBucket
    if (k) setSuggested((s) => (s.includes(k) ? s : [...s, k]))
  }, [ready])
  return <BarsView projectId={projectId} load={load} controls={ready ?? last} query={query} draft={draft}
    suggested={ready?.truncated ? [...new Set([...suggested, ready.truncated.suggestedBucket])] : suggested} onQuery={setQuery} onDraft={setDraft} />
}
