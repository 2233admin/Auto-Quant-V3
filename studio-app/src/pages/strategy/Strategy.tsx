import { useState } from 'react'
import type { ProjectSnapshot } from '../../api'
import { uiText } from '../../i18n'
import { PaneCard, TabList, TitleCard, useHashTab, WorkbenchShell } from '../../components/workbench'
import type { IconName } from '../../design/icons'
import { PortfolioPage } from '../portfolio/Portfolio'
import { routeHref } from '../../route'
import { DatasetBarsPanel } from '../chart/DatasetBarsPanel'
import { barsTabShown, useDatasetBarsProbe } from '../chart/datasetBars'
import { StrategyTuning } from './StrategyTuning'
import { StrategyAnalyses } from './StrategyAnalyses'
import { StrategyOrigin } from './StrategyOrigin'
import { StrategyCode } from './StrategyCode'
import { StrategyVersions } from './StrategyVersions'
import { strategyCard } from '../../library/lanes'
import './strategy.css'

const TAB_IDS = ['backtest', 'bars', 'code', 'versions', 'tuning', 'analyses'] as const
type Tab = typeof TAB_IDS[number]
const ALIASES: Record<string, Tab> = { 'pf-neighborhood': 'tuning', 'pf-book': 'backtest', 'pf-summary': 'backtest' }

/**
 * The workbench of one Portfolio Study of the Project: `study`, or the Project's first Portfolio Study when the address
 * names none. The Project snapshot projects one Portfolio Run; when it belongs to another Study this workbench shows none.
 */
export function StrategyPage({ project: snapshot, study, go }: { project: ProjectSnapshot; study?: string; go: (href: string) => void }) {
  const strategy = strategyCard(snapshot, study)
  const shownStudy = snapshot.portfolioExplorer?.run?.studyId
  const project = strategy && shownStudy && shownStudy !== strategy.studyId ? { ...snapshot, portfolioExplorer: null } : snapshot
  const [hashTab, selectTab] = useHashTab<Tab>(TAB_IDS, 'backtest', ALIASES)
  // The bars tab is offered once the server answers the bound dataset's bars with anything but 404.
  const bars = barsTabShown(useDatasetBarsProbe(project.id, project.intake != null))
  const tab = hashTab === 'bars' && !bars ? 'backtest' : hashTab
  // Once opened, the code editor stays mounted (hidden on other tabs) so an unsaved draft and hypothesis survive a tab switch.
  const [codeOpened, setCodeOpened] = useState(tab === 'code')
  if (tab === 'code' && !codeOpened) setCodeOpened(true)
  const lifecycle = strategy?.state ?? 'Not available'
  const ICON: Partial<Record<Tab, IconName>> = { backtest: 'runs', code: 'doc', versions: 'versions', tuning: 'tuning', analyses: 'analysis' }
  const LABEL: Record<Tab, string> = { backtest: 'Backtest', bars: 'Price bars', code: 'Code', versions: 'Versions', tuning: 'Tuning', analyses: 'Analyses' }
  const tabs = TAB_IDS.filter(id => id !== 'bars' || bars).map(id => ({ id, icon: ICON[id], label: uiText(LABEL[id]) }))
  return <div className="strategy-workbench">
    <TitleCard title={project.name} subtitle={project.description} backHref={routeHref({ view: 'strategies' })} backLabel={uiText('Back to Strategies')} type={uiText(lifecycle)} micro="STRATEGY" />
    <WorkbenchShell right={<PaneCard label={uiText('Strategy workbench')} tabs={<TabList label={uiText('Strategy sections')} tabs={tabs} active={tab} onSelect={selectTab} />} flush={tab === 'backtest' || tab === 'code'}>
      {tab !== 'code' && <div className="strategy-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'backtest' && <PortfolioPage key={project.id} project={project} go={go} embedded provenance={<StrategyOrigin project={project} study={strategy?.studyId} />} />}
        {tab === 'bars' && <DatasetBarsPanel key={project.id} projectId={project.id} />}
        {tab === 'versions' && <StrategyVersions key={project.id} project={project} study={strategy?.studyId} go={go} />}
        {tab === 'tuning' && <StrategyTuning project={project} study={strategy?.studyId} go={go} />}
        {tab === 'analyses' && <StrategyAnalyses project={project} study={strategy?.studyId} go={go} />}
      </div>}
      {codeOpened && <div className="strategy-panel" role="tabpanel" id="panel-code" aria-labelledby="tab-code" hidden={tab !== 'code'}>
        <StrategyCode key={project.id} project={project} study={strategy?.studyId} />
      </div>}
    </PaneCard>} />
  </div>
}
