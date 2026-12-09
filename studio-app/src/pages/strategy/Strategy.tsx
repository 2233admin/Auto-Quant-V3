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
import './strategy.css'

const TAB_IDS = ['backtest', 'bars', 'code', 'versions', 'tuning', 'analyses'] as const
type Tab = typeof TAB_IDS[number]
const ALIASES: Record<string, Tab> = { 'pf-neighborhood': 'tuning', 'pf-book': 'backtest', 'pf-summary': 'backtest' }

export function StrategyPage({ project, go }: { project: ProjectSnapshot; go: (href: string) => void }) {
  const [hashTab, selectTab] = useHashTab<Tab>(TAB_IDS, 'backtest', ALIASES)
  // The bars tab is offered once the server answers the bound dataset's bars with anything but 404.
  const bars = barsTabShown(useDatasetBarsProbe(project.id, project.intake != null))
  const tab = hashTab === 'bars' && !bars ? 'backtest' : hashTab
  // Once opened, the code editor stays mounted (hidden on other tabs) so an unsaved draft and hypothesis survive a tab switch.
  const [codeOpened, setCodeOpened] = useState(tab === 'code')
  if (tab === 'code' && !codeOpened) setCodeOpened(true)
  const lifecycle = project.library?.strategy?.state ?? 'Not available'
  const ICON: Partial<Record<Tab, IconName>> = { backtest: 'runs', code: 'doc', versions: 'versions', tuning: 'tuning', analyses: 'analysis' }
  const LABEL: Record<Tab, string> = { backtest: 'Backtest', bars: 'Price bars', code: 'Code', versions: 'Versions', tuning: 'Tuning', analyses: 'Analyses' }
  const tabs = TAB_IDS.filter(id => id !== 'bars' || bars).map(id => ({ id, icon: ICON[id], label: uiText(LABEL[id]) }))
  return <div className="strategy-workbench">
    <TitleCard title={project.name} subtitle={project.description} backHref={routeHref({ view: 'strategies' })} backLabel={uiText('Back to Strategies')} type={uiText(lifecycle)} micro="STRATEGY" />
    <WorkbenchShell right={<PaneCard label={uiText('Strategy workbench')} tabs={<TabList label={uiText('Strategy sections')} tabs={tabs} active={tab} onSelect={selectTab} />} flush={tab === 'backtest' || tab === 'code'}>
      {tab !== 'code' && <div className="strategy-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'backtest' && <PortfolioPage key={project.id} project={project} go={go} embedded provenance={<StrategyOrigin project={project} />} />}
        {tab === 'bars' && <DatasetBarsPanel key={project.id} projectId={project.id} />}
        {tab === 'versions' && <StrategyVersions key={project.id} project={project} go={go} />}
        {tab === 'tuning' && <StrategyTuning project={project} go={go} />}
        {tab === 'analyses' && <StrategyAnalyses project={project} go={go} />}
      </div>}
      {codeOpened && <div className="strategy-panel" role="tabpanel" id="panel-code" aria-labelledby="tab-code" hidden={tab !== 'code'}>
        <StrategyCode key={project.id} project={project} />
      </div>}
    </PaneCard>} />
  </div>
}
