import { useEffect, useRef, useState, type RefObject } from 'react'
import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import type { WorkspaceSummary } from '../api'
import { routeHref } from '../route'
import { when } from '../format'
import { DataTable, type Col } from './DataTable'
import { Empty, PageHead } from './parts'
import { dayOf } from './data'
import { activeFilterCount, emptyFilters, kindWord, matchesRun, RunFilters, RunKindSegment, type Filters, type RunKind } from './RunFilters'
import { compareUrl, MAX_COMPARE, MIN_COMPARE, runKey, useHistory, useRead, type Comparison, type HistoryRun } from './runHistoryApi'
import { OPTIONAL_RUN_COLUMNS, PICK_LIMIT_ID, pickLimitText, publishesTurnover, runColumns, runEdge } from './runColumns'
import { assetClassLabel } from './factorFacets'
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
    <button className="abtn abtn--primary" disabled={!href || decision?.status !== 'comparable'} title={inRange ? undefined : reason} aria-describedby="compare-reason" onClick={() => href && onCompare(href)}>{inRange ? uiTemplate('Compare {0} Runs', [count]) : uiText('Compare Runs')}</button>
    <span id="compare-reason" role="status" className={inRange ? "small muted" : "sr-only"}>{reason}{hint && !decision && <> <span className="run-basis-hint">{hint}</span></>}</span>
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

/** `assetClasses` and `intervals`: the distinct values the object's Runs record, newest Run first; absent where none does. */
export type RunObject = { id: string; name: string; kind: string; count: number; latestAt: string; assetClasses?: string[]; intervals?: string[] }
const distinct = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))]
/** Every Project that has a Run, newest Run first; `count` is the Runs the table would list for it under the other filters. */
export function runObjects(rows: HistoryRun[], counted: (r: HistoryRun) => boolean): RunObject[] {
  const latest = new Map<string, HistoryRun>()
  for (const r of rows) { const seen = latest.get(r.project.id); if (!seen || r.startedAt > seen.startedAt) latest.set(r.project.id, r) }
  return [...latest.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(r => {
    const own = rows.filter(x => x.project.id === r.project.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    return { id: r.project.id, name: r.project.name, kind: r.objectKind, count: own.filter(counted).length, latestAt: r.startedAt, assetClasses: distinct(own.map(x => x.assetClass)), intervals: distinct(own.map(x => x.baseInterval)) }
  })
}

/** The card's market and base-interval tags, as the Runs record them; nothing when none does. */
function RunObjectTags({ object }: { object: RunObject }) {
  const language = useLanguage()
  const classes = object.assetClasses ?? [], intervals = object.intervals ?? []
  if (!classes.length && !intervals.length) return null
  return <span className="run-object-tags">
    {classes.map(c => <span key={`c-${c}`} className="run-object-tag" data-tag="asset-class">{assetClassLabel(c, language)}</span>)}
    {intervals.map(i => <span key={`i-${i}`} className="run-object-tag mono" data-tag="interval" title={uiTemplate('Base interval {0}', [i])} translate="no">{i}</span>)}
  </span>
}

/** Objects whose name contains the query, case-insensitively; an empty query keeps them all. */
export const searchObjects = (objects: RunObject[], query: string) => {
  const needle = query.trim().toLowerCase()
  return needle ? objects.filter(o => o.name.toLowerCase().includes(needle)) : objects
}

/**
 * The list pane: the kind segment, a name search, the count, then "All objects" and one card per object (name, kind,
 * Runs, last Run time). Choosing one lists its Runs in the table; the selected card is filled.
 */
export function RunObjectList({ objects, total, selected, onSelect, kind, onKind, query, onQuery, loading = false }: { loading?: boolean; objects: RunObject[]; total: number; selected: string; onSelect: (project: string) => void; kind: string; onKind: (kind: RunKind) => void; query: string; onQuery: (query: string) => void }) {
  const language = useLanguage()
  const listed = searchObjects(objects, query)
  return <nav className="run-objects" aria-label={translate(language, 'Objects', '对象')}>
    <RunKindSegment kind={kind} onSelect={onKind} />
    <input className="run-object-search" type="search" aria-label={uiText('Search objects')} placeholder={uiText('Search name')} value={query} onChange={e => onQuery(e.target.value)} />
    {/* While the history loads, counts of zero read as "no data": say it is loading instead. */}
    <p className="small muted run-object-count">{loading ? uiText('Loading…') : uiTemplate('{0} objects', [listed.length])}</p>
    <ul>
      <li><button type="button" aria-current={selected ? undefined : 'true'} onClick={() => onSelect('')}><span className="run-object-name">{uiText('All objects')}</span><span className="run-object-meta">{loading ? '…' : uiTemplate('{0} Runs', [total])}</span></button></li>
      {listed.map(o => <li key={o.id}><button type="button" aria-current={selected === o.id ? 'true' : undefined} title={o.name} onClick={() => onSelect(o.id)}>
        <span className="run-object-name" translate="no">{o.name}</span>
        <span className="run-object-meta"><span className="run-object-kind">{uiText(o.kind)}</span> · {uiTemplate('{0} Runs', [o.count])}</span>
        <span className="run-object-time mono">{when(o.latestAt)}</span>
        <RunObjectTags object={o} />
      </button></li>)}
    </ul>
  </nav>
}

/** Optional table columns, by id, each a checkbox; the closed chooser takes no row space. */
function ColumnChooser({ cols, ids, shown, onChange }: { cols: Col<HistoryRun>[]; ids: readonly string[]; shown: readonly string[]; onChange: (shown: string[]) => void }) {
  return <details className="lib-more run-columns">
    <summary>{uiText('Columns')}{shown.length > 0 && <span className="mono"> {shown.length}</span>}</summary>
    <div className="lib-more-panel" role="group" aria-label={uiText('Columns')}>
      {ids.map(id => <label key={id} className="small"><input type="checkbox" checked={shown.includes(id)} onChange={e => onChange(e.target.checked ? [...shown, id] : shown.filter(x => x !== id))} /> {cols.find(c => c.id === id)?.label}</label>)}
    </div>
  </details>
}

export type HistoryState = { rows: HistoryRun[]; loading: boolean; error?: string; warnings?: string; retry?: () => void }
/**
 * Where the page starts: tests render it in a given filter and selection state. `object` is the chosen object (''
 * for every object); without it the first object in the list is chosen. `filters.project` is read as `object`.
 */
export type RunHistoryInitial = { filters?: Filters; picked?: string[]; object?: string; columns?: string[] }

export function RunHistory({ workspace, go, projectId, lane, revision }: { workspace: WorkspaceSummary | null; go: (href: string) => void; projectId?: string; lane?: string; revision?: string }) {
  const history = useHistory(revision ?? workspace?.generatedAt ?? '')
  return <RunHistoryView history={history} go={go} projectId={projectId} lane={lane} />
}

/**
 * Master-detail: on the Workspace page the object list (kind segment, search, object cards) sits beside the selected
 * object's Runs, the first object chosen by default. The filters fold behind one Filter button; Compare stays in view.
 */
export function RunHistoryView({ history, go, projectId, lane, initial }: { history: HistoryState; go: (href: string) => void; projectId?: string; lane?: string; initial?: RunHistoryInitial }) {
  const language = useLanguage()
  const [filters, setFilters] = useState(() => ({ ...(initial?.filters ?? emptyFilters), project: '' }))
  // null: the first object of the list; '': every object.
  const [object, setObject] = useState<string | null>(initial?.object ?? (initial?.filters?.project || null))
  const [objectQuery, setObjectQuery] = useState('')
  const [extra, setExtra] = useState<readonly string[]>(initial?.columns ?? [])
  const [picked, setPicked] = useState<string[]>(initial?.picked ?? [])
  const [sameBasis, setSameBasis] = useState(false)
  const count = useRef<HTMLParagraphElement>(null)
  const objectList = !projectId
  const active = activeFilterCount(filters, false, objectList)
  const [filtersOpen, setFiltersOpen] = useState(active > 0)
  const rows = scopedRuns(history.rows, projectId, lane)
  const chosenRows = picked.map(k => rows.find(r => runKey(r) === k)).filter((r): r is HistoryRun => !!r)
  // Only picks still in the rows count: a Run that left after a reload drops out of the letters, the list and the next toggle.
  const keys = chosenRows.map(runKey)
  const reference = chosenRows[0]
  const gapsOf = (r: HistoryRun) => (reference && r !== reference ? basisGaps(reference, r) : [])
  const keep = keepOnBasis(reference, keys, sameBasis)
  // The object list replaces the Project filter on the Workspace page; a Project's own page is already one object.
  const inKind = rows.filter(r => !filters.object || r.objectKind === filters.object)
  const objects = objectList ? runObjects(inKind, r => keep(r) && matchesRun(r, filters)) : []
  const selected = !objectList || object === '' ? '' : object !== null && objects.some(o => o.id === object) ? object : objects[0]?.id ?? ''
  const selectedObject = objects.find(o => o.id === selected)
  const allObjects = objects.reduce((n, o) => n + o.count, 0)
  const scope = selected ? inKind.filter(r => r.project.id === selected) : inKind
  const shown = rows.filter(r => keep(r) && matchesRun(r, { ...filters, project: selected }))
  const chosen = runSlots(chosenRows)
  const inRange = chosen.length >= MIN_COMPARE && chosen.length <= MAX_COMPARE
  const check = useRead<Comparison>(inRange ? compareUrl(chosen) : undefined)
  const toggle = (k: string) => {
    const next = keys.includes(k) ? keys.filter(x => x !== k) : [...keys, k]
    setPicked(next)
    if (!next.length) setSameBasis(false)
  }
  const allCols = runColumns(keys, toggle, { full: keys.length >= MAX_COMPARE, basisNote: r => rowBasisNote(gapsOf(r)) })
  const optional: readonly string[] = OPTIONAL_RUN_COLUMNS
  // The end time is listed only once some Run publishes one; older Cores publish none.
  const ended = rows.some(r => r.endedAt)
  const turnover = publishesTurnover(rows)
  // One object's Runs need no Project column: the window then names the row.
  const panel = useRef<HTMLDivElement>(null)
  const dropped = droppedForWidth(usePaneWidth(panel))
  const cols = allCols.filter(c => (!optional.includes(c.id) || extra.includes(c.id)) && (c.id !== 'ended' || ended) && (c.id !== 'turnover' || turnover) && (!dropped.has(c.id) || extra.includes(c.id)))
    .flatMap(c => (selected && c.id === 'project' ? [] : selected && c.id === 'window' ? [{ ...c, rowHeader: true }] : [c]))
  // Clear selection unmounts itself: focus goes to the Run count first, as it does when the last chip is removed.
  const focusCount = () => count.current?.focus()
  const clear = () => { focusCount(); setPicked([]); setSameBasis(false) }
  const href = (r: HistoryRun) => routeHref({ view: 'run', id: r.project.id, run: r.id })
  const empty = emptyRunMessage(language, { total: rows.length, inTab: scope.length, projectId, lane, tabLane: kindWord(filters.object) })
  const lede = selectedObject ? <><span translate="no">{selectedObject.name}</span> · {uiTemplate('{0} Runs', [selectedObject.count])}</> : undefined
  return <div className="pg run-history">
    <PageHead icon={projectId ? 'versions' : 'runs'} micro={projectId ? 'VERSIONS' : 'RUN HISTORY'} title={uiText(projectId ? 'Strategy versions' : 'Run history')} lede={lede} />
    {history.loading && <p role="status" className="small muted run-loading">{uiText('Loading Runs…')}</p>}
    {history.error && <p role="alert" className="run-load-error">{uiText('Could not load Run history.')} {history.error}{history.retry && <> <button type="button" className="abtn abtn--quiet" onClick={history.retry}>{uiText('Retry')}</button></>}</p>}
    <div className={objectList ? 'run-split' : undefined}>
    {objectList && <RunObjectList loading={history.loading} objects={objects} total={allObjects} selected={selected} onSelect={setObject} kind={filters.object} onKind={kind => setFilters({ ...filters, object: kind })} query={objectQuery} onQuery={setObjectQuery} />}
    <div className="run-panel" ref={panel}>
      <div className="run-bar">
        <button type="button" className="abtn abtn--quiet run-filter-toggle" aria-expanded={filtersOpen} aria-controls="run-filters" onClick={() => setFiltersOpen(!filtersOpen)}>{uiText('Filter')}{active > 0 && <span className="mono run-filter-count">{active}</span>}</button>
        <p className="small muted run-count" ref={count} tabIndex={-1}>{history.loading ? uiText('Loading…') : uiTemplate('{0} of {1} Runs', [shown.length, scope.length])}</p>
        <CompareSelection count={chosen.length} decision={check?.data} error={check?.error} hint={basisHint(chosenRows)} onCompare={go} />
        {keys.length > 0 && <button className="btn" onClick={clear}>{uiText('Clear selection')}</button>}
        <ColumnChooser cols={allCols} ids={chooserColumns(dropped, allCols.filter(c => (c.id !== 'ended' || ended) && (c.id !== 'turnover' || turnover)).map(c => c.id))} shown={extra} onChange={setExtra} />
      </div>
      <div id="run-filters" className="run-filters" hidden={!filtersOpen}><RunFilters rows={rows} value={filters} onChange={setFilters} objectList={objectList} /></div>
      <SelectedRuns runs={chosenRows} onRemove={toggle} onEmptied={focusCount} sameBasis={sameBasis} onSameBasis={setSameBasis} />
      {!history.loading && !history.error && !shown.length && <Empty kind="message">{empty}</Empty>}
      {shown.length > 0 && <DataTable rows={shown} cols={cols} sortCols={allCols} rowKey={runKey} href={href} go={go} className="lib-tbl--runs" edge={runEdge} dayOf={r => dayOf(r.startedAt)} initial={{ id: 'started', dir: -1 }} caption={uiText(projectId ? 'Portfolio Runs in this Project' : selected ? 'Runs of the selected object' : 'Runs across all Projects')} selected={r => keys.includes(runKey(r))} />}
    </div>
    </div>
    {history.warnings && <details className="small muted"><summary>{uiText('Workspace diagnostics')}</summary><p>{uiValue(history.warnings)}</p></details>}
  </div>
}

/**
 * Columns that give way when the table pane is narrow, lowest priority first. The window, return, drawdown, status and
 * validation metric always stay; a column the reader added through Columns is never dropped. `null` (not measured, as
 * in a static render) drops nothing.
 */
/**
 * The Columns chooser offers the optional columns plus every column the pane width hid, so a reader can bring back any
 * column the table dropped for them. `available` lists the ids the table could show here (hidden ones included), so a
 * column this history never publishes (no turnover, no end time) is not offered.
 */
export function chooserColumns(dropped: ReadonlySet<string>, available: readonly string[]): string[] {
  const optional: readonly string[] = OPTIONAL_RUN_COLUMNS
  return [...optional, ...[...dropped].filter(id => !optional.includes(id) && available.includes(id))]
}

export function droppedForWidth(width: number | null): ReadonlySet<string> {
  if (width === null) return new Set()
  const drop: string[] = []
  if (width < 820) drop.push('run', 'started', 'ended', 'duration')
  if (width < 760) drop.push('curve')
  if (width < 700) drop.push('turnover', 'dataset')
  if (width < 560) drop.push('sharpe')
  return new Set(drop)
}

function usePaneWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}
