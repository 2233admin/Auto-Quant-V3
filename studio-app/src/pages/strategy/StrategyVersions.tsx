import { useState } from 'react'
import type { ProjectSnapshot } from '../../api'
import { uiText } from '../../i18n'
import { SegmentedToggle } from '../../components/workbench'
import { Empty } from '../../components/States'
import { RunHistory } from '../../library/RunHistory'
import { routeHref } from '../../route'
import { FactorVersions } from '../FactorVersions'
import { strategyCard } from '../../library/lanes'

type View = 'code' | 'backtests'

/** Code versions of the Portfolio Study's candidate (list and diff, validation values only) beside the Portfolio Run history. */
export function StrategyVersions({ project, study, go, initial = 'code' }: { project: ProjectSnapshot; study?: string; go: (href: string) => void; initial?: View }) {
  const [view, setView] = useState<View>(initial)
  const strategy = strategyCard(project, study)
  const studyId = strategy?.studyId
  return <div className="vstack strategy-versions">
    <SegmentedToggle label={uiText('Versions')} value={view} onChange={setView}
      options={[{ id: 'code', label: uiText('Code versions') }, { id: 'backtests', label: uiText('Backtests') }]} />
    {view === 'code' ? (studyId
      ? <FactorVersions project={project} studyId={studyId} shownRunId={project.portfolioExplorer?.run?.id ?? ''} others={false}
          runHref={(run) => routeHref({ view: 'run', id: project.id, run })} />
      : <Empty title={uiText('No evidence in this Project')}><p>{uiText('This Project has no Portfolio Study.')}</p></Empty>)
      : <RunHistory workspace={null} go={go} projectId={project.id} lane="Portfolio" revision={strategy?.updatedAt ?? ''} />}
  </div>
}
