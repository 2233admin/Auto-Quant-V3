import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { useMemo, useState } from 'react'
import type { ProjectSummary, WorkspaceSummary } from '../api'
import { BuildStrategyAction } from '../actions/BuildStrategyAction'
import { routeHref } from '../route'
import { Contour } from '../design/marks'
import { GroupMean, labels, LibraryFilter, LibraryRow, LibraryTable, LibraryTitle, LibraryViewControls, strategyMetricLine, type LibraryColumn, type LibrarySection, groupRows, meanOf, nextSort, sortRows, useLibraryView, type Sort } from './LibraryCards'
import { assetClassLabel, assetClassOfRequest, assetClassOptions } from './factorFacets'
import { facetRows } from './libraryView'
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
const strategyOf = (p: ProjectSummary) => p.library!.strategy!
const SORTERS: Record<string, (p: ProjectSummary) => string | number | null | undefined> = {
  name: p => p.name, return: p => strategyOf(p).net?.totalReturn, sharpe: p => strategyOf(p).net?.sharpe, drawdown: p => strategyOf(p).net?.maximumDrawdown, updated: p => strategyOf(p).updatedAt,
  trades: p => strategyOf(p).trades,
}
/** The declared asset class of a strategy's bound Research Request (`library.strategy.request`). */
export const strategyClassOf = (p: ProjectSummary) => assetClassOfRequest(strategyOf(p).request ?? null)
/** Some strategy publishes its validation trade count (a published zero counts). */
export const publishesTrades = (rows: readonly ProjectSummary[]) => rows.some(p => strategyOf(p).trades !== undefined)
export const tradesText = (p: ProjectSummary) => { const n = strategyOf(p).trades; return typeof n === 'number' ? String(n) : '—' }

export type StrategySelection = { query: string; status: string; assetClass: string }
/**
 * Rows for one selection and each facet's counts (status, asset class). The asset-class tabs exist only when some
 * strategy declares a class; a selected class that is no longer a tab does not filter.
 */
export function selectStrategies(rows: readonly ProjectSummary[], selection: StrategySelection) {
  const classOptions = assetClassOptions(rows, strategyClassOf)
  const assetClass = classOptions.includes(selection.assetClass) ? selection.assetClass : 'All'
  const query = selection.query.toLowerCase()
  const matching = rows.filter(p => [p.name, p.description].join(' ').toLowerCase().includes(query))
  const facets = facetRows(matching, [
    { options: FILTERS, selected: selection.status, of: p => strategyOf(p).state },
    { options: classOptions, selected: assetClass, of: strategyClassOf },
  ])
  return { shown: facets.shown, statusCounts: facets.counts[0], classCounts: facets.counts[1], classOptions, assetClass }
}
const GROUPS = FILTERS.filter(f => f !== 'All')
const pct = (v: number | null | undefined) => v == null ? '—' : `${(v * 100).toFixed(2)}%`
const meanReturnPct = (rows: ProjectSummary[]) => { const m = meanOf(rows.map(p => strategyOf(p).net?.totalReturn)); return m == null ? null : m * 100 }

export function StrategyLibrary({ workspace, go }: { workspace: WorkspaceSummary | null; go: (href: string) => void }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const view = useLibraryView()
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('All'), [sort, setSort] = useState<Sort>(DEFAULT_SORT), [assetClass, setAssetClass] = useState('All')
  const rows = useMemo(() => (workspace?.projects ?? []).filter(p => p.library?.strategy), [workspace])
  const factors = (workspace?.projects ?? []).filter(p => p.library?.factor)
  const [source, setSource] = useState('')
  const selected = factors.find(p => p.id === source)
  const selection = useMemo(() => selectStrategies(rows, { query, status: filter, assetClass }), [rows, query, filter, assetClass])
  const shown = useMemo(() => sortRows(selection.shown, sort, SORTERS[sort.key] ?? SORTERS.updated), [selection, sort])
  const trades = publishesTrades(rows)
  const filtered = filter !== 'All' || selection.assetClass !== 'All' || query !== '' || sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir
  const reset = () => { setFilter("All"); setAssetClass('All'); setQuery(""); setSort(DEFAULT_SORT) }
  const classTabs = selection.classOptions.length > 0
  const row = (p: ProjectSummary) => { const s = strategyOf(p); return <LibraryRow strategy key={p.id} name={p.name} description={p.description} badge={s.state} metric={strategyMetricLine(s)} headline={s.net ? { value: s.net.totalReturn == null ? null : s.net.totalReturn * 100, digits: 2, unit: "%", label: "Net return" } : undefined} secondary={s.net ? undefined : uiText("No Portfolio Run metrics yet")} numbers={[s.net?.sharpe == null ? '—' : s.net.sharpe.toFixed(2), pct(s.net?.maximumDrawdown), ...(trades ? [tradesText(p)] : [])]} points={s.points} updated={s.updatedAt} href={routeHref({ view: 'strategy', id: p.id })} go={go} /> }
  const sections: LibrarySection[] = view.grouped
    ? groupRows(shown, GROUPS, p => strategyOf(p).state).filter(g => g.rows.length || filter === 'All').map(g => ({ id: g.id, heading: { label: language === 'zh' ? labels[g.id] ?? g.id : g.id, count: g.rows.length, summary: <GroupMean label={uiText("Mean net return")} value={meanReturnPct(g.rows)} digits={2} unit="%" /> }, rows: g.rows.map(row) }))
    : [{ id: 'all', rows: shown.map(row) }]
  return <div className="pg object-library strategies-library"><LibraryTitle strategy count={rows.length} /><div className="library-toolbar" data-measure="toolbar">
    {/* New strategy is a toolbar action, like New factor: under a short table it floated apart from the list. */}
    <div className="strategy-build strategy-build--toolbar"><label>{uiText('Source factor')} <select aria-label={uiText('Source factor')} value={source} onChange={e => setSource(e.target.value)}><option value="">{uiText('Select a source factor')}</option>{factors.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {selected ? <BuildStrategyAction key={selected.id} projectId={selected.id} route={selected.library?.factor?.buildStrategy} /> : <button type="button" className="abtn" disabled title={uiText('Select a source factor')}>{uiText('Build strategy')}</button>}
    </div>
    {classTabs && <LibraryFilter label={uiText('Asset class')} options={selection.classOptions} counts={selection.classCounts} selected={selection.assetClass} onSelect={setAssetClass} display={c => assetClassLabel(c, language)} onReset={filtered ? reset : undefined} />}
    <LibraryFilter options={FILTERS} counts={selection.statusCounts} selected={filter} onSelect={setFilter} label={uiText("Status")} onReset={filtered && !classTabs ? reset : undefined} />
    <LibraryViewControls density={view.density} onDensity={view.setDensity} grouped={view.grouped} onGrouped={view.setGrouped} />
    <input data-measure="search" aria-label={t('Search strategies', '搜索策略')} type="search" placeholder={t('Search name or question', '搜索名称或问题')} value={query} onChange={e => setQuery(e.target.value)} />
  </div>
    <LibraryTable kind="strategy" columns={strategyColumns(trades)} sections={sections} sort={sort} onSort={key => setSort(nextSort(sort, key))} density={view.density} fadeKey={`${filter}|${selection.assetClass}|${view.grouped}`} footer={shown.length ? uiTemplate("Strategies shown: {0}", [shown.length]) : uiText('No evidence in this Project')} />
    <Contour className="library-topo" width={1200} height={640} seed={23} opacity={0.05} />
  </div>
}
