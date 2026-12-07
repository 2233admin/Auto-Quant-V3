import { useMemo, useState } from 'react'
import type { FactorSummary, ProjectSummary, WorkspaceSummary } from '../api'
import { MetricInfo, MetricListInfo } from '../components/MetricInfo'
import { ActionRow, SignedValue } from '../components/workbench'
import { signedNumber } from '../design/signConvention'
import { num, when } from '../format'
import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { OverlapLine } from '../pages/FactorRedundancy'
import { NewIdeaDialog } from '../pages/NewIdeaDialog'
import { routeHref } from '../route'
import { FACTOR_FILTERS, factorCurveLabel, factorMetricLine, factorPoints, filterCounts, GroupMean, isFactorProject, labels, LibraryFilter, LibraryRow, LibraryTable, LibraryTitle, LibraryViewControls, MiniCurve, type LibraryColumn, groupRows, meanOf, nextSort, sortRows, useLibraryView, type Sort } from './LibraryCards'
import { useFactorLibraryLayout } from './libraryView'
import { assetClassLabel, factorSplit as splitOf, factorValidation as validationOf, indexFactors, selectFactors, UNDECLARED_CLASS } from './factorFacets'
import { researchReferences, ResearchReferences } from './FactorResearch'

const SPLITS = ['All', 'Development', 'No validation data']
const COLUMNS: LibraryColumn[] = [
  { label: 'Name', sortKey: 'name' }, { label: 'Verdict' },
  { label: 'Validation rank IC', className: 'r', metric: 'meanRankIc', sortKey: 'ic' },
  { label: 'HAC t', className: 'r', metric: 'hacT', sortKey: 'hac' }, { label: 'Trials', className: 'r', metric: 'trialsCounted', sortKey: 'trials' }, { label: 'Overlap' },
  { label: 'Validation curve', className: 'end' }, { label: 'Last updated', className: 'end', sortKey: 'updated' },
  { label: 'Actions', className: 'end' },
]
const DEFAULT_SORT: Sort = { key: 'updated', dir: -1 }
const factorOf = (p: ProjectSummary) => p.library!.factor!
const SORTERS: Record<string, (p: ProjectSummary) => string | number | null | undefined> = {
  name: p => p.name, ic: p => validationOf(p)?.meanRankIc, hac: p => validationOf(p)?.hacTStatistic, trials: p => factorOf(p).trials, updated: p => factorOf(p).updatedAt,
}
const SORT_COLUMNS = COLUMNS.flatMap(c => c.sortKey ? [{ label: c.label, key: c.sortKey }] : [])
const GROUPS = FACTOR_FILTERS.filter(f => f !== 'All')
const factorHref = (p: ProjectSummary) => routeHref({ view: 'factor', id: p.id, study: factorOf(p).studyId }) + '&idea=1'
const hacText = (p: ProjectSummary) => num(validationOf(p)?.hacTStatistic, 1)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Asset-class and bar-frequency tags of one factor, each shown only when published; shared by the card and the list row. */
function FactorTags({ assetClass, dataset }: { assetClass: string; dataset: FactorSummary['dataset'] }) {
  const language = useLanguage()
  const frequency = dataset?.frequency
  const source = dataset?.id ? [dataset.id, dataset.version].filter(Boolean).join('@') : null
  return <>
    {assetClass !== UNDECLARED_CLASS && <span className="factor-card-kind">{assetClassLabel(assetClass, language)}</span>}
    {frequency && <span className="factor-card-kind" data-tag="frequency" title={[translate(language, 'Bar frequency of the latest Run dataset', '最新运行数据集的K线周期'), source].filter(Boolean).join(' · ')} translate="no">{frequency}</span>}
  </>
}

function FactorCard({ project, assetClass }: { project: ProjectSummary; assetClass: string }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const factor = factorOf(project)
  const validation = validationOf(project)
  const description = factor.expression || project.description || factor.question
  const rankLine = validation !== null && (finite(validation.rankIcir) || finite(validation.rankHitRate))
  // Core's per-bar mean of the validation long-short spread; shown as published, never annualised.
  const spreadMean = validation ? factor.validationSpread?.meanPerBar : null
  return <li className="factor-card">
    <header>
      <h3 title={project.name} translate="no">{project.name}</h3>
      <span className="factor-card-tags">
        <FactorTags assetClass={assetClass} dataset={factor.dataset} />
        <span className="factor-card-state">{language === 'zh' ? labels[factor.verdict] : factor.verdict}</span>
      </span>
    </header>
    <p className="factor-card-description" title={description}>{description}</p>
    <div className="factor-card-trend">
      <MiniCurve points={validation ? factorPoints(factor) : []} label={factorCurveLabel()} />
      {(rankLine || finite(spreadMean)) && <div className="factor-card-latest">
        <span>{t('Latest Run · validation, per bar', '最新运行 · 验证集，按K线')}</span>
        {rankLine && <>
          <span className="mono">{`${uiText('Rank IC IR')} ${num(validation.rankIcir, 3)} · ${uiText('Hit rate')} ${num(validation.rankHitRate, 3)}`}</span>
          <MetricListInfo ids={['rankIcir', 'rankHitRate']} label={t('Latest Run metric definitions', '最新运行指标定义')} />
        </>}
        {finite(spreadMean) && <>
          <span className="mono">{`${t('Long-short mean per bar', '多空每K线均值')} ${signedNumber(spreadMean * 100, 3, '%')}`}</span>
          <MetricInfo id="spreadMeanPerBar" label={t('Long-short mean per bar', '多空每K线均值')} />
        </>}
      </div>}
    </div>
    <dl className="factor-card-metrics">
      <div><dt>{uiText('Validation rank IC')}</dt><dd data-sign-area="library-headline"><SignedValue value={validationOf(project)?.meanRankIc} digits={3} focal /></dd></div>
      <div><dt>{uiText('HAC t')}</dt><dd>{hacText(project)}</dd></div>
      <div><dt>{uiText('Trials')}</dt><dd>{factor.trials}</dd></div>
    </dl>
    <footer>
      <span title={factor.updatedAt ?? undefined}>{factor.updatedAt ? `${uiText('Last updated')} · ${when(factor.updatedAt)}` : uiText('Not run')}</span>
      <a className="abtn abtn--quiet" href={factorHref(project)} aria-label={`${translate(language, 'Factor analysis', '因子分析')} · ${project.name}`}>{translate(language, 'Factor analysis', '因子分析')}</a>
    </footer>
  </li>
}

export function FactorLibrary({ workspace, go }: { workspace: WorkspaceSummary | null; go: (href: string) => void }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const view = useLibraryView()
  const [layout, setLayout] = useFactorLibraryLayout()
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('All'), [create, setCreate] = useState(false), [evidence, setEvidence] = useState('All'), [sort, setSort] = useState<Sort>(DEFAULT_SORT), [assetClass, setAssetClass] = useState('All')
  const rows = useMemo(() => (workspace?.projects ?? []).filter(isFactorProject), [workspace])
  const references = useMemo(() => researchReferences(workspace), [workspace])
  const invalidReferences = workspace?.projects.some(p => p.library?.factorReferences?.invalid) ?? false
  const showFormal = rows.length > 0 || references.length === 0
  const index = useMemo(() => indexFactors(rows), [rows])
  const classOf = (p: ProjectSummary) => index.classOf.get(p) ?? UNDECLARED_CLASS
  // Verdict and asset class are both tab facets; `selection.assetClass` is the class in effect. Cards and list share `shown`.
  const selection = useMemo(() => selectFactors(index, { query, split: evidence, verdict: filter, assetClass }), [index, query, evidence, filter, assetClass])
  const splitCounts = filterCounts(rows, SPLITS, splitOf)
  const shown = useMemo(() => sortRows(selection.shown, sort, SORTERS[sort.key] ?? SORTERS.updated), [selection, sort])
  const sorted = sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir
  const filtered = selection.filtered || sorted
  // How many of the second-row controls are off their default; the row opens with the page when any is.
  const refined = [selection.assetClass !== 'All', evidence !== 'All', sorted, view.grouped].filter(Boolean).length
  const [more, setMore] = useState(refined > 0)
  const searchCopy = showFormal
    ? { placeholder: t('Search name, id, expression, notes or assets', '搜索名称、ID、表达式、备注或资产'), title: t('Matches name, Project id, question, expression, description, hypotheses, declared and prediction assets, asset class and dataset id.', '匹配名称、项目 ID、问题、表达式、描述、假设、声明资产与预测资产、资产类别以及数据集 ID。') }
    : { placeholder: t('Search name, formula, notes or tags', '搜索名称、公式、说明或标签'), title: t('Matches reference name and id, Project name, formula, meaning, usage, evidence, market, tags and strategy uses.', '匹配参考名称与 ID、项目名称、公式、含义、用法、证据、市场、标签及使用它的策略。') }
  const groups = view.grouped
    ? groupRows(shown, GROUPS, p => factorOf(p).verdict).filter(g => g.rows.length).map(g => ({ ...g, heading: { label: language === 'zh' ? labels[g.id] ?? g.id : g.id, count: g.rows.length, summary: <GroupMean label={uiText('Mean IC')} value={meanOf(g.rows.map(p => validationOf(p)?.meanRankIc))} digits={3} /> } }))
    : [{ id: 'all', rows: shown, heading: undefined }]
  const footer = shown.length ? uiTemplate('Factors shown: {0}', [shown.length])
    : rows.length ? t('No factors match these filters.', '没有符合筛选条件的因子。')
      : t('No factors in this workspace.', '当前工作区暂无因子。')
  const row = (p: ProjectSummary) => {
    const s = factorOf(p)
    const v = validationOf(p)
    return <LibraryRow key={p.id} name={p.name} badge={s.verdict} metric={v ? factorMetricLine(s) : uiTemplate('{0} · Trials {1}', [uiText(s.verdict), s.trials])}
      headline={v ? { value: v.meanRankIc, digits: 3, label: 'Rank IC' } : undefined} numbers={[hacText(p), s.trials]}
      overlap={<OverlapLine projectId={p.id} redundancy={s.redundancy} validationIc={v?.meanRankIc} />} points={v ? factorPoints(s) : []}
      updated={s.updatedAt} href={factorHref(p)} go={go} actionLabel={t('Factor analysis', '因子分析')} tags={<FactorTags assetClass={classOf(p)} dataset={s.dataset} />} />
  }
  return <div className="pg object-library factors-library" data-layout={layout}>
    <LibraryTitle count={rows.length + references.length} />
    <div className="library-toolbar" data-measure="toolbar">
      <div className="factor-controls">
        <ActionRow primary={{ label: t('+ New factor', '+ 新建因子'), onClick: () => setCreate(true) }} secondary={[{ label: uiText('Import data'), onClick: () => go(routeHref({ view: 'data-intake' })) }]} />
        {showFormal && <LibraryFilter options={FACTOR_FILTERS} counts={selection.verdictCounts} selected={filter} onSelect={setFilter} onReset={filtered ? () => { setFilter('All'); setAssetClass('All'); setQuery(''); setEvidence('All'); setSort(DEFAULT_SORT) } : undefined} />}
        <input data-measure="search" aria-label={t('Search factors', '搜索因子')} type="search" placeholder={searchCopy.placeholder} title={searchCopy.title} value={query} onChange={e => setQuery(e.target.value)} />
        {showFormal && <button type="button" className="abtn abtn--quiet factor-more" aria-expanded={more} aria-controls="factor-facets" onClick={() => setMore(!more)}>{t('Filter and sort', '筛选与排序')}{refined > 0 && <span className="factor-more-count mono">{refined}</span>}</button>}
        <div className="library-density factor-layout" role="group" aria-label={t('Factor layout', '因子显示方式')}>
          <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><span className="factor-layout-icon factor-layout-icon--list" aria-hidden="true" />{t('List', '列表')}</button>
          <button type="button" aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')}><span className="factor-layout-icon" aria-hidden="true" />{t('Cards', '卡片')}</button>
        </div>
      </div>
      {showFormal && <div className="factor-facets" id="factor-facets" hidden={!more}>
        {index.classOptions.length > 0 && <LibraryFilter label={uiText('Asset class')} options={index.classOptions} counts={selection.classCounts} selected={selection.assetClass} onSelect={setAssetClass} display={c => assetClassLabel(c, language)} />}
        <select className="library-split" aria-label={uiText('Split')} value={evidence} onChange={e => setEvidence(e.target.value)}>{SPLITS.map(s => <option key={s} value={s}>{s === 'All' ? uiText('All splits') : uiText(s)} ({splitCounts[s]})</option>)}</select>
        <div className="factor-order">
          <select aria-label={t('Sort factors by', '因子排序字段')} value={sort.key} onChange={e => setSort(nextSort(sort, e.target.value))}>{SORT_COLUMNS.map(c => <option key={c.key} value={c.key}>{uiText(c.label)}</option>)}</select>
          <button type="button" className="abtn abtn--quiet" onClick={() => setSort(nextSort(sort, sort.key))}>{sort.dir === 1 ? t('Ascending ↑', '升序 ↑') : t('Descending ↓', '降序 ↓')}</button>
        </div>
        <LibraryViewControls density={view.density} onDensity={view.setDensity} grouped={view.grouped} onGrouped={view.setGrouped} />
      </div>}
    </div>
    {showFormal && <div className="factor-results">
      {layout === 'list'
        ? <LibraryTable kind="factor" columns={COLUMNS} sections={groups.map(g => ({ id: g.id, heading: g.heading, rows: g.rows.map(row) }))} sort={sort} onSort={key => setSort(nextSort(sort, key))} density={view.density} fadeKey={`${filter}|${selection.assetClass}|${evidence}|${view.grouped}`} footer={footer} />
        : <div className="factor-card-results">
          {groups.filter(g => g.rows.length).map(g => <section key={g.id} aria-label={g.heading?.label ?? t('Factor results', '因子结果')}>
            {g.heading && <h2 className="factor-card-group">{g.heading.label} <span>{g.heading.count}</span> {g.heading.summary}</h2>}
            <ul className="factor-card-grid">{g.rows.map(p => <FactorCard key={p.id} project={p} assetClass={classOf(p)} />)}</ul>
          </section>)}
          <p className="library-end" role="status">{footer}</p>
        </div>}
      <p className="factor-results-note">{t('Rank IC and HAC t use the published validation split. A dash means no value.', 'Rank IC 和 HAC t 使用已发布的验证集；横线表示没有数值。')}</p>
    </div>}
    {(references.length > 0 || invalidReferences) && <ResearchReferences entries={references} invalid={invalidReferences} query={query} layout={layout} />}
    <NewIdeaDialog open={create} onClose={() => setCreate(false)} />
  </div>
}
