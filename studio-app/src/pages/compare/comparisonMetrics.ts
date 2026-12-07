import type { Comparison, SetMetric } from '../../library/runHistoryApi'
import { bi, metricEntry, type MetricId } from '../../metrics/catalogue'
import { testVisible } from '../testGate'

export const primaryMetricId = (metric: string): MetricId => ({ validation_mean_ic: 'meanRankIc', validation_net_sharpe: 'netSharpe' }[metric] as MetricId | undefined) ?? 'primaryObjective'
/** A custom objective with no catalogue entry keeps its Study-authored name. */
export function primaryMetricLabel(metric: string): string {
  const id = primaryMetricId(metric)
  return id === 'primaryObjective' ? metric : bi(metricEntry(id).label)
}
const FACTOR_IDS: Record<string, MetricId> = { meanRankIc: 'meanRankIc', rankIcir: 'rankIcir', hacTStatistic: 'hacT', hacNormalPValue: 'hacP', rankHitRate: 'rankHitRate', observations: 'observations' }
export type MetricRow = SetMetric & { id: MetricId; scopeLabel: string }

/** Core metric rows with catalogue ids. Test-audit rows need every Run to pass testGate again in the browser. */
export function comparisonMetrics(c: Comparison): MetricRow[] {
  if (c.status !== 'comparable') return []
  const auditVisible = !!c.factors?.length && c.factors.every(f => testVisible(f.protocol, f.summary))
  return c.metrics.filter(m => m.scope === 'validation' || auditVisible).map(m => ({
    ...m,
    id: m.source === 'objective' ? primaryMetricId(m.metric) : m.source === 'factorSummary' ? FACTOR_IDS[m.metric] ?? 'primaryObjective' : m.metric as MetricId,
    scopeLabel: m.scope === 'validation' ? 'Validation' : 'Test audit',
  }))
}
