import { useEffect, useState, type ReactNode } from 'react'
import { ApiError, getJson, type ProjectSnapshot } from '../../api'
import { uiTemplate, uiText } from '../../i18n'
import { Notice } from '../../Notice'
import { routeHref } from '../../route'
import { ChartCard, SegmentedToggle, StatChips, Tabs, useHashTab, type Stat, type TabDef } from '../../components/workbench'
import { RunSelect } from '../run/RunSelect'
import { otherLaneOf } from '../run/runTypes'
import { ExcursionBars, fmtMoney, fmtNum, fmtPct, ReportCurve, TradeHistogram, type Scale } from './ReportCharts'
import {
  isUnavailable,
  PERIODS,
  reportQuery,
  testVisibleIn,
  type CalendarRow,
  type EpisodePage,
  type ExtremeTable,
  type Period,
  type PerformanceLayer,
  type Split,
  type SplitReport,
  type StrategyReport,
  type TradeColumn,
} from './reportTypes'
import './report.css'

export const REPORT_TABS = ['performance', 'trades', 'extremes', 'periodic', 'list'] as const
export type ReportTab = (typeof REPORT_TABS)[number]
const PAGE_SIZES = [20, 50, 100, 500]
const SPLIT_LABEL: Record<Split, string> = { train: 'Train', validation: 'Validation', test: 'Test' }

/** Plain-language reading of the reason codes Core uses for an unavailable section; the code itself is always shown. */
const REASONS: Record<string, string> = {
  'legacy-run-without-position-episodes': 'This Run predates position-episode evidence, so it has no trades to analyse.',
  'date-only-decision-bars': 'Decision bars are dates only, so there is no hour of day.',
  'target-weight-simulator-has-no-intrabar-fill-path': 'The target-weight simulator has no intrabar fill path, so intrabar price excursions do not exist.',
  'selection-adjustment-uses-validation-only': 'Deflated Sharpe is computed on the validation (selection) split only.',
}

/** A section Core reports as unavailable: what, why in words when known, and Core's reason code verbatim. */
export function Unavailable({ what, reason }: { what: string; reason: string }) {
  return (
    <p className="rpt-unavailable" data-reason={reason}>
      <strong>{uiTemplate('{0} is not available.', [what])}</strong>{' '}
      {REASONS[reason] && <span>{uiText(REASONS[reason])} </span>}
      <span className="muted">{uiText('Core reason:')} </span><code translate="no">{reason}</code>
    </p>
  )
}

const pc = (v: number | null | undefined) => fmtPct(v)
const n2 = (v: number | null | undefined) => fmtNum(v, 2)
const n3 = (v: number | null | undefined) => fmtNum(v, 3)
const int = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US') : '—')
const rate = (v: number | null | undefined) => fmtPct(v, 1).replace(/^\+/, '')

function splitStats(s: SplitReport): Stat[] {
  const net = s.performance.net
  const dsr = s.metrics.deflatedSharpe
  return [
    { label: uiText('Net total return'), value: pc(net.totalReturn), signed: true, focal: true, metric: 'netTotalReturn' },
    { label: uiText('Net Sharpe'), value: n2(net.sharpe), signed: true, metric: 'netSharpe' },
    { label: uiText('Max drawdown'), value: pc(net.maximumDrawdown), metric: 'maxDrawdown' },
    { label: uiText('Calmar'), value: n2(s.metrics.calmar.value), metric: 'calmar' },
    { label: uiText('Recovery factor'), value: n2(s.metrics.recoveryFactor.value) },
    { label: uiText('Omega'), value: n2(s.metrics.omega.value) },
    { label: uiText('Profit factor'), value: n2(s.metrics.profitFactor.value) },
    { label: uiText('Expectancy'), value: fmtPct(s.metrics.expectancy.value, 3), signed: true },
    ...(isUnavailable(dsr) ? [] : [{ label: uiText('Deflated Sharpe'), value: n3(dsr.statistics.deflatedSharpeProbability), hint: uiTemplate('{0} effective trials', [dsr.family.effectiveTrials]), metric: 'deflatedSharpe' as const }]),
  ]
}

const LAYER_ROWS: [keyof PerformanceLayer, string, (v: number | null | undefined) => string][] = [
  ['totalReturn', 'Total return', pc],
  ['annualReturn', 'Annual return', pc],
  ['annualVolatility', 'Annual volatility', pc],
  ['sharpe', 'Sharpe', n2],
  ['sortino', 'Sortino', n2],
  ['maximumDrawdown', 'Maximum drawdown', pc],
  ['calmar', 'Calmar', n2],
  ['positiveRate', 'Positive bars', (v) => rate(v)],
  ['expectedShortfall95', 'Expected shortfall 95%', pc],
  ['benchmarkBeta', 'Benchmark beta', n2],
  ['activeAnnualReturn', 'Active annual return', pc],
  ['trackingError', 'Tracking error', pc],
  ['informationRatio', 'Information ratio', n2],
  ['observations', 'Observations', int],
]

function PerformanceTable({ s }: { s: SplitReport }) {
  const bench = s.performance.benchmark
  const layers: [string, PerformanceLayer | null][] = [['Gross', s.performance.gross], ['Net', s.performance.net], ['Benchmark', isUnavailable(bench) ? null : bench]]
  return (
    <>
      <div className="tablewrap">
        <table className="tbl rpt-tbl rpt-compact">
          <thead><tr><th scope="col">{uiText('Measure')}</th>{layers.map(([name]) => <th key={name} scope="col" className="r">{uiText(name)}</th>)}</tr></thead>
          <tbody>
            {LAYER_ROWS.map(([key, label, f]) => (
              <tr key={key}><th scope="row">{uiText(label)}</th>{layers.map(([name, layer]) => <td key={name} className="r num">{layer ? f(layer[key] as number | null) : '—'}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">{uiText('Gross and net are the Judge&apos;s published values; the benchmark layer is derived from the Mandate benchmark with the same Core metrics.')}</p>
      {isUnavailable(bench) && <Unavailable what={uiText('The benchmark layer')} reason={bench.reason} />}
    </>
  )
}

function CurveTable({ s, scale }: { s: SplitReport; scale: Scale }) {
  const money = scale === 'regular'
  return (
    <table className="tbl rpt-tbl">
      <thead><tr><th scope="col">{uiText('Date')}</th><th scope="col" className="r">{uiText('Net')}</th><th scope="col" className="r">{uiText('Gross')}</th><th scope="col" className="r">{uiText('Benchmark')}</th><th scope="col" className="r">{uiText('Drawdown')}</th><th scope="col" className="r">{uiText('Run-up')}</th></tr></thead>
      <tbody>
        {s.curve.points.map((p) => (
          <tr key={p.timestamp}>
            <th scope="row" className="mono">{p.timestamp}</th>
            <td className="r num">{money ? fmtMoney(p.netPnl) : pc(p.netGrowth - 1)}</td>
            <td className="r num">{money ? fmtMoney(p.grossPnl) : pc(p.grossGrowth - 1)}</td>
            <td className="r num">{money ? fmtMoney(p.benchmarkPnl) : pc(p.benchmarkGrowth - 1)}</td>
            <td className="r num">{pc(p.drawdown)}</td>
            <td className="r num">{pc(p.runup)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Legend() {
  return (
    <ul className="rpt-legend" aria-label={uiText('Legend')}>
      <li><i className="rpt-sw rpt-sw-net" aria-hidden="true" />{uiText('Net (after costs)')}</li>
      <li><i className="rpt-sw rpt-sw-gross" aria-hidden="true" />{uiText('Gross (no cost)')}</li>
      <li><i className="rpt-sw rpt-sw-bench" aria-hidden="true" />{uiText('Benchmark (Mandate, constant weight)')}</li>
      <li><i className="rpt-sw rpt-sw-dd" aria-hidden="true" />{uiText('Drawdown')} · <i className="rpt-sw rpt-sw-ru" aria-hidden="true" />{uiText('Run-up')}</li>
    </ul>
  )
}

function Performance({ report, s, episodes, scale, onScale }: { report: StrategyReport; s: SplitReport; episodes: EpisodePage | null; scale: Scale; onScale: (s: Scale) => void }) {
  const ex = s.metrics.excursion
  const rows = episodes?.rows ?? []
  return (
    <div className="rpt-stack">
      <StatChips stats={splitStats(s)} label={uiText('Headline report numbers')} />
      {isUnavailable(s.metrics.deflatedSharpe) && <Unavailable what={uiText('Deflated Sharpe')} reason={s.metrics.deflatedSharpe.reason} />}
      <ChartCard
        title={uiText('Cumulative P&L')}
        subtitle={uiTemplate('{0} of {1} daily closes, sampled with the extremes kept. Regular scale is currency on the reference NAV of {2}.', [s.curve.sampledRows, s.curve.totalRows, report.scale.referenceNav.toLocaleString('en-US')])}
        toggle={<SegmentedToggle label={uiText('Scale')} options={[{ id: 'percent', label: uiText('Percent') }, { id: 'regular', label: uiText('Regular') }] as const} value={scale} onChange={onScale} />}
        legend={<Legend />}
        table={<CurveTable s={s} scale={scale} />}
        minHeight={320}
        icon="runs"
      >
        {({ width, height }) => <ReportCurve points={s.curve.points} scale={scale} width={width} height={height} />}
      </ChartCard>
      <ChartCard
        title={uiText('Episode excursions')}
        subtitle={episodes ? uiTemplate('Decision-bar MFE and MAE of episodes {0}–{1} of {2} (the trade-list page).', [episodes.totalRows ? (episodes.page - 1) * episodes.pageSize + 1 : 0, (episodes.page - 1) * episodes.pageSize + rows.length, episodes.totalRows]) : undefined}
        minHeight={180}
        icon="analysis"
      >
        {({ width, height }) => (episodes ? <ExcursionBars rows={rows} width={width} height={height} /> : <Unavailable what={uiText('Episode excursions')} reason={(report.episodes as { reason: string }).reason} />)}
      </ChartCard>
      <dl className="kv rpt-kv">
        <dt>{uiText('Average segment MFE / MAE')}</dt><dd className="num">{fmtPct(ex.averageSegmentMfe, 3)} / {fmtPct(ex.averageSegmentMae, 3)}</dd>
        {ex.completeEpisodes && <><dt>{uiText('Complete episodes: average MFE / MAE')}</dt><dd className="num">{fmtPct(ex.completeEpisodes.averageMfe, 3)} / {fmtPct(ex.completeEpisodes.averageMae, 3)}</dd></>}
        {ex.completeEpisodes && <><dt>{uiText('Largest MFE / deepest MAE')}</dt><dd className="num">{fmtPct(ex.completeEpisodes.largestMfe, 3)} / {fmtPct(ex.completeEpisodes.deepestMae, 3)}</dd></>}
      </dl>
      <Unavailable what={uiText('Intrabar price excursion')} reason={ex.intrabarPrice.reason} />
      <h2 className="rpt-h3">{uiText('Performance by layer')}</h2>
      <PerformanceTable s={s} />
    </div>
  )
}

const COLUMN_ROWS: [keyof TradeColumn, string, (v: number | null | undefined) => string][] = [
  ['episodes', 'Complete episodes', int],
  ['wins', 'Wins', int],
  ['losses', 'Losses', int],
  ['flats', 'Flat (zero net)', int],
  ['winRate', 'Win rate', rate],
  ['netContribution', 'Net contribution', pc],
  ['grossProfit', 'Gross profit', pc],
  ['grossLoss', 'Gross loss', pc],
  ['averageWin', 'Average win', (v) => fmtPct(v, 3)],
  ['averageLoss', 'Average loss', (v) => fmtPct(v, 3)],
  ['largestWin', 'Largest win', (v) => fmtPct(v, 3)],
  ['largestLoss', 'Largest loss', (v) => fmtPct(v, 3)],
  ['payoffRatio', 'Payoff ratio', n2],
  ['profitFactor', 'Profit factor', n2],
  ['expectancy', 'Expectancy', (v) => fmtPct(v, 3)],
  ['averageHoldingBars', 'Average holding bars', (v) => fmtNum(v, 1)],
  ['averageMfe', 'Average MFE', (v) => fmtPct(v, 3)],
  ['averageMae', 'Average MAE', (v) => fmtPct(v, 3)],
  ['totalCost', 'Total cost', (v) => fmtPct(v, 3)],
]

const STREAK = { win: 'Wins', loss: 'Losses', flat: 'Flat (zero net)' } as const
const WEEKDAY: Record<string, string> = { Monday: 'Monday', Tuesday: 'Tuesday', Wednesday: 'Wednesday', Thursday: 'Thursday', Friday: 'Friday', Saturday: 'Saturday', Sunday: 'Sunday' }

function CalendarTable({ title, rows, bucket }: { title: string; rows: CalendarRow[]; bucket: (b: string | number) => string }) {
  return (
    <div className="tablewrap">
      <table className="tbl rpt-tbl rpt-compact">
        <caption className="small muted">{title}</caption>
        <thead><tr><th scope="col">{uiText('Bucket')}</th><th scope="col" className="r">{uiText('Episodes')}</th><th scope="col" className="r">{uiText('Win rate')}</th><th scope="col" className="r">{uiText('Net contribution')}</th><th scope="col" className="r">{uiText('Mean')}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r.bucket)}><th scope="row">{bucket(r.bucket)}</th><td className="r num">{int(r.episodes)}</td><td className="r num">{rate(r.winRate)}</td><td className="r num">{pc(r.netContribution)}</td><td className="r num">{fmtPct(r.meanNetContribution, 3)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Trades({ s }: { s: SplitReport }) {
  const ta = s.tradeAnalysis
  if (isUnavailable(ta)) return <Unavailable what={uiText('Trade analysis')} reason={ta.reason} />
  const all = ta.columns.all
  const outcome: Stat[] = [
    { label: uiText('Wins'), value: `${int(all.wins)} · ${rate(all.winRate)}` },
    { label: uiText('Losses'), value: `${int(all.losses)} · ${rate(all.lossRate)}` },
    { label: uiText('Flat (zero net)'), value: `${int(all.flats)} · ${rate(all.flatRate)}` },
    { label: uiText('Longest win streak'), value: int(ta.streaks.longestWinStreak) },
    { label: uiText('Longest loss streak'), value: int(ta.streaks.longestLossStreak) },
    { label: uiText('Current streak'), value: ta.streaks.currentStreak ? `${int(ta.streaks.currentStreak.length)} · ${uiText(STREAK[ta.streaks.currentStreak.outcome])}` : '—' },
  ]
  return (
    <div className="rpt-stack">
      {ta.status === 'no-positions' && <p className="muted">{uiText('No positions were held in this split.')}</p>}
      <StatChips stats={outcome} label={uiText('Win, loss and flat')} scope={uiText('Complete episodes')} />
      <ChartCard title={uiText('Net contribution per complete episode')} subtitle={uiTemplate('{0} bins; dashed line is the mean, dotted line the median.', [ta.histogram.binCount])} minHeight={220} icon="analysis">
        {({ width, height }) => <TradeHistogram histogram={ta.histogram} width={width} height={height} />}
      </ChartCard>
      <h2 className="rpt-h3">{uiText('All, long and short')}</h2>
      <div className="tablewrap">
        <table className="tbl rpt-tbl rpt-compact" data-table="trade-columns">
          <thead><tr><th scope="col">{uiText('Measure')}</th><th scope="col" className="r">{uiText('All')}</th><th scope="col" className="r">{uiText('Long')}</th><th scope="col" className="r">{uiText('Short')}</th></tr></thead>
          <tbody>
            {COLUMN_ROWS.map(([key, label, f]) => (
              <tr key={key}><th scope="row">{uiText(label)}</th>{(['all', 'long', 'short'] as const).map((side) => <td key={side} className="r num">{f(ta.columns[side][key] as number | null)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">{uiTemplate('Censored segments ({0}, net {1}) stay out of every win, loss and streak figure.', [ta.censoredSegments.segments, pc(ta.censoredSegments.netContribution)])}</p>
      <h2 className="rpt-h3">{uiText('By entry time (UTC)')}</h2>
      <div className="rpt-grid2">
        <CalendarTable title={uiText('Weekday')} rows={ta.calendar.weekday} bucket={(b) => uiText(WEEKDAY[String(b)] ?? String(b))} />
        <CalendarTable title={uiText('Month')} rows={ta.calendar.month} bucket={(b) => String(b).padStart(2, '0')} />
      </div>
      {ta.calendar.hour.status === 'available' ? <CalendarTable title={uiText('Hour')} rows={ta.calendar.hour.rows} bucket={(b) => `${String(b).padStart(2, '0')}:00`} /> : <Unavailable what={uiText('The hour table')} reason={ta.calendar.hour.reason ?? ''} />}
    </div>
  )
}

function ExtremeTableView({ title, t }: { title: string; t: ExtremeTable }) {
  const summary: Stat[] = [
    { label: uiText('Episodes'), value: int(t.count) },
    { label: uiText('Recovered'), value: int(t.recovered) },
    { label: uiText('Deepest'), value: pc(t.maximumDepth) },
    { label: uiText('Average depth'), value: pc(t.averageDepth) },
    { label: uiText('Average duration (bars)'), value: fmtNum(t.averageDurationBars, 1) },
  ]
  return (
    <section className="rpt-stack" aria-label={title}>
      <h2 className="rpt-h3">{title}</h2>
      <StatChips stats={summary} label={title} />
      <div className="tablewrap">
        <table className="tbl rpt-tbl">
          <thead><tr><th scope="col">{uiText('Start')}</th><th scope="col">{uiText('Extreme')}</th><th scope="col">{uiText('Recovered on')}</th><th scope="col" className="r">{uiText('Depth')}</th><th scope="col" className="r">{uiText('Bars to extreme')}</th><th scope="col" className="r">{uiText('Bars to recovery')}</th><th scope="col" className="r">{uiText('Duration (bars)')}</th></tr></thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.startTimestamp}>
                <th scope="row" className="mono">{r.startTimestamp}</th><td className="mono">{r.extremeTimestamp}</td><td className="mono">{r.endTimestamp ?? uiText('Not recovered')}</td>
                <td className="r num">{pc(r.depth)}</td><td className="r num">{int(r.barsToExtreme)}</td><td className="r num">{int(r.barsToRecovery)}</td><td className="r num">{int(r.durationBars)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">{uiTemplate('Close-to-close on net growth; deepest {0} by depth.', [t.rowLimit])}</p>
    </section>
  )
}

function Periodic({ s, period, onPeriod }: { s: SplitReport; period: Period; onPeriod: (p: Period) => void }) {
  const t = s.periodicReturns[period]
  const b = s.benchmark
  const stats: Stat[] = [
    { label: uiText('Periods'), value: int(t.periods) },
    { label: uiText('Mean return'), value: pc(t.meanReturn), signed: true },
    { label: uiText('Positive periods'), value: rate(t.positiveRate) },
    { label: uiText('Best'), value: t.best ? `${pc(t.best.return)} · ${t.best.period}` : '—' },
    { label: uiText('Worst'), value: t.worst ? `${pc(t.worst.return)} · ${t.worst.period}` : '—' },
    { label: uiText('Benchmark correlation'), value: n2(t.benchmarkCorrelation) },
  ]
  const bench: Stat[] = [
    { label: uiText('Benchmark total return'), value: pc(b.totalReturn), signed: true },
    { label: uiText('Daily correlation'), value: n2(b.dailyCorrelation) },
    { label: uiText('Beta'), value: n2(b.beta) },
    { label: uiText('Active annual return'), value: pc(b.activeAnnualReturn), signed: true },
    { label: uiText('Tracking error'), value: pc(b.trackingError) },
    { label: uiText('Information ratio'), value: n2(b.informationRatio) },
  ]
  return (
    <div className="rpt-stack">
      <StatChips stats={bench} label={uiText('Benchmark comparison')} scope={uiText('Benchmark')} />
      <label className="rpt-select">{uiText('Period')}{' '}
        <select value={period} onChange={(event) => onPeriod(event.target.value as Period)}>
          {PERIODS.map((p) => <option key={p} value={p}>{uiText(p[0].toUpperCase() + p.slice(1))}</option>)}
        </select>
      </label>
      <StatChips stats={stats} label={uiText('Periodic returns')} scope={uiText(period[0].toUpperCase() + period.slice(1))} />
      {t.benchmarkCorrelation === null && <p className="small muted">{uiText('Correlation needs at least three periods with variance; Core publishes none here.')}</p>}
      <div className="tablewrap rpt-tall">
        <table className="tbl rpt-tbl rpt-compact" data-period={period}>
          <thead><tr><th scope="col">{uiText('Period')}</th><th scope="col" className="r">{uiText('Bars')}</th><th scope="col" className="r">{uiText('Strategy')}</th><th scope="col" className="r">{uiText('Benchmark')}</th><th scope="col" className="r">{uiText('Active')}</th></tr></thead>
          <tbody>
            {t.rows.map((r) => <tr key={r.period}><th scope="row" className="mono">{r.period}</th><td className="r num">{int(r.bars)}</td><td className="r num">{pc(r.return)}</td><td className="r num">{pc(r.benchmarkReturn)}</td><td className="r num">{pc(r.activeReturn)}</td></tr>)}
          </tbody>
        </table>
      </div>
      {t.truncated && <p className="small muted">{uiTemplate('Latest {0} rows of {1}.', [t.rowLimit, t.periods])}</p>}
    </div>
  )
}

function TradeList({ report, projectId, runId, split, onPage, onPageSize }: { report: StrategyReport; projectId: string; runId: string; split: Split; onPage: (n: number) => void; onPageSize: (n: number) => void }) {
  if (isUnavailable(report.episodes)) return <Unavailable what={uiText('The trade list')} reason={report.episodes.reason} />
  const e = report.episodes
  const csv = `/api/v1/run-report/episodes.csv?${new URLSearchParams({ project: projectId, id: runId, split })}`
  return (
    <div className="rpt-stack">
      <div className="rpt-pager" role="group" aria-label={uiText('Trade list pages')}>
        <button type="button" className="abtn" disabled={e.page <= 1} onClick={() => onPage(e.page - 1)}>{uiText('Previous')}</button>
        <span className="mono small" aria-live="polite">{uiTemplate('Page {0} of {1} · {2} episodes', [e.page, e.pages, e.totalRows])}</span>
        <button type="button" className="abtn" disabled={e.page >= e.pages} onClick={() => onPage(e.page + 1)}>{uiText('Next')}</button>
        <label className="small">{uiText('Rows per page')}{' '}
          <select value={e.pageSize} onChange={(event) => onPageSize(Number(event.target.value))}>{PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <a className="btn" href={csv} download={`${runId}-${split}-episodes.csv`} data-href="episodes-csv">{uiText('Export CSV')}</a>
      </div>
      <p className="small muted">{uiText('The CSV holds the verified position-episode rows of this split, byte for byte what this command writes:')} <code translate="no">aq run report --episodes-csv</code></p>
      <div className="tablewrap">
        <table className="tbl rpt-tbl" data-table="trade-list">
          <thead><tr>
            <th scope="col">{uiText('Episode')}</th><th scope="col">{uiText('Asset')}</th><th scope="col">{uiText('Side')}</th><th scope="col">{uiText('Entry')}</th><th scope="col">{uiText('Exit')}</th>
            <th scope="col" className="r">{uiText('Bars')}</th><th scope="col" className="r">{uiText('Net')}</th><th scope="col" className="r">{uiText('Cost')}</th><th scope="col" className="r" translate="no">MFE</th><th scope="col" className="r" translate="no">MAE</th><th scope="col">{uiText('State')}</th><th scope="col">{uiText('Chart')}</th>
          </tr></thead>
          <tbody>
            {e.rows.map((r) => (
              <tr key={r.id} data-episode={r.id}>
                <th scope="row" className="mono small" translate="no">{r.id}</th><td className="mono" translate="no">{r.asset}</td><td>{uiText(r.side === 'long' ? 'Long' : r.side === 'short' ? 'Short' : r.side)}</td>
                <td className="mono">{r.entryTimestamp}</td><td className="mono">{r.exitTimestamp}</td><td className="r num">{int(r.decisionBars)}</td>
                <td className="r num">{fmtPct(r.netContribution, 3)}</td><td className="r num">{fmtPct(r.totalCost, 3)}</td><td className="r num">{fmtPct(r.maximumFavorableExcursion, 3)}</td><td className="r num">{fmtPct(r.maximumAdverseExcursion, 3)}</td>
                <td className="small">{r.complete ? uiText('Complete') : uiText(r.leftCensored ? 'Left-censored' : 'Right-censored')}</td>
                <td><a href={routeHref({ view: 'chart', id: projectId, run: runId, asset: r.asset, at: r.entryTimestamp, to: r.exitTimestamp })}>{uiText('Open on chart')}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export type ReportBodyProps = {
  report: StrategyReport
  projectId: string
  runId: string
  split: Split
  tab: ReportTab
  onTab: (tab: ReportTab) => void
  scale?: Scale
  onScale?: (scale: Scale) => void
  period?: Period
  onPeriod?: (period: Period) => void
  onPage?: (page: number) => void
  onPageSize?: (size: number) => void
}

/** Every report tab for one split, drawn from one Core payload. Pure: the page owns loading and URL state. */
export function ReportBody({ report, projectId, runId, split, tab, onTab, scale = 'percent', onScale = () => {}, period = 'month', onPeriod = () => {}, onPage = () => {}, onPageSize = () => {} }: ReportBodyProps) {
  if (split === 'test' && !testVisibleIn(report)) {
    return <Notice kind="info" label={uiText('Info')} title={uiText('Test-split evidence is withheld until the Run publishes a visible test audit.')} />
  }
  const s = report.splits[split]
  const episodes = isUnavailable(report.episodes) ? null : report.episodes
  const tabs: TabDef<ReportTab>[] = [
    { id: 'performance', label: uiText('Performance') },
    { id: 'trades', label: uiText('Trades analysis') },
    { id: 'extremes', label: uiText('Run-ups and drawdowns') },
    { id: 'periodic', label: uiText('Periodic returns') },
    { id: 'list', label: uiText('Trade list'), ...(episodes ? { badge: String(episodes.totalRows) } : {}) },
  ]
  const panels: Record<ReportTab, ReactNode> = {
    performance: <Performance report={report} s={s} episodes={episodes} scale={scale} onScale={onScale} />,
    trades: <Trades s={s} />,
    extremes: <div className="rpt-grid2 rpt-grid-wide"><ExtremeTableView title={uiText('Run-ups')} t={s.runups} /><ExtremeTableView title={uiText('Drawdowns')} t={s.drawdowns} /></div>,
    periodic: <Periodic s={s} period={period} onPeriod={onPeriod} />,
    list: <TradeList report={report} projectId={projectId} runId={runId} split={split} onPage={onPage} onPageSize={onPageSize} />,
  }
  return <Tabs label={uiText('Report sections')} tabs={tabs} active={tab} onSelect={onTab} panels={panels} />
}

function ReportHead({ report }: { report: StrategyReport }) {
  const r = report.reconciliation
  const failed = r.checks.filter((c) => !c.passed).length
  return (
    <p className={`small ${r.passed ? 'muted' : ''}`} data-reconciled={r.passed}>
      {r.passed
        ? uiTemplate('{0} reconciliation checks pass within {1}. Read-only: no selection or trading authority.', [r.checks.length, r.tolerance])
        : uiTemplate('{0} of {1} reconciliation checks fail.', [failed, r.checks.length])}
    </p>
  )
}

type Load = { state: 'loading'; last: StrategyReport | null } | { state: 'ready'; payload: StrategyReport } | { state: 'error'; message: string }

/** Strategy report of one Portfolio Run: GET /api/v1/run-report, the `aq run report --json` payload, drawn and never recomputed. */
export function ReportPage({ project, runId, split, go }: { project: ProjectSnapshot; runId: string; split?: Split; go: (href: string) => void }) {
  const active: Split = split ?? 'validation'
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [scale, setScale] = useState<Scale>('percent')
  const [period, setPeriod] = useState<Period>('month')
  const [tab, selectTab] = useHashTab<ReportTab>(REPORT_TABS, 'performance')
  const [load, setLoad] = useState<Load>({ state: 'loading', last: null })
  const url = `/api/v1/run-report?${reportQuery(project.id, runId, active, page, pageSize)}`
  useEffect(() => {
    const controller = new AbortController()
    setLoad((prev) => ({ state: 'loading', last: prev.state === 'ready' ? prev.payload : prev.state === 'loading' ? prev.last : null }))
    getJson<StrategyReport>(url, controller.signal)
      .then((payload) => setLoad({ state: 'ready', payload }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoad({ state: 'error', message: reason instanceof ApiError || reason instanceof Error ? reason.message : String(reason) }) })
    return () => controller.abort()
  }, [url])
  const report = load.state === 'ready' ? load.payload : load.state === 'loading' ? load.last : null
  const portfolioRuns = project.runs.filter((r) => otherLaneOf(project, r.id)?.view === 'portfolio')
  const visible = report ? testVisibleIn(report) : false
  const splitOptions = (visible
    ? [{ id: 'train', label: uiText(SPLIT_LABEL.train) }, { id: 'validation', label: uiText(SPLIT_LABEL.validation) }, { id: 'test', label: uiText(SPLIT_LABEL.test) }]
    : [{ id: 'train', label: uiText(SPLIT_LABEL.train) }, { id: 'validation', label: uiText(SPLIT_LABEL.validation) }]) as [{ id: Split; label: string }, { id: Split; label: string }]
  const goSplit = (next: Split) => { setPage(1); go(routeHref({ view: 'report', id: project.id, run: runId, split: next }) + window.location.hash) }
  return (
    <div className="pg rpt-page">
      <header className="pg-head">
        <h1>{uiText('Strategy report')}</h1>
        <p className="small muted">{uiText('One Portfolio Run, read from its verified artifacts by Core. Studio draws the published numbers and recomputes nothing.')}</p>
        <div className="rpt-controls">
          <RunSelect bar label={uiText('Portfolio Run')} runs={portfolioRuns.length ? portfolioRuns : project.runs} value={runId} onChange={(id) => go(routeHref({ view: 'report', id: project.id, run: id, split: active }))} />
          <span className="rpt-split"><span>{uiText('Split:')}</span><SegmentedToggle label={uiText('Split')} options={splitOptions} value={active} onChange={goSplit} /></span>
        </div>
        <nav className="rp-links" aria-label={uiText('Related pages')}>
          <a href={routeHref({ view: 'portfolio', id: project.id })}>{uiText('Portfolio')}</a>
          <a href={routeHref({ view: 'chart', id: project.id, run: runId })}>{uiText('Price and signal')}</a>
          <a href={routeHref({ view: 'compare', id: project.id, a: runId })}>{uiText('Compare')}</a>
        </nav>
        {report && <ReportHead report={report} />}
        {report && !visible && <p className="small muted">{uiText('Test-split evidence is withheld until the Run publishes a visible test audit.')}</p>}
      </header>
      {load.state === 'loading' && <p className="muted" aria-live="polite">{uiText('Loading…')}</p>}
      {load.state === 'error' && <Notice kind="error" label={uiText('Error')} title={uiText('Could not load the strategy report')} subtitle={load.message} />}
      {report && (
        <ReportBody
          report={report} projectId={project.id} runId={runId} split={active} tab={tab} onTab={selectTab}
          scale={scale} onScale={setScale} period={period} onPeriod={setPeriod}
          onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1) }}
        />
      )}
    </div>
  )
}
