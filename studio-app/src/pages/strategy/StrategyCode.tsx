import type { ProjectSnapshot } from '../../api'
import { uiText } from '../../i18n'
import { Empty } from '../../components/States'
import { primaryMetricLabel } from '../compare/comparisonMetrics'
import { SessionCandidateEditor } from '../FactorEditor'
import { strategyCard } from '../../library/lanes'

/**
 * The strategy's code: the desk's `factors/candidate.py` in its Portfolio Study's Session, through the Factor workbench's
 * editor (Save, Check, counted Run backtest behind preview and second confirmation, Restart for a stale Session).
 */
export function StrategyCode({ project, study }: { project: ProjectSnapshot; study?: string }) {
  const studyId = strategyCard(project, study)?.studyId
  if (!studyId) return <Empty title={uiText('No evidence in this Project')}><p>{uiText('This Project has no Portfolio Study.')}</p></Empty>
  const metric = project.studies.find((s) => s.id === studyId)?.primaryMetric
  return <SessionCandidateEditor project={project} studyId={studyId} recover copy={{
    run: uiText('Run backtest'), confirmTitle: uiText('Run backtest'), placeholder: '',
    value: metric ? primaryMetricLabel(metric) : uiText('Objective value'),
  }} />
}
