import { Info } from '../components/Info'
import { type MetricId } from '../components/MetricExplanation'
import { translate, uiValue, useLanguage } from '../i18n'
import { num, pct } from '../format'
import type { TearDerived, TearExcessBlock, TearSeriesBlock } from './tearSheetTypes'

type Row = { key: string; name: string; block: TearSeriesBlock; excess?: number | null; relative?: TearExcessBlock; turnover?: number | null }

/**
 * Per-group statistics of one split, exactly as Core published them in `derived`: one row per group, then the universe
 * and the long-short spread. Formatting only; no statistic is computed here. The table scrolls inside its own container.
 * Annualized columns appear only when Core publishes the Study's declared bars per year; Studio never scales a number.
 */
export function TearGroupStats({ derived, scope }: { derived: TearDerived; scope: string }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const rows: Row[] = [
    ...derived.groups.map(g => ({ key: `q${g.group}`, name: `Q${g.group}`, block: g, excess: g.meanExcessPerBar, relative: g.excess, turnover: g.meanTurnover })),
    { key: 'universe', name: tr('Universe', '全体均值'), block: derived.universe },
    { key: 'gross', name: tr('Long-short gross', '多空毛收益'), block: derived.spread.gross },
    ...(derived.spread.net ? [{ key: 'net', name: tr('Long-short net', '多空扣成本'), block: derived.spread.net }] : []),
  ]
  const periodsPerYear = typeof derived.periodsPerYear === 'number' ? derived.periodsPerYear : null
  type Column = { id: MetricId; label: string; cell: (r: Row) => string; title?: (r: Row) => string }
  const annualizedSeries: Column[] = periodsPerYear === null ? [] : [
    { id: 'tearAnnualizedReturn', label: tr('Annualized return', '年化收益'), cell: r => pct(r.block.annualized?.return, 2) },
    { id: 'tearAnnualizedVolatility', label: tr('Annualized volatility', '年化波动率'), cell: r => pct(r.block.annualized?.volatility, 2) },
    { id: 'tearAnnualizedSharpe', label: tr('Annualized Sharpe', '年化夏普'), cell: r => num(r.block.annualized?.sharpe, 2) },
  ]
  const annualizedExcess: Column[] = periodsPerYear === null ? [] : [
    { id: 'tearAnnualizedExcess', label: tr('Annualized excess', '年化超额'), cell: r => r.relative ? pct(r.relative.annualized?.return, 2) : '' },
    { id: 'tearAnnualizedTrackingError', label: tr('Annualized tracking error', '年化跟踪误差'), cell: r => r.relative ? pct(r.relative.annualized?.volatility, 2) : '' },
    { id: 'tearAnnualizedInformationRatio', label: tr('Annualized information ratio', '年化信息比率'), cell: r => r.relative ? num(r.relative.annualized?.informationRatio, 2) : '' },
  ]
  const columns: Column[] = [
    { id: 'tearSeriesMean', label: tr('Mean per bar', '每 K 线均值'), cell: r => pct(r.block.meanPerBar, 3) },
    { id: 'tearSeriesVolatility', label: tr('Volatility per bar', '每 K 线波动率'), cell: r => pct(r.block.volatilityPerBar, 3) },
    { id: 'tearSeriesSharpe', label: tr('Sharpe per bar', '每 K 线夏普'), cell: r => num(r.block.sharpePerBar, 3) },
    ...annualizedSeries,
    { id: 'tearSeriesHacT', label: tr('HAC t', 'HAC t 值'), cell: r => num(r.block.hacTStatistic, 2) },
    { id: 'tearSeriesHitRate', label: tr('Hit rate', '命中率'), cell: r => pct(r.block.hitRate, 1) },
    { id: 'tearMonthlyHitRate', label: tr('Monthly hit rate', '月度命中率'), cell: r => pct(r.block.monthlyHitRate, 1), title: r => tr(`${r.block.months} calendar months`, `${r.block.months} 个自然月`) },
    { id: 'tearSeriesTotalReturn', label: tr('Total return', '总收益'), cell: r => pct(r.block.totalReturn, 2) },
    { id: 'tearSeriesDrawdown', label: tr('Max drawdown', '最大回撤'), cell: r => pct(r.block.maximumDrawdown, 2) },
    // Group-only columns: the universe and spread rows have no such number, so their cells stay empty.
    { id: 'tearMeanExcess', label: tr('Mean excess over universe', '相对全体均值的平均超额'), cell: r => r.excess === undefined ? '' : pct(r.excess, 3) },
    ...(derived.groups.some(g => g.excess) ? [
      { id: 'tearExcessVolatility' as MetricId, label: tr('Excess volatility per bar', '每 K 线超额波动率'), cell: (r: Row) => r.relative ? pct(r.relative.volatilityPerBar, 3) : '' },
      { id: 'tearExcessInformationRatio' as MetricId, label: tr('Information ratio per bar', '每 K 线信息比率'), cell: (r: Row) => r.relative ? num(r.relative.informationRatioPerBar, 3) : '' },
      ...annualizedExcess,
      { id: 'tearExcessDrawdown' as MetricId, label: tr('Excess max drawdown', '超额最大回撤'), cell: (r: Row) => r.relative ? pct(r.relative.maximumDrawdown, 2) : '' },
    ] : []),
    { id: 'tearTurnover', label: tr('Mean turnover', '平均换手率'), cell: r => r.turnover === undefined ? '' : pct(r.turnover, 1) },
  ]
  return <div className="tear-derived">
    <h3 className="h-small">{tr('Per-group statistics', '分组统计')} · {scope}</h3>
    <p className="tear-monotonicity">{tr('Monotonicity across all', '全部')} {derived.groups.length} {tr('groups:', '个分组的单调性：')} <span className="mono">{num(derived.monotonicity, 2)}</span> <Info metric="tearMonotonicity" /></p>
    <div className="tablewrap tear-stats" data-matrix="group-statistics" role="region" tabIndex={0} aria-label={`${tr('Per-group statistics', '分组统计')} · ${scope}`}>
      <table className="tbl">
        <caption className="small muted">{periodsPerYear === null
          ? tr('Per bar, not annualized. Diagnostic only; these numbers do not change the verdict.', '按 K 线计，不年化。仅供诊断，这些数字不改变判定。')
          : tr(`Per-bar columns are per bar; annualized columns use the Study's declared ${periodsPerYear} bars per year. Diagnostic only; these numbers do not change the verdict.`, `每 K 线各列按 K 线计；年化各列使用 Study 声明的每年 ${periodsPerYear} 根 K 线。仅供诊断，这些数字不改变判定。`)}</caption>
        <thead><tr>
          <th scope="col">{tr('Series', '序列')}</th>
          {columns.map(c => <th key={c.id} scope="col" className="r">{c.label} <Info metric={c.id} label={c.label} align="end" /></th>)}
        </tr></thead>
        <tbody>{rows.map(r => <tr key={r.key} data-row={r.key}>
          <th scope="row">{r.name}</th>
          {columns.map(c => <td key={c.id} className="r" title={c.title?.(r)}>{c.cell(r)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="small muted">{tr('Method:', '方法：')} {derived.universe.observations} {tr('bars in', '根 K 线，覆盖')} {derived.universe.months} {tr('calendar months; HAC t uses a Newey-West lag of', '个自然月；HAC t 值使用的 Newey-West 滞后为')} {derived.hacLag} {tr('bars. Excess columns and mean turnover exist for groups only.', '根 K 线。超额各列与平均换手率仅分组行提供。')}</p>
    <p className="small faint">{uiValue(derived.basis)}</p>
  </div>
}
