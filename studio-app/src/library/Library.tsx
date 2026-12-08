import { getLanguage, translate, uiText } from '../i18n'
import type { WorkspaceSummary } from '../api'
import type { Route } from '../route'
import { FactorLibrary } from './FactorLibrary'
import { RunHistory } from './RunHistory'
import { StrategyLibrary } from './StrategyLibrary'
import { TuningPage } from './Tuning'
import { ResearchLibrary } from '../research/ResearchLibrary'
import { KnowledgeLibrary } from '../research/KnowledgeLibrary'
import { Loading } from '../components/States'
import { factorListHref, ReferenceSelection } from './FactorResearch'
import { LibraryTitle } from './LibraryCards'
import { PageHeader } from '../components/ui/PageHeader'

export type LibraryRoute = Extract<Route, { view: 'factors' | 'runs' | 'strategies' | 'tuning' | 'knowledge' }> | { view: 'research' }

export const isLibraryRoute = (route: Route): route is LibraryRoute =>
  route.view === 'factors' || route.view === 'runs' || route.view === 'strategies' || route.view === 'tuning' || route.view === 'knowledge' || (route.view === 'research' && !route.id)

export const LIBRARY_TITLE: Record<LibraryRoute['view'], string> = { factors: 'Factor library', runs: 'Run history', strategies: 'Strategy library', tuning: 'Tuning tasks', research: 'Research directions', knowledge: 'Knowledge library' }

/** The read-only cross-Project pages: one list, filters on top, click a row to open detail. */
export function LibraryPage({ route, workspace, go, tick = null }: { route: LibraryRoute; workspace: WorkspaceSummary | null; go: (href: string) => void; tick?: Date | null }) {
  if (!workspace) {
    const language = getLanguage()
    const head = route.view === 'factors' && route.section === 'reference'
      ? <PageHeader title={translate(language, 'Research reference', '研究参考')} back={{ href: factorListHref, label: translate(language, 'Back to factor list', '返回因子列表') }} />
      : route.view === 'factors' || route.view === 'strategies'
        ? <LibraryTitle strategy={route.view === 'strategies'} />
        : <PageHeader icon={route.view === 'research' ? 'doc' : route.view === 'knowledge' ? 'folder' : route.view} title={uiText(LIBRARY_TITLE[route.view])} />
    return <div className="pg">{head}<Loading label={uiText('Loading…')} minHeight={240} /></div>
  }
  if (route.view === 'factors') return route.section === 'reference'
    ? <ReferenceSelection workspace={workspace} route={route} />
    : <FactorLibrary workspace={workspace} go={go} />
  if (route.view === 'runs') return <RunHistory workspace={workspace} go={go} />
  if (route.view === 'strategies') return <StrategyLibrary workspace={workspace} go={go} />
  if (route.view === 'research') return <ResearchLibrary workspace={workspace} go={go} />
  if (route.view === 'knowledge') return <KnowledgeLibrary tick={tick} />
  return <TuningPage workspace={workspace} id={route.id} go={go} />
}
