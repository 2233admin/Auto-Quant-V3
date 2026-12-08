import { uiTemplate, uiText, uiValue } from '../i18n'
import type { RankSummary } from '../api'
import { num } from '../format'
import type { MetricGroup } from './workbench/MetricGrid'

export type HeadlineSplit = {
  /** e.g. "Validation" */
  name: string
  role: string
  summary: RankSummary
}

/** Optional context from the Run's own protocol (`protocol.semantics`). */
export type Definitions = { inference?: string; measure?: string }

const int = (v: number) => v.toLocaleString('en-US')

/** Project exactly the splits supplied by the caller, which owns test-audit visibility. */
export function headlineGroups(splits: readonly HeadlineSplit[], horizon: number, defs?: Definitions): MetricGroup[] {
  const measure = defs?.measure ? <p>{defs.measure}</p> : undefined
  const inference = defs?.inference ? <p>{defs.inference}</p> : undefined
  return splits.map(({ name, role, summary: s }) => {
    const splitName = uiText(name)
    const weak = s.sufficient === false
    return {
      heading: `${splitName} · ${uiValue(role)} · ${horizon}${uiText("-bar horizon")}`,
      label: uiTemplate("{0} headline figures", [splitName]),
      tiles: [
        { label: uiText("Mean rank IC"), value: num(s.meanRankIc, 4), info: measure, metric: 'meanRankIc' },
        { label: uiText("Mean Pearson IC"), value: num(s.meanPearsonIc, 4), metric: 'meanPearsonIc' },
        { label: uiText("Rank IC std"), value: num(s.rankIcStandardDeviation, 3), note: uiText("per-bar"), metric: 'rankIcStd' },
        { label: uiText("Rank IC IR"), value: num(s.rankIcir, 3), metric: 'rankIcir' },
        { label: uiText("Pearson IC IR"), value: num(s.pearsonIcir, 3), metric: 'pearsonIcir' },
        { label: uiText("Hit rate"), value: num(s.rankHitRate, 3), metric: 'rankHitRate' },
        { label: uiText("HAC t"), value: num(s.hacTStatistic, 2), info: inference, metric: 'hacT' },
        { label: uiText("HAC p"), value: num(s.hacNormalPValue, 3), note: uiText("two-sided"), info: inference, metric: 'hacP' },
        {
          label: uiText("Observations"),
          value: int(s.observations),
          note: uiTemplate("min {0}", [int(s.minimumObservations)]),
          tone: weak ? 'weak' : 'neutral',
          toneReason: weak ? 'below min' : undefined,
          metric: 'observations',
        },
      ],
    }
  })
}
