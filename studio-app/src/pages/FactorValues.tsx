import { IconButton } from '../components/ui'
import { useEffect, useId, useState } from 'react'
import { getJson } from '../api'
import { SectionBar } from '../design/marks'
import { Icon } from '../design/icons'
import { when } from '../format'
import { uiTemplate, uiText } from '../i18n'

/** `GET /api/v1/factor-values` (docs/STUDIO.md, "Latest prediction values"). Rows arrive sorted; nothing is recomputed here. */
export type FactorValuesPage = {
  kind: 'autoquant-factor-values'; projectId: string; runId: string
  status: 'published' | 'not-published'; timestamp: string | null; split: string | null
  rows: { timestamp: string; asset: string; factor: number }[]; total: number; offset: number; limit: number
}
export const VALUES_PAGE = 20

export const factorValuesUrl = (project: string, run: string, offset: number) =>
  `/api/v1/factor-values?${new URLSearchParams({ project, run, offset: String(offset), limit: String(VALUES_PAGE) })}`

/** A daily bar prints as its date; any other time keeps its UTC minute. */
const barTime = (iso: string) => { const t = when(iso); return t.endsWith(' 00:00') ? t.slice(0, 10) : t }
const value = (v: number) => (Number.isFinite(v) ? (Math.abs(v) >= 1e-3 && Math.abs(v) < 1e6) || v === 0 ? v.toFixed(4) : v.toPrecision(4) : '—')

type Load = { key: string; data?: FactorValuesPage; error?: string }

export function FactorValuesCard({ projectId, runId }: { projectId: string; runId: string }) {
  const [offset, setOffset] = useState(0)
  const [load, setLoad] = useState<Load | null>(null)
  const key = `${projectId}/${runId}/${offset}`
  useEffect(() => {
    const controller = new AbortController()
    getJson<FactorValuesPage>(factorValuesUrl(projectId, runId, offset), controller.signal)
      .then(data => setLoad({ key, data }))
      .catch((e: unknown) => { if (!controller.signal.aborted) setLoad({ key, error: e instanceof Error ? e.message : String(e) }) })
    return () => controller.abort()
  }, [projectId, runId, offset, key])
  const current = load?.key === key ? load : null
  // Keep the previous page on screen while the next one loads.
  return <FactorValuesView data={current?.data ?? load?.data ?? null} loading={!current} error={current?.error} onPage={setOffset} />
}

export function FactorValuesView({ data, loading = false, error, onPage }: { data: FactorValuesPage | null; loading?: boolean; error?: string; onPage?: (offset: number) => void }) {
  const range = useId()
  const published = data?.status === 'published'
  const from = published && data.total ? data.offset + 1 : 0
  const to = published ? Math.min(data.offset + data.rows.length, data.total) : 0
  const paged = published && data.total > data.limit
  return <section className="idea-values" data-measure="values" aria-label={uiText('Latest factor values')} aria-busy={loading || undefined}>
    <header className="idea-values-head">
      <SectionBar as="h2" icon="factors">{uiText('Latest factor values')}</SectionBar>
      {published && <span className="idea-values-pager">
        <span className="small muted mono">{uiTemplate('Total {0}', [data.total])}</span>
        {paged && <>
          <IconButton type="button" aria-label={uiText('Previous page')} aria-describedby={range} disabled={loading || data.offset === 0} onClick={() => onPage?.(Math.max(0, data.offset - data.limit))}><Icon name="prev" /></IconButton>
          <span id={range} className="small mono" aria-live="polite">{uiTemplate('{0}–{1} of {2}', [from, to, data.total])}</span>
          <IconButton type="button" aria-label={uiText('Next page')} aria-describedby={range} disabled={loading || to >= data.total} onClick={() => onPage?.(data.offset + data.limit)}><Icon name="next" /></IconButton>
        </>}
      </span>}
    </header>
    {!data ? <p className="small muted" title={error}>{error ? uiText('Could not load factor values.') : uiText('Loading…')}</p>
      : !published ? <p className="small muted">{uiText('Not published by this Run')}</p>
      : <div className="tablewrap"><table className="tbl idea-values-table">
        <thead><tr><th scope="col">{uiText('Time')}</th><th scope="col">{uiText('Asset')}</th><th scope="col" className="r">{uiText('Factor value')}</th></tr></thead>
        <tbody>{data.rows.map(r => <tr key={`${r.timestamp}/${r.asset}`}>
          <td className="mono">{barTime(r.timestamp)}</td><th scope="row" translate="no">{r.asset}</th><td className="r">{value(r.factor)}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>
}
