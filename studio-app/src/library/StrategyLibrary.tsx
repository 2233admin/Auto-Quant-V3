import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { useMemo, useState } from 'react'
import type { WorkspaceSummary } from '../api'
import { BuildStrategyAction } from '../actions/BuildStrategyAction'
import { routeHref } from '../route'
import { Contour } from '../design/marks'
import { GroupMean, labels, LibraryFilter, LibraryRow, LibraryTable, LibraryTitle, LibraryViewControls, strategyMetricLine, type LibraryColumn, type LibrarySection, groupRows, meanOf, nextSort, sortRows, useLibraryView, type Sort } from './LibraryCards'
import { assetClassLabel, assetClassOfRequest, assetClassOptions } from './factorFacets'
import { facetRows } from './libraryView'
import { entryKey, factorEntries, strategyEntries, type StrategyEntry } from './lanes'
const FILTERS = ['All', 'Tuned', 'Backtested', 'Defined']
const TRADES: LibraryColumn = { label: 'Validation trades', className: 'r', sortKey: 'trades' }
/** The list columns; the trades column only when some strategy publishes `trades`. */
export const strategyColumns = (trades: boolean): LibraryColumn[] => [
  { label: 'Name', sortKey: 'name' }, { label: 'Status' },
  { label: 'Net return', className: 'r', metric: 'netTotalReturn', sortKey: 'return' },
  { label: 'Net Sharpe', className: 'r', metric: 'netSharpe', sortKey: 'sharpe' }, { label: 'Max drawdown', className: 'r', metric: 'maxDrawdown', sortKey: 'drawdown' },
  ...(trades ? [TRADES] : []),
  { label: 'Growth curve', className: 'end' }, { label: 'Last updated', className: 'end', sortKey: 'updated' },
]
const DEFAULT_SORT: Sort = { key: 'updated', dir: -1 }
const SORTERS: Record<string, (e: StrategyEntry) => string | number | null | undefined> = {
  name: e => e.project.name, return: e => e.strategy.net?.totalReturn, sharpe: e => e.strategy.net?.sharpe, drawdown: e => e.strategy.net?.maximumDrawdown, updated: e => e.strategy.updatedAt,
  trades: e => e.strategy.trades,
}
/** The declared asset class of a strategy card's bound Research Request (its `request`). */
export const strategyClassOf = (e: StrategyEntry) => assetClassOfRequest(e.strategy.request ?? null)
/** Some strategy publishes its validation trade count (a published zero counts). */
export const publishesTrades = (rows: readonly StrategyEntry[]) => rows.some(e => e.strategy.trades !== undefined)
export const tradesText = (e: StrategyEntry) => { const n = e.strategy.trades; return typeof n === 'number' ? String(n) : '—' }
/** The strategy workbench of one Portfolio Study. */
const strategyHref = ({ project, strategy }: StrategyEntry) => routeHref({ view: 'strategy', id: project.id, study: strategy.studyId })

export type StrategySelection = { query: string; status: string; assetClass: string }
/**
 * Rows for one selection and each facet's counts (status, asset class). The asset-class tabs exist only when some
 * strategy declares a class; a selected class that is no longer a tab does not filter.
 */
export function selectStrategies(rows: readonly StrategyEntry[], selection: StrategySelection) {
  const classOptions = assetClassOptions(rows, strategyClassOf)
  const assetClass = classOptions.includes(selection.assetClass) ? selection.assetClass : 'All'
  const query = selection.query.toLowerCase()
  const matching = rows.filter(e => [e.project.name, e.project.description].join(' ').toLowerCase().includes(query))
  const facets = facetRows(matching, [
    { options: FILTERS, selected: selection.status, of: e => e.strategy.state },
    { options: classOptions, selected: assetClass, of: strategyClassOf },
  ])
  return { shown: facets.shown, statusCounts: facets.counts[0], classCounts: facets.counts[1], classOptions, assetClass }
}
const GROUPS = FILTERS.filter(f => f !== 'All')
/** The Study a row is, named only when its Project has more than one Portfolio Study; nothing otherwise. */
const studyTag = ({ project, strategy }: StrategyEntry) => (project.library?.strategies.length ?? 0) > 1
  ? <span className="factor-card-kind" data-tag="study" title={strategy.studyId} translate="no">{strategy.studyName || strategy.studyId}</span>
  : undefined
const pct = (v: number | null | undefined) => v == null ? '—' : `${(v * 100).toFixed(2)}%`
const meanReturnPct = (rows: StrategyEntry[]) => { const m = meanOf(rows.map(e => e.strategy.net?.totalReturn)); return m == null ? null : m * 100 }

export function StrategyLibrary({ workspace, go }: { workspace: WorkspaceSummary | null; go: (href: string) => void }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const view = useLibraryView()
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('All'), [sort, setSort] = useState<Sort>(DEFAULT_SORT), [assetClass, setAssetClass] = useState('All')
  const rows = useMemo(() => strategyEntries(workspace?.projects ?? []), [workspace])
  const factors = factorEntries(workspace?.projects ?? [])
  const [source, setSource] = useState('')
  const selected = factors.find(e => entryKey(e.project.id, e.factor.studyId) === source)
  const selection = useMemo(() => selectStrategies(rows, { query, status: filter, assetClass }), [rows, query, filter, assetClass])
  const shown = useMemo(() => sortRows(selection.shown, sort, SORTERS[sort.key] ?? SORTERS.updated), [selection, sort])
  const trades = publishesTrades(rows)
  const filtered = filter !== 'All' || selection.assetClass !== 'All' || query !== '' || sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir
  const reset = () => { setFilter("All"); setAssetClass('All'); setQuery(""); setSort(DEFAULT_SORT) }
  const classTabs = selection.classOptions.length > 0
  const row = (e: StrategyEntry) => { const { project: p, strategy: s } = e; return <LibraryRow strategy key={entryKey(p.id, s.studyId)} name={p.name} description={p.description} tags={studyTag(e)} badge={s.state} metric={strategyMetricLine(s)} headline={s.net ? { value: s.net.totalReturn == null ? null : s.net.totalReturn * 100, digits: 2, unit: "%", label: "Net return" } : undefined} secondary={s.net ? undefined : uiText("No Portfolio Run metrics yet")} numbers={[s.net?.sharpe == null ? '—' : s.net.sharpe.toFixed(2), pct(s.net?.maximumDrawdown), ...(trades ? [tradesText(e)] : [])]} points={s.points} updated={s.updatedAt} href={strategyHref(e)} go={go} /> }
  const sections: LibrarySection[] = view.grouped
    ? groupRows(shown, GROUPS, e => e.strategy.state).filter(g => g.rows.length || filter === 'All').map(g => ({ id: g.id, heading: { label: language === 'zh' ? labels[g.id] ?? g.id : g.id, count: g.rows.length, summary: <GroupMean label={uiText("Mean net return")} value={meanReturnPct(g.rows)} digits={2} unit="%" /> }, rows: g.rows.map(row) }))
    : [{ id: 'all', rows: shown.map(row) }]
  return <div className="pg object-library strategies-library"><LibraryTitle strategy count={rows.length} /><div className="library-toolbar" data-measure="toolbar">
    {classTabs && <LibraryFilter label={uiText('Asset class')} options={selection.classOptions} counts={selection.classCounts} selected={selection.assetClass} onSelect={setAssetClass} display={c => assetClassLabel(c, language)} onReset={filtered ? reset : undefined} />}
    <LibraryFilter options={FILTERS} counts={selection.statusCounts} selected={filter} onSelect={setFilter} label={uiText("Status")} onReset={filtered && !classTabs ? reset : undefined} />
    <LibraryViewControls density={view.density} onDensity={view.setDensity} grouped={view.grouped} onGrouped={view.setGrouped} />
    <input data-measure="search" aria-label={t('Search strategies', '搜索策略')} type="search" placeholder={t('Search name or question', '搜索名称或问题')} value={query} onChange={e => setQuery(e.target.value)} />
  </div>
    <LibraryTable kind="strategy" columns={strategyColumns(trades)} sections={sections} sort={sort} onSort={key => setSort(nextSort(sort, key))} density={view.density} fadeKey={`${filter}|${selection.assetClass}|${view.grouped}`} footer={shown.length ? uiTemplate("Strategies shown: {0}", [shown.length]) : uiText('No evidence in this Project')} />
    <aside className="library-unavailable strategy-build"><label>{uiText('Source factor')} <select aria-label={uiText('Source factor')} value={source} onChange={e => setSource(e.target.value)}><option value="">{uiText('Select a source factor')}</option>{factors.map(e => <option key={entryKey(e.project.id, e.factor.studyId)} value={entryKey(e.project.id, e.factor.studyId)}>{e.project.library!.factors.length > 1 ? `${e.project.name} · ${e.factor.studyName || e.factor.studyId}` : e.project.name}</option>)}</select></label>
      {selected ? <BuildStrategyAction key={source} projectId={selected.project.id} route={selected.factor.buildStrategy} /> : <button type="button" className="abtn" disabled title={uiText('Select a source factor')}>{uiText('Build strategy')}</button>}
    </aside>
    <Contour className="library-topo" width={1200} height={640} seed={23} opacity={0.05} />
  </div>
}
