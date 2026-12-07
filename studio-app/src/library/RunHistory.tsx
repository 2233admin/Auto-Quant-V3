import { useState } from 'react'
import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import type { WorkspaceSummary } from '../api'
import { routeHref } from '../route'
import { DataTable } from './DataTable'
import { Empty, PageHead } from './parts'
import { dayOf } from './data'
import { emptyFilters, laneTabId, laneTabs, matchesRun, RunFilters, RunLaneTabs } from './RunFilters'
import { compareUrl, MAX_COMPARE, MIN_COMPARE, runKey, useHistory, useRead, type Comparison, type HistoryRun } from './runHistoryApi'
import { runColumns, runEdge } from './runColumns'
import { basisGaps, basisHint, keepOnBasis, rowBasisNote } from './runBasis'
import { compareReason, runLabel } from '../pages/compare/comparisonCopy'
import { slotsRoute } from '../pages/compare/compareRoute'
import './runHistory.css'

/** Core's decision text stays as Core words it; `hint` (the published-protocol preview) shows only until Core answers. */
export function CompareSelection({ count, decision, error, hint, onCompare }: { count: number; decision?: Comparison; error?: string; hint?: string; onCompare: () => void }) {
  const reason = compareReason(count, decision, error)
  return <div className="lib-bar">
    <button className="abtn abtn--primary" disabled={count < MIN_COMPARE || count > MAX_COMPARE || decision?.status !== 'comparable'} aria-describedby="compare-reason" onClick={onCompare}>{count >= MIN_COMPARE && count <= MAX_COMPARE ? uiTemplate('Compare {0} Runs', [count]) : uiText('Compare Runs')}</button>
    <span id="compare-reason" role="status" className="small muted">{reason}{hint && !decision && <> <span className="run-basis-hint">{hint}</span></>}</span>
  </div>
}

/** The picked Runs in comparison order (the first is the reference), each removable; selecting never changes a Run. */
export function SelectedRuns({ runs, onRemove, sameBasis, onSameBasis }: { runs: HistoryRun[]; onRemove: (key: string) => void; sameBasis: boolean; onSameBasis: (on: boolean) => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  if (!runs.length) return null
  return <div className="run-picks-bar">
    <ol className="run-picks" aria-label={tr('Selected Runs', '已选运行')}>
      {runs.map((r, i) => <li key={runKey(r)}>
        <span className="run-pick-role">{runLabel(i)}</span>
        <span className="run-pick-project" translate="no">{r.project.name}</span>
        <a className="mono small" href={routeHref({ view: 'run', id: r.project.id, run: r.id })}>{r.id}</a>
        <button type="button" className="run-unpick" aria-label={tr('Remove {0} from the selection', '从选择中移除 {0}').replace('{0}', r.id)} onClick={() => onRemove(runKey(r))}><span aria-hidden="true">×</span></button>
      </li>)}
    </ol>
    <label className="run-same-basis small"><input type="checkbox" checked={sameBasis} onChange={e => onSameBasis(e.target.checked)} /> {tr('Only Runs whose published protocol matches A', '只显示已发布协议与 A 一致的运行')}</label>
  </div>
}

export const scopedRuns = (rows: HistoryRun[], projectId?: string, lane?: string) => rows.filter(r => (!projectId || r.project.id === projectId) && (!lane || r.lane === lane))

export type HistoryState = { rows: HistoryRun[]; loading: boolean; error?: string; warnings?: string }

export function RunHistory({ workspace, go, projectId, lane, revision }: { workspace: WorkspaceSummary | null; go: (href: string) => void; projectId?: string; lane?: string; revision?: string }) {
  const history = useHistory(revision ?? workspace?.generatedAt ?? '')
  return <RunHistoryView history={history} go={go} projectId={projectId} lane={lane} />
}

/** Without a fixed `lane` the page opens on lane tabs with counts; the existing filters keep working inside the selected tab. */
export function RunHistoryView({ history, go, projectId, lane }: { history: HistoryState; go: (href: string) => void; projectId?: string; lane?: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const [filters, setFilters] = useState(emptyFilters)
  const [picked, setPicked] = useState<string[]>([])
  const [sameBasis, setSameBasis] = useState(false)
  const rows = scopedRuns(history.rows, projectId, lane)
  const chosenRows = picked.map(k => rows.find(r => runKey(r) === k)).filter((r): r is HistoryRun => !!r)
  const reference = chosenRows[0]
  const gapsOf = (r: HistoryRun) => (reference && r !== reference ? basisGaps(reference, r) : [])
  const keep = keepOnBasis(reference, picked, sameBasis)
  const shown = rows.filter(r => keep(r) && matchesRun(r, filters))
  const tabs = lane ? [] : laneTabs(rows, filters, keep)
  const tabId = laneTabId(tabs, filters.lane)
  const inTab = filters.lane ? rows.filter(r => r.lane === filters.lane) : rows
  const chosen = chosenRows.map(r => ({ project: r.project.id, run: r.id }))
  const inRange = chosen.length >= MIN_COMPARE && chosen.length <= MAX_COMPARE
  const check = useRead<Comparison>(inRange ? compareUrl(chosen) : undefined)
  const toggle = (k: string) => {
    const next = picked.includes(k) ? picked.filter(x => x !== k) : [...picked, k]
    setPicked(next)
    if (!next.length) setSameBasis(false)
  }
  const clear = () => { setPicked([]); setSameBasis(false) }
  const openCompare = () => {
    if (inRange) go(routeHref(slotsRoute(chosen[0].project, chosen)))
  }
  const href = (r: HistoryRun) => routeHref({ view: 'run', id: r.project.id, run: r.id })
  const empty = !rows.length ? (projectId ? tr('No Run in this Project yet.', '该项目还没有运行记录。') : tr('No verified Run in this workspace yet.', '工作区里还没有已验证的运行。'))
    : !inTab.length ? tr('No {0} Run in this workspace yet.', '工作区里还没有{0}运行。').replace('{0}', uiText(filters.lane))
    : uiText('No Run matches these filters.')
  return <div className="pg run-history">
    <PageHead icon={projectId ? 'versions' : 'runs'} micro={projectId ? 'VERSIONS' : 'RUN HISTORY'} title={uiText(projectId ? 'Strategy versions' : 'Run history')} lede={uiText(projectId ? 'Portfolio Runs in this Project over time. Select two to four to check their evaluation baseline before comparing.' : 'Every immutable Run across objects and lanes. Select two to four Runs with the same evaluation baseline.')} />
    {history.loading && <p role="status">{uiText('Loading…')}</p>}
    {history.error && <p role="alert">{uiText('Could not load Run history.')} {history.error}</p>}
    {history.warnings && <details className="small muted"><summary>{uiText('Workspace diagnostics; verified Runs remain listed.')}</summary><p>{uiValue(history.warnings)}</p></details>}
    {!lane && <RunLaneTabs tabs={tabs} lane={filters.lane} onSelect={l => setFilters({ ...filters, lane: l })} />}
    <div className="run-panel" {...(lane ? {} : { role: 'tabpanel', id: `panel-${tabId}`, 'aria-labelledby': `tab-${tabId}` })}>
      <RunFilters rows={rows} value={filters} onChange={setFilters} laneTabs={!lane} />
      <div className="run-bar">
        <p className="small muted run-count">{uiTemplate('{0} of {1} Runs', [shown.length, inTab.length])}</p>
        <CompareSelection count={chosen.length} decision={check?.data} error={check?.error} hint={basisHint(chosenRows)} onCompare={openCompare} />
        {picked.length > 0 && <button className="btn" onClick={clear}>{uiText('Clear selection')}</button>}
      </div>
      <SelectedRuns runs={chosenRows} onRemove={toggle} sameBasis={sameBasis} onSameBasis={setSameBasis} />
      {!history.loading && !history.error && !shown.length && <Empty kind="message">{empty}</Empty>}
      {shown.length > 0 && <DataTable rows={shown} cols={runColumns(picked, toggle, { full: chosen.length >= MAX_COMPARE, basisNote: r => rowBasisNote(gapsOf(r)) })} rowKey={runKey} href={href} go={go} className="lib-tbl--runs" edge={runEdge} dayOf={r => dayOf(r.startedAt)} initial={{ id: 'started', dir: -1 }} caption={uiText(projectId ? 'Portfolio Runs in this Project' : 'Runs across all Projects')} selected={r => picked.includes(runKey(r))} />}
    </div>
  </div>
}
