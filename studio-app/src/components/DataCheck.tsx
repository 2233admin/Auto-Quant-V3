import { Button, Chip } from './ui'
import { useState } from 'react'
import { getJson, RECORDED_MANIFEST, type MarketDataVerification, type ProjectDataCheck } from '../api'
import { when } from '../format'
import { uiText } from '../i18n'
import './dataCheck.css'

export const dataCheckUrl = (project: string) => `/api/v1/project-data-check?${new URLSearchParams({ project })}`
/** One on-demand byte check of the Project's materialized data; only ever called from the Verify bytes button. An answer without a `diagnostics` array lists none. */
export const checkProjectData = (project: string, signal?: AbortSignal) => getJson<ProjectDataCheck>(dataCheckUrl(project), signal)
  .then((c): ProjectDataCheck => ({ ...c, diagnostics: Array.isArray(c.diagnostics) ? c.diagnostics : [] }))

export type DataCheckState = { state: 'idle' } | { state: 'busy' } | { state: 'done'; check: ProjectDataCheck } | { state: 'error'; message: string }
const IDLE: DataCheckState = { state: 'idle' }
/** A check's state with the Project it was run for. */
export type HeldCheck = { project: string; check: DataCheckState }
/** The check shown under `projectId`: idle unless the held check was run for that Project. */
export const checkFor = (held: HeldCheck, projectId: string): DataCheckState => (held.project === projectId ? held.check : IDLE)
/** The next held check when a check of `project` reports `next`: a report of a Project superseded by another check is dropped. */
export const heldAfter = (held: HeldCheck, project: string, next: DataCheckState): HeldCheck =>
  next.state === 'busy' || held.project === project ? { project, check: next } : held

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

/** Shared by inline checks and fixed-height headers, which show the potentially long report below the header. */
export function useManifestCheck(projectId: string, marketData: MarketDataVerification | null | undefined, initial?: DataCheckState) {
  const [held, setHeld] = useState<HeldCheck>({ project: projectId, check: initial ?? IDLE })
  if (!manifestOnly(marketData)) return { controls: null, result: null }
  const check = checkFor(held, projectId)
  const busy = check.state === 'busy'
  const verify = () => void runDataCheck(projectId, next => setHeld(prev => heldAfter(prev, projectId, next)))
  const controls = <>
    <Chip size="xs" className="data-check-tag">{uiText('Manifest only')}</Chip>
    <Button type="button" variant="quiet" size="sm" className="data-check-run" disabled={busy} onClick={verify}>{busy ? uiText('Verifying…') : uiText('Verify bytes')}</Button>
  </>
  return { controls, result: <DataCheckResult check={check} /> }
}

export function ManifestCheck({ projectId, marketData, initial }: { projectId: string; marketData: MarketDataVerification | null | undefined; initial?: DataCheckState }) {
  const { controls, result } = useManifestCheck(projectId, marketData, initial)
  return controls && <div className="data-check">{controls}{result}</div>
}
