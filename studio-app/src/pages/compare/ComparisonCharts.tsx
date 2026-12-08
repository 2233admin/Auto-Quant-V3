import { Select } from '../../components/ui'
import { useState } from 'react'
import { FigureCard, ComparisonFigure } from '../../components/workbench/FigureCard'
import { MetricInfo } from '../../components/MetricInfo'
import { bi, metricEntry } from '../../metrics/catalogue'
import { uiText } from '../../i18n'
import { testVisible } from '../testGate'
import { RUN_LETTERS, type Comparison } from '../../library/runHistoryApi'
import { deltaText, runLabel } from './comparisonCopy'
import { primaryMetricId } from './comparisonMetrics'
import { PairedCurve } from './PairedCurve'

export function ComparisonCharts({ comparison: c }: { comparison: Comparison }) {
  const [group, setGroup] = useState('spread')
  const [reference, ...subjects] = c.runs
  const id = primaryMetricId(reference.primaryMetric)
  const factors = c.factors
  const gated = factors?.map(f => f.points.filter(p => p.split !== 'test' || testVisible(f.protocol, f.summary)))
  // Two Runs keep one pair; more Runs pair each subject with the same grey reference.
  const rows = subjects.map((r, i) => ({ label: subjects.length === 1 ? bi(metricEntry(id).label) : `${RUN_LETTERS[i + 1]} · ${bi(metricEntry(id).label)}`, baseline: reference.primaryValue, subject: r.primaryValue }))
  return <div className="cmp-figures">
    <div className="cmp-primary-figure"><ComparisonFigure title={bi(metricEntry(id).label)} subtitle={uiText('Validation only; common scale.')} label={uiText('FIG A')}
      caption={uiText('The grey baseline and accent subject show measurements under the same protocol, not a new verdict.')}
      baselineLabel={runLabel(0)} subjectLabel={subjects.length === 1 ? runLabel(1) : uiText('Subject Run')}
      rows={rows}
      format={v => deltaText(v ?? null)} /><span className="cmp-figure-help"><MetricInfo id={id} /></span></div>
    {gated && <FigureCard title={uiText('Paired group cumulative curve')} subtitle={uiText('Published cumulative group growth; gross of costs.')} label={uiText('FIG B')} development
      caption={uiText('Grey is baseline; accent is subject. Overlapping forward returns can overstate compounded growth; this is not an executed portfolio.')}
      info={<MetricInfo id="spreadTotalReturn" />} minHeight={220}
      toggle={<label>{uiText('Group')} <Select aria-label={uiText('Group')} value={group} onChange={setGroup}
        options={['spread', 'low', 'middle', 'high'].map(value => ({ value, label: uiText(value) }))} /></label>}
      legend={<span>{c.runs.map((_, i) => runLabel(i) + (i > 1 ? ` (${uiText(i === 2 ? 'dashed' : 'dotted')})` : '')).join(' · ')}</span>}>
      {({ width, height }) => <PairedCurve series={gated} group={group} width={width} height={height} />}
    </FigureCard>}
  </div>
}
