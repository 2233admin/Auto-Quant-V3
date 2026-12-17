import { translate, useLanguage } from '../i18n'
import { MetricInfo } from '../components/MetricInfo'
import type { TearDelayHalfLife as HalfLife, TearHalfLifeShape } from './tearSheetTypes'

const SHAPES: Record<TearHalfLifeShape, [string, string]> = {
  decaying: ['Decaying', '衰减'],
  persistent: ['Persistent: no decay over the tested delays', '持续：在已测延迟内不衰减'],
  'sign-reversal': ['Sign reversal', '符号反转'],
  noise: ['Noise: no delay is significant', '噪声：没有显著的延迟'],
  irregular: ['Irregular: no exponential fit', '不规则：指数拟合不成立'],
  'short-sample': ['Short sample', '短样本'],
}

/**
 * The published signal half-life of one split: half-life with its bootstrap interval, shape, half-IC window and fit.
 * Formatting only. A Run whose Judge published an older tear sheet shows the not-published line.
 */
export function TearDelayHalfLife({ record, maximumLag }: { record: HalfLife | null | undefined; maximumLag: number }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const title = tr('Signal half-life', '信号半衰期')
  if (!record) return <div className="tear-derived tear-unpublished" data-figure="tearDelayHalfLife">
    <h3 className="h-small">{title} <MetricInfo id="tearDelayHalfLife" /></h3>
    <p className="muted">{tr("Not published by this Run's Judge.", '本次运行的 Judge 未发布此证据。')}</p>
  </div>
  const bars = (v: number | null | undefined) => v == null ? '—' : `${v.toFixed(1)} ${tr('bars', '根 K 线')}`
  const [shapeEn, shapeZh] = SHAPES[record.shape] ?? [record.shape, record.shape]
  const level = `${Math.round(record.confidence * 100)}%`
  const interval = record.status !== 'estimated' ? null
    : `${bars(record.lowerBars)} – ${record.upperBars == null ? tr('unbounded', '无界') : bars(record.upperBars)}`
  const beyond = record.halfLifeBars != null && record.halfLifeBars > maximumLag
  return <div className="tear-derived tear-half-life" data-figure="tearDelayHalfLife">
    <h3 className="h-small">{title} <MetricInfo id="tearDelayHalfLife" /></h3>
    <dl className="tear-half-life-grid">
      <div><dt>{tr('Half-life', '半衰期')}</dt><dd className="mono">{bars(record.halfLifeBars)}</dd>
        {interval && <dd className="small muted">{level} {tr('interval', '区间')} {interval}</dd>}</div>
      <div><dt>{tr('Shape', '形态')}</dt><dd>{tr(shapeEn, shapeZh)}</dd></div>
      <div><dt>{tr('Half-IC window', '半 IC 窗口')}</dt><dd className="mono">{record.halfIcDelayBars == null ? '—' : `≤ ${record.halfIcDelayBars} ${tr('bars late', '根 K 线延迟')}`}</dd></div>
      <div><dt>{tr('Fit', '拟合')}</dt><dd className="mono">{record.fit ? `R² ${record.fit.r2.toFixed(2)}` : '—'}</dd>
        <dd className="small muted">{record.bars} {tr('bars', '根 K 线')}{record.blockBars ? ` · ${tr('block', '块长')} ${record.blockBars}` : ''}{record.bootstrapSamples ? ` · ${record.bootstrapSamples} ${tr('draws', '次重采样')}` : ''}</dd></div>
    </dl>
    {record.status === 'short-sample' && <p className="muted small">{tr('Fewer than 60 bars in this split; no estimate.', '本划分少于 60 根 K 线，不做估计。')}</p>}
    {beyond && <p className="muted small">{tr(`The half-life lies beyond the largest tested delay (${maximumLag}); it is an extrapolation.`, `半衰期超过已测的最大延迟（${maximumLag}），属于外推。`)}</p>}
    {record.status === 'estimated' && record.upperBars == null && <p className="muted small">{tr('Some resamples did not decay, so the upper bound is unbounded.', '部分重采样不衰减，因此上界无界。')}</p>}
  </div>
}
