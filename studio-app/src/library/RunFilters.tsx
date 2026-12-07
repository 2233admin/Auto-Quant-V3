import { translate, uiText, useLanguage } from '../i18n'
import { TabList } from '../components/workbench/Tabs'
import { assetClassLabel } from './factorFacets'
import type { HistoryRun } from './runHistoryApi'
import { Field, uniq } from './parts'

export type Filters = { q: string; object: string; lane: string; assetClass: string; verdict: string; project: string; from: string; to: string }
export const emptyFilters: Filters = { q: '', object: '', lane: '', assetClass: '', verdict: '', project: '', from: '', to: '' }

export function matchesRun(r: HistoryRun, f: Filters): boolean {
  const text = `${r.id} ${r.studyId} ${r.primaryMetric} ${r.subject} ${r.project.name} ${r.sourceHash}`.toLowerCase()
  const pairs = [[f.object, r.objectKind], [f.lane, r.lane], [f.assetClass, r.assetClass ?? ''], [f.verdict, r.verdict], [f.project, r.project.id]]
  if (pairs.some(([filter, value]) => filter && filter !== value)) return false
  const day = r.startedAt.slice(0, 10)
  if (f.from && day < f.from) return false
  if (f.to && day > f.to) return false
  return text.includes(f.q.toLowerCase())
}

/** Core's lane order (`autoquant/run_compare.py` LANES); a custom analysis lane, named by its objective, follows by name. */
export const LANE_ORDER = ['Factor', 'Portfolio', 'RL policy', 'Book Risk', 'Event Study', 'Path Stress', 'Allocation']
const laneRank = (lane: string) => (LANE_ORDER.includes(lane) ? LANE_ORDER.indexOf(lane) : LANE_ORDER.length)
export const orderedLanes = (lanes: string[]) => [...new Set(lanes)].sort((a, b) => laneRank(a) - laneRank(b) || a.localeCompare(b))

export type LaneTab = { lane: string; count: number }
/**
 * One tab for every Run, then one per lane present (plus the selected lane, so it never vanishes under the user). Each
 * count is the Runs that tab would list under every other active filter.
 */
export function laneTabs(rows: HistoryRun[], f: Filters, keep: (r: HistoryRun) => boolean = () => true): LaneTab[] {
  const count = (lane: string) => rows.filter(r => keep(r) && matchesRun(r, { ...f, lane })).length
  return [{ lane: '', count: count('') }, ...orderedLanes([...rows.map(r => r.lane), ...(f.lane ? [f.lane] : [])]).map(lane => ({ lane, count: count(lane) }))]
}
export const laneTabId = (tabs: LaneTab[], lane: string) => (lane ? `runs-lane-${tabs.findIndex(t => t.lane === lane)}` : 'runs-all')

/** Run kind tabs (arrows, Home and End move between them); the selected tab is the lane filter. */
export function RunLaneTabs({ tabs, lane, onSelect }: { tabs: LaneTab[]; lane: string; onSelect: (lane: string) => void }) {
  const language = useLanguage()
  const byId = new Map(tabs.map(t => [laneTabId(tabs, t.lane), t.lane]))
  return <div className="run-tabs">
    <TabList label={translate(language, 'Run kind', '运行类型')} active={laneTabId(tabs, lane)} onSelect={id => onSelect(byId.get(id) ?? '')}
      tabs={tabs.map(t => ({ id: laneTabId(tabs, t.lane), label: t.lane ? uiText(t.lane) : uiText('All Runs'), badge: String(t.count) }))} />
  </div>
}

/** What Clear filters leaves: nothing, or only the lane when the tabs own it. */
export const clearedFilters = (f: Filters, keepLane: boolean, keepProject = false): Filters => ({ ...emptyFilters, ...(keepLane ? { lane: f.lane } : {}), ...(keepProject ? { project: f.project } : {}) })

/**
 * With `laneTabs` the tabs own the lane: the Lane select is not repeated and Clear filters keeps the selected tab. The
 * Asset class lists the published classes plus the active filter, and is omitted when neither exists. With `objectList`
 * the object list beside the table owns the Project the same way, and names each object's kind, so neither select is repeated.
 */
export function RunFilters({ rows, value: f, onChange, laneTabs = false, objectList = false }: { rows: HistoryRun[]; value: Filters; onChange: (f: Filters) => void; laneTabs?: boolean; objectList?: boolean }) {
  const language = useLanguage()
  const set = (key: keyof Filters, value: string) => onChange({ ...f, [key]: value })
  const classes = rows.flatMap(r => r.assetClass ? [r.assetClass] : [])
  if (f.assetClass) classes.push(f.assetClass)
  const selects = [
    { key: 'object' as const, label: 'Object kind', all: 'All objects', values: uniq(rows.map(r => r.objectKind)) },
    { key: 'lane' as const, label: 'Lane', all: 'All lanes', values: uniq(rows.map(r => r.lane)) },
    { key: 'assetClass' as const, label: 'Asset class', all: 'All asset classes', values: uniq(classes) },
    { key: 'verdict' as const, label: 'Session decision', all: 'All decisions', values: uniq(rows.map(r => r.verdict)) },
    { key: 'project' as const, label: 'Project', all: 'All Projects', values: uniq(rows.map(r => r.project.id)) },
  ].filter(s => !(laneTabs && s.key === 'lane') && !(objectList && (s.key === 'project' || s.key === 'object')) && !(s.key === 'assetClass' && !s.values.length))
  const cleared = clearedFilters(f, laneTabs, objectList)
  return <div className="lib-filters">
    <Field label={uiText('Search')}><input aria-label={uiText('Search')} type="search" value={f.q} onChange={e => set('q', e.target.value)} placeholder={uiText('Run, Study, metric')} /></Field>
    {selects.map(s => <Field key={s.key} label={uiText(s.label)}><select aria-label={uiText(s.label)} value={f[s.key]} onChange={e => set(s.key, e.target.value)}>
      <option value="">{uiText(s.all)}</option>{s.values.map(v => <option key={v} value={v}>{s.key === 'assetClass' ? assetClassLabel(v, language) : s.key === 'project' ? rows.find(r => r.project.id === v)?.project.name : uiText(v)}</option>)}
    </select></Field>)}
    <Field label={uiText('From (UTC)')} visible><input type="date" value={f.from} onChange={e => set('from', e.target.value)} /></Field>
    <Field label={uiText('To (UTC)')} visible><input type="date" value={f.to} onChange={e => set('to', e.target.value)} /></Field>
    {(Object.keys(f) as (keyof Filters)[]).some(k => f[k] !== cleared[k]) && <button className="btn" onClick={() => onChange(cleared)}>{uiText('Clear filters')}</button>}
  </div>
}
