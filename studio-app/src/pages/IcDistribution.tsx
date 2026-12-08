import { Info } from '../components/Info'
import { MetricExplanation, type MetricId } from '../components/MetricExplanation'
import { Select } from '../components/ui'
import { useState } from 'react'
import { translate, useLanguage } from '../i18n'
import type { FactorDiagnostics, FactorIcKind, FactorSplit } from '../api'
import { num, pct } from '../format'
import { CompactTile, CompactTileGrid } from '../components/CompactTile'
import { FigureCard, SegmentedToggle } from '../components/workbench'
import { gatedSplits, studyTestVisible, TEST_HIDDEN_NOTE } from './testGate'
import { TearSheetPlot } from './TearSheetPlot'

type Kind = 'rank' | 'pearson'

const int = (v: number) => v.toLocaleString('en-US')
const edge = (v: number) => Math.abs(v) < 1e-12 ? '0' : v.toFixed(3)
const count = (v: number) => Number.isInteger(v) ? String(v) : v.toFixed(1)

/**
 * Distribution of the published per-bar IC at the primary horizon: tiles for both IC kinds, then the histogram and the
 * autocorrelation of the chosen kind. Every number is read from `icDistribution`; nothing is computed here. Renders
 * nothing when the Core did not publish the block. Test numbers follow the page's one visibility rule.
 */
export function IcDistribution({ study }: { study: FactorDiagnostics }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const [chosen, setChosen] = useState<FactorSplit>('validation')
  const [kind, setKind] = useState<Kind>('rank')
  const dist = study.icDistribution
  if (!dist) return null
  const allowed = gatedSplits(study, ['train', 'validation', 'test'] as const).filter(s => dist.splits.some(x => x.split === s))
  const split = allowed.includes(chosen) ? chosen : allowed.includes('validation') ? 'validation' : allowed[0]
  const data = dist.splits.find(s => s.split === split)
  if (!data) return null
  const splitName = (s: FactorSplit) => s === 'validation' ? tr('Validation', '验证集') : s === 'train' ? tr('Train', '训练集') : tr('Test audit', '测试审计')
  const kinds: { id: Kind; name: string; data: FactorIcKind; mean: MetricId; std: MetricId }[] = [
    { id: 'rank', name: tr('Rank IC', '秩 IC'), data: data.rank, mean: 'meanRankIc', std: 'rankIcStd' },
    { id: 'pearson', name: tr('Pearson IC', 'Pearson IC'), data: data.pearson, mean: 'meanPearsonIc', std: 'pearsonIcStd' },
  ]
  const shown = kinds.find(k => k.id === kind)!
  const scope = `${shown.name} · ${splitName(split)} · ${tr('primary horizon', '主预测周期')} ${dist.horizon} ${tr('bars', '根 K 线')}`
  const threshold = String(dist.tailThreshold)
  const warning = kinds.some(k => k.data.shortSample) || shown.data.autocorrelation.some(p => p.shortSample)
  const published = tr('Published diagnostics', '已发布的诊断')
  const { binEdges, counts } = shown.data.histogram
  const ranges = counts.map((_, i) => `[${edge(binEdges[i])}, ${edge(binEdges[i + 1])}${i === counts.length - 1 ? ']' : ')'}`)
  const lags = shown.data.autocorrelation
  const first = lags[0], last = lags.at(-1)
  return <div className="ic-distribution">
    <div className="ic-distribution-controls">
      <label>{tr('Evidence split', '证据划分')} <Select aria-label={tr('IC distribution split', 'IC 分布的数据划分')} value={split} onChange={next => setChosen(next as FactorSplit)}
        options={allowed.map(s => ({ value: s, label: splitName(s) }))} /></label>
      <SegmentedToggle label={tr('IC kind for the histogram and autocorrelation', '直方图与自相关使用的 IC 类型')} value={kind} onChange={setKind}
        options={[{ id: 'rank', label: kinds[0].name }, { id: 'pearson', label: kinds[1].name }]} />
    </div>
    {!studyTestVisible(study) && <p className="muted small">{TEST_HIDDEN_NOTE}</p>}
    {warning && <p role="status">{tr('Short sample: one or more statistics of this split have fewer than', '短样本：该数据划分至少一项统计的有效观测少于')} {dist.minimumSampleBars} {tr('bars or pairs.', '根 K 线或配对。')} <Info metric="tearSample" /></p>}
    <div className="hm">
      {kinds.map(k => <div className="hm-split" key={k.id}>
        <h3 className="hm-title">{k.name} · {splitName(split)} · {tr('primary horizon', '主预测周期')} {dist.horizon}</h3>
        <CompactTileGrid label={`${k.name} · ${splitName(split)}`}>
          <CompactTile label={tr('IC mean', 'IC 均值')} value={num(k.data.mean, 4)} metric={k.mean} />
          <CompactTile label={tr('IC std', 'IC 标准差')} value={num(k.data.standardDeviation, 4)} metric={k.std} />
          <CompactTile label={tr(`Share above +${threshold}`, `高于 +${threshold} 的占比`)} value={pct(k.data.shareAbove, 1)} metric="icTailShare" />
          <CompactTile label={tr(`Share below −${threshold}`, `低于 −${threshold} 的占比`)} value={pct(k.data.shareBelow, 1)} metric="icTailShare" />
          <CompactTile label={tr('Observations', '观测数')} value={int(k.data.observations)} tone={k.data.shortSample ? 'weak' : 'neutral'} toneReason={k.data.shortSample ? 'below min' : undefined}
            info={<p>{tr('Bars with a published IC in this split. Fewer than', '该数据划分内有已发布 IC 的 K 线数。少于')} {dist.minimumSampleBars} {tr('is marked as a short sample.', '时标记为短样本。')}</p>} metric="observations" />
        </CompactTileGrid>
      </div>)}
    </div>
    <FigureCard title={tr('IC histogram', 'IC 分布直方图')} subtitle={scope} label={published} development minHeight={185}
      caption={`${tr('Bars above', '高于')} +${threshold} / ${tr('below', '低于')} −${threshold}: ${pct(shown.data.shareAbove, 1)} / ${pct(shown.data.shareBelow, 1)}; ${int(shown.data.observations)} ${tr('bars.', '根 K 线。')}`}
      info={<><MetricExplanation id="icHistogram" /><p className="faint">{dist.basis}</p></>}
      table={<table className="tbl">
        <thead><tr><th>{tr('IC range', 'IC 区间')}</th><th className="r">{tr('Bars', 'K 线数')}</th></tr></thead>
        <tbody>{ranges.map((range, i) => <tr key={i}><th scope="row">{range}</th><td className="r">{int(counts[i])}</td></tr>)}</tbody>
      </table>}>
      {size => <TearSheetPlot {...size} labels={ranges} edges={binEdges.map(edge)} series={[{ name: tr('Bars', 'K 线数'), values: counts }]} bars format={count} />}
    </FigureCard>
    <FigureCard title={tr('IC autocorrelation', 'IC 自相关')} subtitle={scope} label={published} development minHeight={185}
      caption={`${tr('Lag 1 / lag', '滞后 1 / 滞后')} ${last?.lag ?? dist.maximumLag}: ${num(first?.value, 3)} / ${num(last?.value, 3)}; ${tr('pairs', '配对数')} ${first ? int(first.observations) : '—'} / ${last ? int(last.observations) : '—'}.`}
      info={<MetricExplanation id="icAutocorrelation" />}
      table={<table className="tbl">
        <thead><tr><th className="r">{tr('Lag (rows)', '滞后（行）')}</th><th className="r">{tr('Autocorrelation', '自相关')}</th><th className="r">{tr('Pairs', '配对数')}</th></tr></thead>
        <tbody>{lags.map(p => <tr key={p.lag}><th scope="row" className="r">{p.lag}</th><td className="r">{num(p.value, 4)}</td><td className="r">{int(p.observations)}{p.shortSample ? ` · ${tr('short sample', '短样本')}` : ''}</td></tr>)}</tbody>
      </table>}>
      {size => <TearSheetPlot {...size} labels={lags.map(p => String(p.lag))} series={[{ name: tr('IC autocorrelation', 'IC 自相关'), values: lags.map(p => p.value) }]} bars />}
    </FigureCard>
  </div>
}
