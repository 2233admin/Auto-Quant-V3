import { useState } from 'react'
import { translate, useLanguage } from '../i18n'
import { when } from '../format'
import { MetricInfo, type MetricId } from '../components/MetricInfo'
import type { TearCrossSection as CrossSection, TearCrossSectionAsset } from './tearSheetTypes'

/** Rows kept at each end of a long cross-section before the gap row. */
const EDGE = 10

/** The top and bottom `EDGE` rows of a long published list, or all of it. Slicing only: nothing is re-ranked or filtered. */
export function crossSectionRows(assets: TearCrossSectionAsset[], showAll: boolean) {
  if (showAll || assets.length <= 2 * EDGE) return { top: assets, bottom: [] as TearCrossSectionAsset[], hidden: 0 }
  return { top: assets.slice(0, EDGE), bottom: assets.slice(-EDGE), hidden: assets.length - 2 * EDGE }
}

/** A factor keeps its own scale: fixed decimals in the ordinary range, exponent notation for very small or large values. */
const factorText = (v: number | null | undefined) => typeof v !== 'number' || !Number.isFinite(v) ? '—'
  : v !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e6) ? v.toExponential(3) : v.toFixed(4)

/** The latest cross-section as Core published it; the show-all state lives here. */
export function TearCrossSection({ cross }: { cross: CrossSection | null | undefined }) {
  const [showAll, setShowAll] = useState(false)
  return <TearCrossSectionView cross={cross} showAll={showAll} onToggle={() => setShowAll(v => !v)} />
}

/**
 * Factor values on the last bar that has them: rank, asset, value and group, exactly as published. No outcome exists for
 * that bar, and the list is diagnostic, not a trade list. A long list shows its two ends around a labelled gap row; the
 * table scrolls inside its own container.
 */
export function TearCrossSectionView({ cross, showAll, onToggle }: { cross: CrossSection | null | undefined; showAll: boolean; onToggle?: () => void }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const heading = tr('Latest cross-section', '最新一期截面')
  if (!cross) return <div className="tear-derived tear-cross" data-block="latest-cross-section">
    <h3 className="h-small">{heading}</h3><p className="muted">{tr("Not published by this Run's Judge.", '本次运行的 Judge 未发布此证据。')}</p>
  </div>
  const where = cross.split === 'train' ? tr('in the train split', '位于训练集')
    : cross.split === 'validation' ? tr('in the validation split', '位于验证集')
    : cross.split === 'test' ? tr('in the test split', '位于测试集')
    : tr('outside the evaluated splits', '不在已评估的数据划分内')
  const { top, bottom, hidden } = crossSectionRows(cross.assets, showAll)
  const long = cross.assets.length > 2 * EDGE
  const columns: { id: MetricId; label: string }[] = [
    { id: 'tearCrossFactor', label: tr('Factor value', '因子值') },
    { id: 'tearCrossGroup', label: tr('Group', '分组') },
  ]
  const rankLabel = tr('Rank', '排名')
  const row = (a: TearCrossSectionAsset) => <tr key={`${a.rank}:${a.asset}`} data-asset={a.asset}>
    <td className="r mono">{a.rank}</td>
    <th scope="row" translate="no">{a.asset}</th>
    <td className="r mono">{factorText(a.factor)}</td>
    <td className="r">{a.group == null ? '—' : `Q${a.group}`}</td>
  </tr>
  return <div className="tear-derived tear-cross" data-block="latest-cross-section">
    <h3 className="h-small">{heading}</h3>
    <p className="tear-cross-head">{tr('Bar (UTC)', 'K 线时间（UTC）')} <span className="mono">{when(cross.timestamp)}</span> · {where} · {cross.total} {tr('assets', '个标的')} · {cross.quantiles} {tr('groups', '个分组')} <MetricInfo id="tearQuantiles" /></p>
    <p className="small muted">{tr('Factor values only, with no outcome or return. The list is diagnostic and is not a recommendation to trade.', '仅为因子值，不含任何结果或收益。此列表仅供诊断，不构成交易建议。')}</p>
    {long && <p className="small"><button type="button" className="wb-link" aria-expanded={showAll} onClick={onToggle}>
      {showAll ? tr('Show the top and bottom 10 only', '只显示前 10 与后 10 个标的') : tr(`Show all ${cross.assets.length} assets`, `显示全部 ${cross.assets.length} 个标的`)}
    </button></p>}
    <div className="tablewrap tablewrap--tall tear-stats">
      <table className="tbl">
        <caption className="small muted">{tr('Rank 1 is the highest factor; Q1 is the lowest-factor group. A dash: the bar could not be grouped.', '排名 1 为因子最高；Q1 为因子最低组。短横：该 K 线无法分组。')}</caption>
        <thead><tr>
          <th scope="col" className="r">{rankLabel} <MetricInfo id="tearCrossRank" label={rankLabel} align="end" /></th>
          <th scope="col">{tr('Asset', '标的')}</th>
          {columns.map(c => <th key={c.id} scope="col" className="r">{c.label} <MetricInfo id={c.id} label={c.label} align="end" /></th>)}
        </tr></thead>
        <tbody>
          {top.map(row)}
          {hidden > 0 && <tr className="tear-cross-gap" data-gap={hidden}><td colSpan={4} className="small muted">
            {tr(`… ${hidden} assets between rank ${top.at(-1)?.rank} and rank ${bottom[0]?.rank} not shown …`, `…… 排名 ${top.at(-1)?.rank} 与排名 ${bottom[0]?.rank} 之间的 ${hidden} 个标的未显示 ……`)}
          </td></tr>}
          {bottom.map(row)}
        </tbody>
      </table>
    </div>
  </div>
}
