import type { ProjectSnapshot } from '../../api'
import { uiTemplate, uiText, uiValue } from '../../i18n'
import { MetricGrid } from '../../components/workbench'
import { Empty } from '../../components/States'
import { Info } from '../../components/Info'
import { ProjectTuning } from '../../library/Tuning'
import { fn, up } from '../portfolio/pfmt'
import { frontierAbsent, frontierUnavailableReason, PortfolioNoiseFrontierChart } from '../NoiseFrontier'
import { strategyCard } from '../../library/lanes'

/**
 * The Portfolio Study's Session attempts (trials, parameters, hypotheses, validation figures, curves; Restart), then the
 * context blocks. A neighborhood is a context stress, not a search result or a parameter recommendation.
 */
export function StrategyTuning({ project, study, go = () => {} }: { project: ProjectSnapshot; study?: string; go?: (href: string) => void }) {
  const neighborhood = project.portfolioExplorer?.parameterNeighborhood
  const strategy = strategyCard(project, study)
  const evidence = strategy?.evidence
  const studyId = strategy?.studyId
  const adjustment = evidence?.selectionAdjustment
  const statistics = adjustment?.statistics
  const frontier = evidence?.noiseFrontier ?? { ...frontierAbsent(), kind: 'portfolio-net-sharpe' as const }
  return <div className="vstack">
    {studyId && <section className="strategy-attempts" aria-labelledby="strategy-attempts">
      <h2 className="type-section" id="strategy-attempts">{uiText('Session attempts')}</h2>
      <ProjectTuning project={project} go={go} study={studyId} neighborhood={false} />
    </section>}
    <h2 className="type-section">{uiText('Parameter neighborhood')}<Info label={uiText('About the neighborhood')}>{uiText('The neighborhood is context only. Core publishes no selection-adjusted result for individual cells, so their raw rankings and best values are withheld here.')}</Info></h2>
    {neighborhood?.available ? <p>{uiTemplate('{0} predeclared configurations; base {1}.', [neighborhood.policy?.configurationCount ?? '—', neighborhood.policy?.baseConfigurationId ?? '—'])}</p>
      : <Empty title={uiText('No evidence in this Project')}><p>{uiText('No parameter neighborhood is published for this Portfolio Run.')}</p></Empty>}
    <h3 className="type-section">{uiText('Selection-adjusted evidence')}{adjustment && <Info label={uiText('About this adjustment')}>{uiText('This adjustment belongs to the exact base Run and its source-trial family; it does not adjust the neighborhood cells.')}</Info>}</h3>
    {adjustment ? <>
      <p>{uiValue(adjustment.status)} · <span className="mono">{adjustment.method ?? '—'}</span></p>
      <p>{uiValue(adjustment.interpretation)}</p>
      {statistics && <MetricGrid groups={[{ heading: uiText('Validation · development'), label: uiText('Selection-adjusted evidence'), tiles: [
        { label: uiText('Deflated Sharpe probability'), value: up(statistics.deflatedSharpeProbability), metric: 'deflatedSharpe', info: uiText('Core family adjustment; no parameter-selection authority.') },
        { label: uiText('Minimum track record'), value: fn(statistics.minimumTrackRecordObservations, 0), metric: 'minimumTrackRecord', info: uiText('Required observations under the Core adjustment.') },
        { label: uiText('Unique source trials'), value: String(evidence.researchFamily?.uniqueSourceTrials ?? '—'), metric: 'trialsCounted' },
      ]}]} />}
      {adjustment.reason && <p className="small muted">{uiValue(adjustment.reason)}</p>}
    </> : <p>{uiText('No verified selection adjustment is available. No adjusted tuning result can be claimed.')}</p>}
    <h3 className="type-section">{uiText('Selection and noise')}</h3>
    {frontier.status === 'available' ? <PortfolioNoiseFrontierChart frontier={frontier} />
      : <Empty title={uiText('Noise frontier')}><p>{frontierUnavailableReason(frontier)}</p></Empty>}
    <p className="small mono" translate="no">{evidence?.runId ?? '—'}</p>
  </div>
}
