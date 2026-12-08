import { Button, DateRange, Select } from '../components/ui'
import { uiText, useLanguage } from '../i18n'
import { SegmentedToggle } from '../components/workbench/SegmentedToggle'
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

/** The object kinds the list pane segments by (Core's `objectKind`); analysis Runs appear under All only. */
export const KIND_OPTIONS = [{ id: '', label: 'All' }, { id: 'strategy', label: 'Strategy' }, { id: 'factor', label: 'Factor' }] as const
export type RunKind = (typeof KIND_OPTIONS)[number]['id']
/** The kind word an empty table names ("No Factor Run …"). */
export const kindWord = (kind: string) => KIND_OPTIONS.find(o => o.id === kind && o.id)?.label

/** All / Strategy / Factor at the top of the object list; the selected option is the object-kind filter. */
export function RunKindSegment({ kind, onSelect }: { kind: string; onSelect: (kind: RunKind) => void }) {
  const value = KIND_OPTIONS.find(o => o.id === kind)?.id ?? ''
  return <div className="run-kinds"><SegmentedToggle label={uiText('Object kind')} options={KIND_OPTIONS} value={value} onChange={onSelect} /></div>
}

/** What Clear filters leaves: nothing, or the lane a page fixes, or the object and its kind the object list owns. */
export const clearedFilters = (f: Filters, keepLane: boolean, keepProject = false): Filters => ({ ...emptyFilters, ...(keepLane ? { lane: f.lane } : {}), ...(keepProject ? { project: f.project, object: f.object } : {}) })

/** How many filters inside the Filter panel are set; the object, its kind and a fixed lane are owned elsewhere. */
export const activeFilterCount = (f: Filters, keepLane: boolean, objectList: boolean) => {
  const cleared = clearedFilters(f, keepLane, objectList)
  return (Object.keys(f) as (keyof Filters)[]).filter(k => f[k] !== cleared[k]).length
}

/**
 * With `laneTabs` the lane is owned outside: the Lane select is not repeated and Clear filters keeps it. The Asset class
 * lists the published classes plus the active filter, and is omitted when neither exists. With `objectList` the object
 * list beside the table owns the Project and its kind segment the object kind, so neither select is repeated.
 */
export function RunFilters({ rows, value: f, onChange, laneTabs = false, objectList = false }: { rows: HistoryRun[]; value: Filters; onChange: (f: Filters) => void; laneTabs?: boolean; objectList?: boolean }) {
  const language = useLanguage()
  const set = (key: keyof Filters, value: string) => onChange({ ...f, [key]: value })
  const classes = rows.flatMap(r => r.assetClass ? [r.assetClass] : [])
  if (f.assetClass) classes.push(f.assetClass)
  const selects = [
    { key: 'object' as const, label: 'Object kind', all: 'All objects', values: uniq(rows.map(r => r.objectKind)) },
    { key: 'lane' as const, label: 'Lane', all: 'All lanes', values: orderedLanes(rows.map(r => r.lane)) },
    { key: 'assetClass' as const, label: 'Asset class', all: 'All asset classes', values: uniq(classes) },
    { key: 'verdict' as const, label: 'Run outcome', all: 'All outcomes', values: uniq(rows.map(r => r.verdict)) },
    { key: 'project' as const, label: 'Project', all: 'All Projects', values: uniq(rows.map(r => r.project.id)) },
  ].filter(s => !(laneTabs && s.key === 'lane') && !(objectList && (s.key === 'project' || s.key === 'object')) && !(s.key === 'assetClass' && !s.values.length))
  const cleared = clearedFilters(f, laneTabs, objectList)
  return <div className="lib-filters">
    <Field label={uiText('Search')}><input aria-label={uiText('Search')} type="search" value={f.q} onChange={e => set('q', e.target.value)} placeholder={uiText('Run, Study, metric')} /></Field>
    {selects.map(s => <Field key={s.key} label={uiText(s.label)}>
      <Select aria-label={uiText(s.label)} value={f[s.key]} onChange={value => set(s.key, value)} options={[
        { value: '', label: uiText(s.all) },
        ...s.values.map(v => ({ value: v, label: s.key === 'assetClass' ? assetClassLabel(v, language) : s.key === 'project' ? rows.find(r => r.project.id === v)?.project.name ?? v : uiText(v) })),
      ]} />
    </Field>)}
    <DateRange start={{ 'aria-label': uiText('From (UTC)'), title: uiText('From (UTC)'), value: f.from, onChange: e => set('from', e.target.value) }}
      end={{ 'aria-label': uiText('To (UTC)'), title: uiText('To (UTC)'), value: f.to, onChange: e => set('to', e.target.value) }} note={<span translate="no">UTC</span>} />
    {(Object.keys(f) as (keyof Filters)[]).some(k => f[k] !== cleared[k]) && <Button onClick={() => onChange(cleared)}>{uiText('Clear filters')}</Button>}
  </div>
}
