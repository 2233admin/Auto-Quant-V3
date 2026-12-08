import { useState } from 'react'
import { getJson, RECORDED_MANIFEST, type MarketDataVerification, type ProjectDataCheck } from '../api'
import { when } from '../format'
import { uiText } from '../i18n'
import './dataCheck.css'

export const dataCheckUrl = (project: string) => `/api/v1/project-data-check?${new URLSearchParams({ project })}`
/** One on-demand byte check of the Project's materialized data; only ever called from the Verify bytes button. */
export const checkProjectData = (project: string, signal?: AbortSignal) => getJson<ProjectDataCheck>(dataCheckUrl(project), signal)

export type DataCheckState = { state: 'idle' } | { state: 'busy' } | { state: 'done'; check: ProjectDataCheck } | { state: 'error'; message: string }

/** Runs the check and reports each state: busy, then Core's answer or the backend's reason. */
export async function runDataCheck(project: string, report: (state: DataCheckState) => void): Promise<void> {
  report({ state: 'busy' })
  try { report({ state: 'done', check: await checkProjectData(project) }) }
  catch (error) { report({ state: 'error', message: error instanceof Error ? error.message : String(error) }) }
}

/** True when Core verified the market data only against the recorded manifest; absent from older Cores. */
export const manifestOnly = (marketData: MarketDataVerification | null | undefined) => marketData?.verification === RECORDED_MANIFEST

/** The check's answer: valid or invalid with its time, then each diagnostic with its file path. */
export function DataCheckResult({ check }: { check: DataCheckState }) {
  if (check.state === 'error') return <p className="data-check-result" data-valid="false" role="alert">{uiText('Could not verify bytes.')} <span className="mono">{check.message}</span></p>
  if (check.state !== 'done') return null
  const c = check.check
  return <div className="data-check-result" data-valid={c.valid ? 'true' : 'false'} role="status">
    <span className="data-check-word">{c.valid ? uiText('Bytes valid') : uiText('Bytes invalid')}</span>
    {c.checkedAt && <> <time className="mono" dateTime={c.checkedAt}>{when(c.checkedAt)}</time></>}
    {c.diagnostics.length > 0 && <ul className="data-check-issues">{c.diagnostics.map((d, i) => <li key={i}>
      {d.path && <><code translate="no">{d.path}</code> </>}<span>{d.message}</span> <span className="mono">{d.code}</span>
    </li>)}</ul>}
  </div>
}

/**
 * Beside a Project's valid state: the "Manifest only" tag and Verify bytes when Core checked only the recorded manifest.
 * Nothing otherwise. The check runs on the click alone.
 */
export function ManifestCheck({ projectId, marketData, initial }: { projectId: string; marketData: MarketDataVerification | null | undefined; initial?: DataCheckState }) {
  const [check, setCheck] = useState<DataCheckState>(initial ?? { state: 'idle' })
  if (!manifestOnly(marketData)) return null
  const busy = check.state === 'busy'
  return <div className="data-check">
    <span className="data-check-tag">{uiText('Manifest only')}</span>
    <button type="button" className="abtn abtn--quiet data-check-run" disabled={busy} onClick={() => void runDataCheck(projectId, setCheck)}>{busy ? uiText('Verifying…') : uiText('Verify bytes')}</button>
    <DataCheckResult check={check} />
  </div>
}
