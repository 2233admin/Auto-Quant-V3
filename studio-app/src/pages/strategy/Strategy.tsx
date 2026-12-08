import { useState } from 'react'
import type { ProjectSnapshot } from '../../api'
import { uiText } from '../../i18n'
import { Chip } from '../../components/ui'
import { PageHeader } from '../../components/ui/PageHeader'
import { PaneCard, TabList, useHashTab, WorkbenchShell } from '../../components/workbench'
import { PortfolioPage } from '../portfolio/Portfolio'
import { routeHref } from '../../route'
import { StrategyTuning } from './StrategyTuning'
import { StrategyAnalyses } from './StrategyAnalyses'
import { StrategyOrigin } from './StrategyOrigin'
import { StrategyCode } from './StrategyCode'
import { StrategyVersions } from './StrategyVersions'
import './strategy.css'

const TAB_IDS = ['backtest', 'code', 'versions', 'tuning', 'analyses'] as const
type Tab = typeof TAB_IDS[number]
const ALIASES: Record<string, Tab> = { 'pf-neighborhood': 'tuning', 'pf-book': 'backtest', 'pf-summary': 'backtest' }

export function StrategyPage({ project, go }: { project: ProjectSnapshot; go: (href: string) => void }) {
  const [tab, selectTab] = useHashTab<Tab>(TAB_IDS, 'backtest', ALIASES)
  // Once opened, the code editor stays mounted (hidden on other tabs) so an unsaved draft and hypothesis survive a tab switch.
  const [codeOpened, setCodeOpened] = useState(tab === 'code')
  if (tab === 'code' && !codeOpened) setCodeOpened(true)
  const lifecycle = project.library?.strategy?.state ?? 'Not available'
  const ICON = { backtest: 'runs', code: 'doc', versions: 'versions', tuning: 'tuning', analyses: 'analysis' } as const
  const tabs = TAB_IDS.map(id => ({ id, icon: ICON[id], label: uiText(({ backtest: 'Backtest', code: 'Code', versions: 'Versions', tuning: 'Tuning', analyses: 'Analyses' })[id]) }))
  return <div className="strategy-workbench">
    <PageHeader back={{ href: routeHref({ view: 'strategies' }), label: uiText('Back to Strategies') }}
      title={<span translate="no" title={project.name}>{project.name}</span>} description={<span translate="no" title={project.description}>{project.description}</span>}
      actions={<Chip size="xs">{uiText(lifecycle)}</Chip>} />
    <WorkbenchShell right={<PaneCard label={uiText('Strategy workbench')} tabs={<TabList label={uiText('Strategy sections')} tabs={tabs} active={tab} onSelect={selectTab} />} flush={tab === 'backtest' || tab === 'code'}>
      {tab !== 'code' && <div className="strategy-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'backtest' && <PortfolioPage key={project.id} project={project} go={go} embedded provenance={<StrategyOrigin project={project} />} />}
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
