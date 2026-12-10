import { useId, useMemo, useState, type ReactNode } from 'react'
import type { ArchivedProject, FactorSummary, WorkspaceSummary } from '../api'
import { useOptionalActions } from '../actions/ActionsContext'
import { ManifestCheck } from '../components/DataCheck'
import { annualizationNote, spreadTitle } from '../components/spreadBasis'
import { roleWord } from './runRole'
import { MetricListInfo } from '../components/MetricInfo'
import { ActionRow, SignedValue } from '../components/workbench'
import { signedNumber } from '../design/signConvention'
import { num, when } from '../format'
import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { OverlapLine } from '../pages/FactorRedundancy'
import { NewIdeaDialog } from '../pages/NewIdeaDialog'
import { routeHref } from '../route'
import { FACTOR_FILTERS, FactorSpark, factorCurveDrawable, factorMetricLine, factorPoints, filterCounts, GroupMean, labels, LibraryFilter, LibraryRow, LibraryTable, LibraryTitle, LibraryViewControls, type LibraryColumn, groupRows, meanOf, nextSort, sortRows, useLibraryView, type Sort } from './LibraryCards'
import { useFactorLibraryLayout } from './libraryView'
import { assetClassLabel, factorSplit as splitOf, factorValidation as validationOf, indexFactors, selectFactors, UNDECLARED_CLASS } from './factorFacets'
import { researchReferences, ResearchReferences } from './FactorResearch'
import { entryKey, factorEntries, type FactorEntry } from './lanes'
import { ARCHIVE_ID, ArchiveButton, archiveBlocked, ProjectActionModal, RESTORE_ID, RestoreButton, restoreBlocked, useArchiveCatalog, type ArchiveCatalog, type ProjectActionRequest, type ProjectActionResult } from './projectArchive'

const SPLITS = ['All', 'Development', 'No validation data']
const COLUMNS: LibraryColumn[] = [
  { label: 'Name', sortKey: 'name' }, { label: 'Verdict' },
  { label: 'Validation rank IC', className: 'r', metric: 'meanRankIc', sortKey: 'ic' },
  { label: 'HAC t', className: 'r', metric: 'hacT', sortKey: 'hac' }, { label: 'Trials', className: 'r', metric: 'trialsCounted', sortKey: 'trials' }, { label: 'Overlap' },
  { label: 'Validation curve', className: 'end' }, { label: 'Last updated', className: 'end', sortKey: 'updated' },
  { label: 'Actions', className: 'end' },
]
const DEFAULT_SORT: Sort = { key: 'updated', dir: -1 }
const SORTERS: Record<string, (e: FactorEntry) => string | number | null | undefined> = {
  name: e => e.project.name, ic: e => validationOf(e)?.meanRankIc, hac: e => validationOf(e)?.hacTStatistic, trials: e => e.factor.trials, updated: e => e.factor.updatedAt,
}
const SORT_COLUMNS = COLUMNS.flatMap(c => c.sortKey ? [{ label: c.label, key: c.sortKey }] : [])
const GROUPS = FACTOR_FILTERS.filter(f => f !== 'All')
const factorHref = ({ project, factor }: FactorEntry) => routeHref({ view: 'factor', id: project.id, study: factor.studyId }) + '&idea=1'
const hacText = (e: FactorEntry) => num(validationOf(e)?.hacTStatistic, 1)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const percent = (v: number | null | undefined) => (finite(v) ? v * 100 : null)

/** Asset-class and bar-frequency tags of one factor, each shown only when published; the list row's split line. */
function FactorTags({ assetClass, dataset }: { assetClass: string; dataset: FactorSummary['dataset'] }) {
  const language = useLanguage()
  const frequency = dataset?.frequency
  const source = dataset?.id ? [dataset.id, dataset.version].filter(Boolean).join('@') : null
  return <>
    {assetClass !== UNDECLARED_CLASS && <span className="factor-card-kind">{assetClassLabel(assetClass, language)}</span>}
    {frequency && <span className="factor-card-kind" data-tag="frequency" title={[translate(language, 'Bar frequency of the dataset of this Run', '该运行数据集的K线周期'), source].filter(Boolean).join(' · ')} translate="no">{frequency}</span>}
  </>
}

/** The card's one kind tag, as in "Equity · 1h · Expression": declared class, published bar frequency and source kind. */
function FactorKindTag({ assetClass, factor }: { assetClass: string; factor: FactorSummary }) {
  const language = useLanguage()
  const frequency = factor.dataset?.frequency
  const source = factor.dataset?.id ? [factor.dataset.id, factor.dataset.version].filter(Boolean).join('@') : null
  const text = [assetClass !== UNDECLARED_CLASS ? assetClassLabel(assetClass, language) : null, frequency, uiText(factor.expression ? 'Expression' : 'Python')].filter(Boolean).join(' · ')
  return <span className="factor-card-kind" data-tag="kind" title={frequency ? [translate(language, 'Bar frequency of the dataset of this Run', '该运行数据集的K线周期'), source].filter(Boolean).join(' · ') : undefined} translate="no">{text}</span>
}

/** The Study a card is, named only when its Project has more than one Factor Study; nothing otherwise. */
function StudyTag({ entry: { project, factor } }: { entry: FactorEntry }) {
  if ((project.library?.factors.length ?? 0) < 2) return null
  return <span className="factor-card-kind" data-tag="study" title={factor.studyId} translate="no">{factor.studyName || factor.studyId}</span>
}

/** `node` with `note` as its hover title; unchanged without a note. */
export const titled = (note: string | undefined, node: ReactNode) => (note ? <span title={note}>{node}</span> : node)

/**
 * The reference card line: the described Run's validation long-short total return, annualised Sharpe and annualised
 * return as Core publishes them; a null annualised figure carries Core's reason as its title. A factor without those
 * figures (a single-asset factor publishes no return) keeps the rank IC line with its HAC t, trial count and the per-bar
 * spread mean when published.
 */
function FactorMetricLine({ entry }: { entry: FactorEntry }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const { factor } = entry
  const validation = validationOf(entry)
  const spread = validation ? factor.validationSpread : null
  if (spread && [spread.totalReturn, spread.annualizedSharpe, spread.annualizedReturn].some(finite)) {
    const basis = annualizationNote(spread.annualization)
    return <p className="factor-card-line" data-line="spread" title={spreadTitle(spread)}>
      <span>{uiText('Return')}</span> <SignedValue value={percent(spread.totalReturn)} digits={2} unit="%" focal />
      <span> · {uiText('Sharpe')} </span>{titled(basis, <SignedValue value={spread.annualizedSharpe} digits={2} focal />)}
      <span> · {uiText('Annualized')} </span>{titled(basis, <SignedValue value={percent(spread.annualizedReturn)} digits={2} unit="%" focal />)}
      <MetricListInfo ids={['tearSeriesTotalReturn', 'tearAnnualizedSharpe', 'tearAnnualizedReturn']} label={t('Card metric definitions', '卡片指标定义')} />
    </p>
  }
  // Core's per-bar mean of the validation long-short spread; shown as published, never annualised.
  const spreadMean = spread?.meanPerBar
  return <p className="factor-card-line">
    <span>{uiText('Validation rank IC')}</span> <span data-sign-area="library-headline"><SignedValue value={validation?.meanRankIc} digits={3} focal /></span>
    <span> · {uiText('HAC t')} <span className="mono">{hacText(entry)}</span> · {uiText('Trials')} <span className="mono">{factor.trials}</span></span>
    {finite(spreadMean) && <span> · {t('Long-short mean per bar', '多空每K线均值')} <span className="mono">{signedNumber(spreadMean * 100, 3, '%')}</span></span>}
    <MetricListInfo ids={['meanRankIc', 'hacT', 'trialsCounted', ...(finite(spreadMean) ? ['spreadMeanPerBar' as const] : [])]} label={t('Card metric definitions', '卡片指标定义')} />
  </p>
}

const runHref = (projectId: string, run: string) => routeHref({ view: 'run', id: projectId, run })

/** The described Run's role (baseline, leader or latest), linking to that Run; nothing from older Cores. */
export function RunRoleTag({ entry: { project, factor } }: { entry: FactorEntry }) {
  const { runId, role } = factor
  if (!runId || !role) return null
  return <a className="factor-card-role" data-role={role} href={runHref(project.id, runId)} title={runId}>{roleWord(role)}</a>
}

/** "Latest attempt: Inconclusive", linking to that Run, when the latest attempt is not the described Run; nothing otherwise. */
export function LatestAttempt({ entry: { project, factor }, as = 'p' }: { entry: FactorEntry; as?: 'p' | 'span' }) {
  const language = useLanguage()
  const { runId, latestRunId, latestVerdict } = factor
  if (!latestRunId || latestRunId === runId) return null
  const verdict = latestVerdict ? (language === 'zh' ? labels[latestVerdict] ?? uiText(latestVerdict) : latestVerdict) : '—'
  const Tag = as
  return <Tag className="factor-card-latest" data-verdict={latestVerdict ?? undefined}><a href={runHref(project.id, latestRunId)} title={latestRunId}>{uiTemplate('Latest attempt: {0}', [verdict])}</a></Tag>
}

/** Archive in a list row's actions cell: the card's button, its reason named for assistive technology when blocked. */
export function RowArchive({ name, blocked, onArchive }: { name: string; blocked: string | null; onArchive: () => void }) {
  const reasonId = useId()
  return <><ArchiveButton name={name} blocked={blocked} reasonId={reasonId} onArchive={onArchive} />{blocked && <span id={reasonId} className="sr-only">{blocked}</span>}</>
}

function FactorCard({ entry, assetClass, blocked, onArchive }: { entry: FactorEntry; assetClass: string; blocked: string | null; onArchive: () => void }) {
  const language = useLanguage()
  const reasonId = useId()
  const { project, factor } = entry
  const validation = validationOf(entry)
  const description = factor.expression || project.description || factor.question
  const points = validation ? factorPoints(factor) : []
  return <li className="factor-card">
    <header>
      <h3 title={project.name} translate="no"><a className="factor-card-link" href={factorHref(entry)} aria-label={`${translate(language, 'Factor analysis', '因子分析')} · ${project.name}`}>{project.name}</a></h3>
      <span className="factor-card-tags">
        <StudyTag entry={entry} />
        <FactorKindTag assetClass={assetClass} factor={factor} />
        <ArchiveButton name={project.name} blocked={blocked} reasonId={reasonId} onArchive={onArchive} />
        {blocked && <span id={reasonId} className="sr-only">{blocked}</span>}
      </span>
    </header>
    <p className="factor-card-description" title={description}>{description}</p>
    <div className="factor-card-trend">
      <FactorMetricLine entry={entry} />
      {validation && <FactorSpark kind={factor.curveKind} points={points} partition={factor} />}
    </div>
    <LatestAttempt entry={entry} />
    <ManifestCheck projectId={project.id} marketData={project.marketData} />
    <footer>
      <span className="factor-card-state" data-state={factor.verdict}>{language === 'zh' ? labels[factor.verdict] : factor.verdict}</span>
      <RunRoleTag entry={entry} />
      <span title={factor.updatedAt ?? undefined}>{factor.updatedAt ? `${uiText('Last updated')} · ${when(factor.updatedAt)}` : uiText('Not run')}</span>
    </footer>
  </li>
}

export type Overrides = Map<string, { archived: boolean; name: string | null }>

/** One archived Project as the Archived list shows it; `kind` and `archivedAt` are null when not published. */
export type ArchivedEntry = { id: string; name: string; kind: string | null; archivedAt: string | null }

/**
 * Archived Projects: the Workspace's `archivedProjects` (name, kind, archive time), or from older Cores (or a value that
 * is not a list) the restore targets of the action catalog by id; plus the archives and minus the restores confirmed on
 * this page. A Project archived from this page keeps its name until the Workspace lists it.
 */
export function archivedEntries(listed: ArchivedProject[] | null | undefined, catalog: ArchiveCatalog, overrides: Overrides): ArchivedEntry[] {
  const named = (id: string) => overrides.get(id)?.name ?? id
  const base: ArchivedEntry[] = Array.isArray(listed)
    ? listed.map(p => ({ id: p.id, name: p.name || p.id, kind: p.kind ?? null, archivedAt: p.archivedAt ?? null }))
    : (catalog.state === 'ready' ? [...catalog.restorable.keys()] : []).map(id => ({ id, name: named(id), kind: null, archivedAt: null }))
  const known = new Set(base.map(e => e.id))
  const added = [...overrides].flatMap(([id, o]) => o.archived && !known.has(id) ? [{ id, name: named(id), kind: null, archivedAt: null }] : [])
  return [...base, ...added].filter(e => overrides.get(e.id)?.archived !== false)
}

/** One archived Project: name, kind and archive time when published, and Restore or the reason it is unavailable. */
function ArchivedRow({ entry: e, blocked, onRestore }: { entry: ArchivedEntry; blocked: string | null; onRestore: (request: ProjectActionRequest) => void }) {
  const reasonId = useId()
  return <li>
    <span className="factor-archived-name" translate="no" title={e.id}>{e.name}</span>
    {e.kind && <span className="factor-card-kind">{uiText(e.kind)}</span>}
    {e.archivedAt && <time className="factor-archived-at mono" dateTime={e.archivedAt}>{when(e.archivedAt)}</time>}
    <RestoreButton name={e.name} blocked={blocked} reasonId={reasonId} onRestore={() => onRestore({ actionId: RESTORE_ID, project: e.id, name: e.name })} />
    {blocked && <span id={reasonId} className="sr-only">{blocked}</span>}
  </li>
}

/** Archived Projects with Restore. Always in the page while any exists, so the toggle's `aria-controls` names it. */
function ArchivedFactors({ entries, open, catalog, onRestore }: { entries: ArchivedEntry[]; open: boolean; catalog: ArchiveCatalog; onRestore: (request: ProjectActionRequest) => void }) {
  return <section className="factor-archived" id="factor-archived" aria-label={uiText('Archived')} hidden={!open}>
    <ul>{entries.map(e => <ArchivedRow key={e.id} entry={e} blocked={restoreBlocked(catalog, e.id)} onRestore={onRestore} />)}</ul>
  </section>
}

/** Where the page starts; tests render it in a given state. `catalog` stands in for the action catalog read. */
export type FactorLibraryInitial = { catalog?: ArchiveCatalog; showArchived?: boolean }

export function FactorLibrary({ workspace, go, initial }: { workspace: WorkspaceSummary | null; go: (href: string) => void; initial?: FactorLibraryInitial }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const view = useLibraryView()
  const actions = useOptionalActions()
  const read = useArchiveCatalog()
  const catalog = initial?.catalog ?? read
  const [layout, setLayout] = useFactorLibraryLayout()
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('All'), [create, setCreate] = useState(false), [evidence, setEvidence] = useState('All'), [sort, setSort] = useState<Sort>(DEFAULT_SORT), [assetClass, setAssetClass] = useState('All')
  // Archives and restores confirmed on this page, by Project id, so the grid and the Archived list follow at once.
  const [overrides, setOverrides] = useState<Overrides>(new Map())
  const [pending, setPending] = useState<ProjectActionRequest | null>(null)
  const all = useMemo(() => factorEntries(workspace?.projects ?? []), [workspace])
  const rows = useMemo(() => all.filter(e => overrides.get(e.project.id)?.archived !== true), [all, overrides])
  const references = useMemo(() => researchReferences(workspace), [workspace])
  const invalidReferences = workspace?.projects.some(p => p.library?.factorReferences?.invalid) ?? false
  const showFormal = rows.length > 0 || references.length === 0
  const index = useMemo(() => indexFactors(rows), [rows])
  const classOf = (e: FactorEntry) => index.classOf.get(e) ?? UNDECLARED_CLASS
  // Verdict and asset class are both tab facets; `selection.assetClass` is the class in effect. Cards and list share `shown`.
  const selection = useMemo(() => selectFactors(index, { query, split: evidence, verdict: filter, assetClass }), [index, query, evidence, filter, assetClass])
  const splitCounts = filterCounts(rows, SPLITS, splitOf)
  const shown = useMemo(() => sortRows(selection.shown, sort, SORTERS[sort.key] ?? SORTERS.updated), [selection, sort])
  const sorted = sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir
  const filtered = selection.filtered || sorted
  const reset = () => { setFilter('All'); setAssetClass('All'); setQuery(''); setEvidence('All'); setSort(DEFAULT_SORT) }
  // How many of the panel's controls are off their default; the panel opens with the page when any is.
  const refined = [filter !== 'All', evidence !== 'All', sorted, view.grouped].filter(Boolean).length
  const [more, setMore] = useState(refined > 0)
  // Restore stays reachable after the last active Factor is archived: the toggle and list do not depend on the grid.
  const archived = archivedEntries(workspace?.archivedProjects, catalog, overrides)
  const [showArchived, setShowArchived] = useState(!!initial?.showArchived)
  const classTabs = showFormal && index.classOptions.length > 0
  const searchCopy = showFormal
    ? { placeholder: t('Search name, id, expression, notes or assets', '搜索名称、ID、表达式、备注或资产'), title: t('Matches name, Project id, question, expression, description, hypotheses, declared and prediction assets, asset class and dataset id.', '匹配名称、项目 ID、问题、表达式、描述、假设、声明资产与预测资产、资产类别以及数据集 ID。') }
    : { placeholder: t('Search name, formula, notes or tags', '搜索名称、公式、说明或标签'), title: t('Matches reference name and id, Project name, formula, meaning, usage, evidence, market, tags and strategy uses.', '匹配参考名称与 ID、项目名称、公式、含义、用法、证据、市场、标签及使用它的策略。') }
  const groups = view.grouped
    ? groupRows(shown, GROUPS, e => e.factor.verdict).filter(g => g.rows.length).map(g => ({ ...g, heading: { label: language === 'zh' ? labels[g.id] ?? g.id : g.id, count: g.rows.length, summary: <GroupMean label={uiText('Mean IC')} value={meanOf(g.rows.map(e => validationOf(e)?.meanRankIc))} digits={3} /> } }))
    : [{ id: 'all', rows: shown, heading: undefined }]
  const footer = shown.length ? uiTemplate('Factors shown: {0}', [shown.length])
    : rows.length ? t('No factors match these filters.', '没有符合筛选条件的因子。')
      : t('No factors in this workspace.', '当前工作区暂无因子。')
  const done = (result: ProjectActionResult) => {
    const name = pending?.project === result.project ? pending.name : null
    setPending(null)
    setOverrides(prev => new Map(prev).set(result.project, { archived: result.actionId === ARCHIVE_ID, name }))
    // The archive is synchronous: reload the Workspace and the catalog the way a finished job does.
    actions?.jobFinished()
  }
  const row = (e: FactorEntry) => {
    const { project: p, factor: s } = e
    const v = validationOf(e)
    const points = v ? factorPoints(s) : []
    return <LibraryRow key={entryKey(p.id, s.studyId)} name={p.name} badge={s.verdict} metric={v ? factorMetricLine(s) : uiTemplate('{0} · Trials {1}', [uiText(s.verdict), s.trials])}
      headline={v ? { value: v.meanRankIc, digits: 3, label: 'Rank IC' } : undefined} numbers={[hacText(e), s.trials]}
      overlap={<OverlapLine projectId={p.id} redundancy={s.redundancy} validationIc={v?.meanRankIc} />} curve={factorCurveDrawable(s.curveKind, points) ? <FactorSpark kind={s.curveKind} points={points} partition={s} /> : null}
      updated={s.updatedAt} href={factorHref(e)} go={go} actionLabel={t('Factor analysis', '因子分析')}
      actions={<RowArchive name={p.name} blocked={archiveBlocked(catalog, p.id)} onArchive={() => setPending({ actionId: ARCHIVE_ID, project: p.id, name: p.name })} />}
      tags={<><StudyTag entry={e} /><FactorTags assetClass={classOf(e)} dataset={s.dataset} /><RunRoleTag entry={e} /><LatestAttempt entry={e} as="span" /></>}
      check={<ManifestCheck projectId={p.id} marketData={p.marketData} />} />
  }
  return <div className="pg object-library factors-library" data-layout={layout}>
    <LibraryTitle count={rows.length + references.length} />
    <div className="library-toolbar" data-measure="toolbar">
      <div className="factor-controls">
        <ActionRow primary={{ label: t('+ New factor', '+ 新建因子'), onClick: () => setCreate(true), surface: 'library-new-factor' }} secondary={[{ label: uiText('Import data'), onClick: () => go(routeHref({ view: 'data-intake' })) }]} />
        {classTabs && <LibraryFilter label={uiText('Asset class')} options={index.classOptions} counts={selection.classCounts} selected={selection.assetClass} onSelect={setAssetClass} display={c => assetClassLabel(c, language)} onReset={filtered ? reset : undefined} />}
        <input data-measure="search" aria-label={t('Search factors', '搜索因子')} type="search" placeholder={searchCopy.placeholder} title={searchCopy.title} value={query} onChange={e => setQuery(e.target.value)} />
        {showFormal && <button type="button" className="abtn abtn--quiet factor-more" data-surface="factor-filter" aria-expanded={more} aria-controls="factor-facets" onClick={() => setMore(!more)}>{t('Filter and sort', '筛选与排序')}{refined > 0 && <span className="factor-more-count mono">{refined}</span>}</button>}
        {archived.length > 0 && <button type="button" className="abtn abtn--quiet factor-archived-toggle" data-surface="factor-archived" aria-expanded={showArchived} aria-controls="factor-archived" onClick={() => setShowArchived(!showArchived)}>{uiTemplate('Archived ({0})', [archived.length])}</button>}
      </div>
      {catalog.state === 'error' && <p className="small factor-catalog-error" role="alert">{catalog.copy.title} <span className="mono">{catalog.copy.detail}</span></p>}
      {showFormal && <div className="factor-facets" id="factor-facets" hidden={!more}>
        <LibraryFilter options={FACTOR_FILTERS} counts={selection.verdictCounts} selected={filter} onSelect={setFilter} onReset={filtered && !classTabs ? reset : undefined} />
        <select className="library-split" aria-label={uiText('Split')} value={evidence} onChange={e => setEvidence(e.target.value)}>{SPLITS.map(s => <option key={s} value={s}>{s === 'All' ? uiText('All splits') : uiText(s)} ({splitCounts[s]})</option>)}</select>
        <div className="factor-order">
          <select aria-label={t('Sort factors by', '因子排序字段')} value={sort.key} onChange={e => setSort(nextSort(sort, e.target.value))}>{SORT_COLUMNS.map(c => <option key={c.key} value={c.key}>{uiText(c.label)}</option>)}</select>
          <button type="button" className="abtn abtn--quiet" onClick={() => setSort(nextSort(sort, sort.key))}>{sort.dir === 1 ? t('Ascending ↑', '升序 ↑') : t('Descending ↓', '降序 ↓')}</button>
        </div>
        <LibraryViewControls density={view.density} onDensity={view.setDensity} grouped={view.grouped} onGrouped={view.setGrouped} />
        <div className="library-density factor-layout" role="group" aria-label={t('Factor layout', '因子显示方式')}>
          <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><span className="factor-layout-icon factor-layout-icon--list" aria-hidden="true" />{t('List', '列表')}</button>
          <button type="button" aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')}><span className="factor-layout-icon" aria-hidden="true" />{t('Cards', '卡片')}</button>
        </div>
      </div>}
      {archived.length > 0 && <ArchivedFactors entries={archived} open={showArchived} catalog={catalog} onRestore={setPending} />}
    </div>
    {showFormal && <div className="factor-results">
      {layout === 'list'
        ? <LibraryTable kind="factor" columns={COLUMNS} sections={groups.map(g => ({ id: g.id, heading: g.heading, rows: g.rows.map(row) }))} sort={sort} onSort={key => setSort(nextSort(sort, key))} density={view.density} fadeKey={`${filter}|${selection.assetClass}|${evidence}|${view.grouped}`} footer={footer} />
        : <div className="factor-card-results">
          {groups.filter(g => g.rows.length).map(g => <section key={g.id} aria-label={g.heading?.label ?? t('Factor results', '因子结果')}>
            {g.heading && <h2 className="factor-card-group">{g.heading.label} <span>{g.heading.count}</span> {g.heading.summary}</h2>}
            <ul className="factor-card-grid">{g.rows.map(e => <FactorCard key={entryKey(e.project.id, e.factor.studyId)} entry={e} assetClass={classOf(e)} blocked={archiveBlocked(catalog, e.project.id)} onArchive={() => setPending({ actionId: ARCHIVE_ID, project: e.project.id, name: e.project.name })} />)}</ul>
          </section>)}
          <p className="library-end" role="status">{footer}</p>
        </div>}
    </div>}
    {(references.length > 0 || invalidReferences) && <ResearchReferences entries={references} invalid={invalidReferences} query={query} layout={layout} />}
    <NewIdeaDialog open={create} onClose={() => setCreate(false)} />
    <ProjectActionModal request={pending} onClose={() => setPending(null)} onDone={done} />
  </div>
}
