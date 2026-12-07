import { useRef, useState } from 'react'
import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import type { WorkspaceSummary } from '../api'
import { routeHref } from '../route'
import { DataTable } from './DataTable'
import { Empty, PageHead } from './parts'
import { dayOf } from './data'
import { emptyFilters, laneTabId, laneTabs, matchesRun, RunFilters, RunLaneTabs, type Filters } from './RunFilters'
import { compareUrl, MAX_COMPARE, MIN_COMPARE, runKey, useHistory, useRead, type Comparison, type HistoryRun } from './runHistoryApi'
import { PICK_LIMIT_ID, pickLimitText, runColumns, runEdge } from './runColumns'
import { basisGaps, basisHint, keepOnBasis, rowBasisNote } from './runBasis'
import { compareReason, runLabel } from '../pages/compare/comparisonCopy'
import { slotsRoute } from '../pages/compare/compareRoute'
import './runHistory.css'

const runSlots = (runs: HistoryRun[]) => runs.map(r => ({ project: r.project.id, run: r.id }))

/** Core's decision text stays as Core words it; `hint` (the published-protocol preview) shows only until Core answers. */
export function CompareSelection({ count, decision, error, hint, onCompare }: { count: number; decision?: Comparison; error?: string; hint?: string; onCompare: (href: string) => void }) {
  const reason = compareReason(count, decision, error)
  const inRange = count >= MIN_COMPARE && count <= MAX_COMPARE
  const href = inRange && decision && !error ? routeHref(slotsRoute(decision.runs[0].project.id, runSlots(decision.runs))) : undefined
  return <div className="lib-bar">
    <button className="abtn abtn--primary" disabled={!href || decision?.status !== 'comparable'} aria-describedby="compare-reason" onClick={() => href && onCompare(href)}>{inRange ? uiTemplate('Compare {0} Runs', [count]) : uiText('Compare Runs')}</button>
    <span id="compare-reason" role="status" className="small muted">{reason}{hint && !decision && <> <span className="run-basis-hint">{hint}</span></>}</span>
    {href && decision?.status === 'not-comparable' && <a className="small" href={href}>{uiText('View protocol differences')}</a>}
  </div>
}

/** Which remove button takes focus when chip `index` of `count` is removed: the next one, else the previous; -1 when none is left. */
export const focusAfterRemove = (index: number, count: number) => (count <= 1 ? -1 : index < count - 1 ? index + 1 : index - 1)

/**
 * The picked Runs in comparison order (the first is the reference), each removable; selecting never changes a Run.
 * Removing a chip moves focus to a neighbouring chip before it unmounts, or to `onEmptied` when it was the last one.
 */
export function SelectedRuns({ runs, onRemove, onEmptied, sameBasis, onSameBasis }: { runs: HistoryRun[]; onRemove: (key: string) => void; onEmptied?: () => void; sameBasis: boolean; onSameBasis: (on: boolean) => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const list = useRef<HTMLOListElement>(null)
  if (!runs.length) return null
  const remove = (index: number) => {
    const next = focusAfterRemove(index, runs.length)
    if (next < 0) onEmptied?.()
    else list.current?.querySelectorAll<HTMLButtonElement>('.run-unpick')[next]?.focus()
    onRemove(runKey(runs[index]))
  }
  return <div className="run-picks-bar">
    <ol className="run-picks" ref={list} aria-label={tr('Selected Runs', '已选运行')}>
      {runs.map((r, i) => <li key={runKey(r)}>
        <span className="run-pick-role">{runLabel(i)}</span>
        <span className="run-pick-project" translate="no">{r.project.name}</span>
        <a className="mono small" href={routeHref({ view: 'run', id: r.project.id, run: r.id })}>{r.id}</a>
        <button type="button" className="run-unpick" aria-label={tr('Remove {0} from the selection', '从选择中移除 {0}').replace('{0}', r.id)} onClick={() => remove(i)}><span aria-hidden="true">×</span></button>
      </li>)}
    </ol>
    {runs.length >= MAX_COMPARE && <p id={PICK_LIMIT_ID} className="small muted run-pick-limit">{pickLimitText(language)}</p>}
    <label className="run-same-basis small"><input type="checkbox" checked={sameBasis} onChange={e => onSameBasis(e.target.checked)} /> {tr('Only Runs that share A’s published evaluation baseline', '只显示与 A 共享已发布评估基线的运行')}</label>
  </div>
}

export const scopedRuns = (rows: HistoryRun[], projectId?: string, lane?: string) => rows.filter(r => (!projectId || r.project.id === projectId) && (!lane || r.lane === lane))

/**
 * The empty table's sentence. Nothing in this scope yet: named by the fixed `lane` (Strategy versions lists Portfolio
 * Runs only), or by the selected tab once other lanes have Runs. Otherwise the filters hide every Run.
 */
export function emptyRunMessage(language: Parameters<typeof translate>[0], { total, inTab, projectId, lane, tabLane }: { total: number; inTab: number; projectId?: string; lane?: string; tabLane?: string }): string {
  const tr = (en: string, zh: string) => translate(language, en, zh)
  if (total && inTab) return uiText('No Run matches these filters.')
  const named = total ? tabLane : lane
  if (named) return (projectId ? tr('No {0} Run in this Project yet.', '该项目还没有{0}运行。') : tr('No {0} Run in this workspace yet.', '工作区里还没有{0}运行。')).replace('{0}', uiText(named))
  return projectId ? tr('No Run in this Project yet.', '该项目还没有运行记录。') : tr('No verified Run in this workspace yet.', '工作区里还没有已验证的运行。')
}

export type RunObject = { id: string; name: string; kind: string; count: number }
/** Every Project that has a Run, newest Run first; `count` is the Runs the table would list for it under the other filters. */
export function runObjects(rows: HistoryRun[], counted: (r: HistoryRun) => boolean): RunObject[] {
  const latest = new Map<string, HistoryRun>()
  for (const r of rows) { const seen = latest.get(r.project.id); if (!seen || r.startedAt > seen.startedAt) latest.set(r.project.id, r) }
  return [...latest.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(r => ({ id: r.project.id, name: r.project.name, kind: r.objectKind, count: rows.filter(x => x.project.id === r.project.id && counted(x)).length }))
}

/** The objects beside the table: choosing one lists its Runs; it is the Project filter, so the tab counts follow it. */
export function RunObjectList({ objects, total, selected, onSelect }: { objects: RunObject[]; total: number; selected: string; onSelect: (project: string) => void }) {
  const language = useLanguage()
  return <nav className="run-objects" aria-label={translate(language, 'Objects', '对象')}>
    <ul>
      <li><button type="button" aria-current={selected ? undefined : 'true'} onClick={() => onSelect('')}><span className="run-object-name">{uiText('All objects')}</span><span className="mono">{total}</span></button></li>
      {objects.map(o => <li key={o.id}><button type="button" aria-current={selected === o.id ? 'true' : undefined} title={o.name} onClick={() => onSelect(o.id)}>
        <span className="run-object-name" translate="no">{o.name}</span><span className="mono">{o.count}</span><span className="run-object-kind">{uiText(o.kind)}</span>
      </button></li>)}
    </ul>
  </nav>
}

export type HistoryState = { rows: HistoryRun[]; loading: boolean; error?: string; warnings?: string }
/** Where the page starts: tests render it in a given filter and selection state. */
export type RunHistoryInitial = { filters?: Filters; picked?: string[] }

export function RunHistory({ workspace, go, projectId, lane, revision }: { workspace: WorkspaceSummary | null; go: (href: string) => void; projectId?: string; lane?: string; revision?: string }) {
  const history = useHistory(revision ?? workspace?.generatedAt ?? '')
  return <RunHistoryView history={history} go={go} projectId={projectId} lane={lane} />
}

/** Without a fixed `lane` the page opens on lane tabs with counts; the existing filters keep working inside the selected tab. */
export function RunHistoryView({ history, go, projectId, lane, initial }: { history: HistoryState; go: (href: string) => void; projectId?: string; lane?: string; initial?: RunHistoryInitial }) {
  const language = useLanguage()
  const [filters, setFilters] = useState(initial?.filters ?? emptyFilters)
  const [picked, setPicked] = useState<string[]>(initial?.picked ?? [])
  const [sameBasis, setSameBasis] = useState(false)
  const count = useRef<HTMLParagraphElement>(null)
  const rows = scopedRuns(history.rows, projectId, lane)
  const chosenRows = picked.map(k => rows.find(r => runKey(r) === k)).filter((r): r is HistoryRun => !!r)
  // Only picks still in the rows count: a Run that left after a reload drops out of the letters, the list and the next toggle.
  const keys = chosenRows.map(runKey)
  const reference = chosenRows[0]
  const gapsOf = (r: HistoryRun) => (reference && r !== reference ? basisGaps(reference, r) : [])
  const keep = keepOnBasis(reference, keys, sameBasis)
  const shown = rows.filter(r => keep(r) && matchesRun(r, filters))
  const tabs = lane ? [] : laneTabs(rows, filters, keep)
  const tabId = laneTabId(tabs, filters.lane)
  const inTab = filters.lane ? rows.filter(r => r.lane === filters.lane) : rows
  // The object list replaces the Project filter on the Workspace page; a Project's own page is already one object.
  const objectList = !projectId
  const objects = objectList ? runObjects(rows, r => keep(r) && matchesRun(r, { ...filters, project: '' })) : []
  const allObjects = objects.reduce((n, o) => n + o.count, 0)
  const chosen = runSlots(chosenRows)
  const inRange = chosen.length >= MIN_COMPARE && chosen.length <= MAX_COMPARE
  const check = useRead<Comparison>(inRange ? compareUrl(chosen) : undefined)
  const toggle = (k: string) => {
    const next = keys.includes(k) ? keys.filter(x => x !== k) : [...keys, k]
    setPicked(next)
    if (!next.length) setSameBasis(false)
  }
  const allCols = runColumns(keys, toggle, { full: keys.length >= MAX_COMPARE, basisNote: r => rowBasisNote(gapsOf(r)) })
  // Without the Project column the start time names the row.
  const cols = objectList && filters.project ? allCols.filter(c => c.id !== 'project').map(c => (c.id === 'started' ? { ...c, rowHeader: true } : c)) : allCols
  // Clear selection unmounts itself: focus goes to the Run count first, as it does when the last chip is removed.
  const focusCount = () => count.current?.focus()
  const clear = () => { focusCount(); setPicked([]); setSameBasis(false) }
  const href = (r: HistoryRun) => routeHref({ view: 'run', id: r.project.id, run: r.id })
  const empty = emptyRunMessage(language, { total: rows.length, inTab: inTab.length, projectId, lane, tabLane: filters.lane })
  return <div className="pg run-history">
    <PageHead icon={projectId ? 'versions' : 'runs'} micro={projectId ? 'VERSIONS' : 'RUN HISTORY'} title={uiText(projectId ? 'Strategy versions' : 'Run history')} lede={uiText(projectId ? 'Portfolio Runs in this Project over time. Select two to four to check their evaluation baseline before comparing.' : 'Every immutable Run across objects and lanes. Select two to four Runs with the same evaluation baseline.')} />
    {history.loading && <p role="status">{uiText('Loading…')}</p>}
    {history.error && <p role="alert">{uiText('Could not load Run history.')} {history.error}</p>}
    {!lane && <RunLaneTabs tabs={tabs} lane={filters.lane} onSelect={l => setFilters({ ...filters, lane: l })} />}
    <div className={objectList ? 'run-split' : undefined}>
    {objectList && <RunObjectList objects={objects} total={allObjects} selected={filters.project} onSelect={project => setFilters({ ...filters, project })} />}
    <div className="run-panel" {...(lane ? {} : { role: 'tabpanel', id: `panel-${tabId}`, 'aria-labelledby': `tab-${tabId}` })}>
      <RunFilters rows={rows} value={filters} onChange={setFilters} laneTabs={!lane} objectList={objectList} />
      <div className="run-bar">
        <p className="small muted run-count" ref={count} tabIndex={-1}>{uiTemplate('{0} of {1} Runs', [shown.length, inTab.length])}</p>
        <CompareSelection count={chosen.length} decision={check?.data} error={check?.error} hint={basisHint(chosenRows)} onCompare={go} />
        {keys.length > 0 && <button className="btn" onClick={clear}>{uiText('Clear selection')}</button>}
      </div>
      <SelectedRuns runs={chosenRows} onRemove={toggle} onEmptied={focusCount} sameBasis={sameBasis} onSameBasis={setSameBasis} />
      {!history.loading && !history.error && !shown.length && <Empty kind="message">{empty}</Empty>}
      {shown.length > 0 && <DataTable rows={shown} cols={cols} rowKey={runKey} href={href} go={go} className="lib-tbl--runs" edge={runEdge} dayOf={r => dayOf(r.startedAt)} initial={{ id: 'started', dir: -1 }} caption={uiText(projectId ? 'Portfolio Runs in this Project' : 'Runs across all Projects')} selected={r => keys.includes(runKey(r))} />}
    </div>
    </div>
    {history.warnings && <details className="small muted"><summary>{uiText('Workspace diagnostics; verified Runs remain listed.')}</summary><p>{uiValue(history.warnings)}</p></details>}
  </div>
}
