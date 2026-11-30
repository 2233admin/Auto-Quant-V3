import { uiText } from '../../i18n'
import { SignedCurve, type CurvePoint as Pt } from '../../components/SignedCurve'
import { niceTicks } from '../factorMath'
import type { CurvePoint, EpisodeRow, TradeAnalysis } from './reportTypes'

/** Drawn as published; the code only scales and formats. */
export type Scale = 'percent' | 'regular'
const M = { l: 64, r: 12, t: 12, b: 28 }
const GAP = 18
const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

export const fmtPct = (v: number | null | undefined, digits = 2) => (finite(v) ? `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(v * 100).toFixed(digits)}%` : '—')
export const fmtMoney = (v: number | null | undefined) => (finite(v) ? `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '—')
export const fmtNum = (v: number | null | undefined, digits = 3) => (finite(v) ? `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}` : '—')

/** The curve's three series in the chosen scale: growth − 1 (percent) or reference-NAV currency (regular), both from Core. */
export function curveSeries(points: CurvePoint[], scale: Scale) {
  return scale === 'percent'
    ? { net: points.map((p) => p.netGrowth - 1), gross: points.map((p) => p.grossGrowth - 1), bench: points.map((p) => p.benchmarkGrowth - 1) }
    : { net: points.map((p) => p.netPnl), gross: points.map((p) => p.grossPnl), bench: points.map((p) => p.benchmarkPnl) }
}

/** Cumulative P&L (net, gross, benchmark) over the split, with the close-to-close drawdown and run-up beneath it. */
export function ReportCurve({ points, scale, width, height }: { points: CurvePoint[]; scale: Scale; width: number; height: number }) {
  if (points.length < 2) return <p className="muted small">{uiText('Fewer than two curve points are published for this split.')}</p>
  const W = Math.max(280, width), H = Math.max(220, height)
  const t = points.map((p) => Date.parse(p.timestamp))
  const x = (i: number) => M.l + ((t[i] - t[0]) / (t[t.length - 1] - t[0] || 1)) * (W - M.l - M.r)
  const s = curveSeries(points, scale)
  const plot = H - M.t - M.b - GAP
  const top = { y0: M.t, y1: M.t + plot * 0.68 }
  const low = { y0: top.y1 + GAP, y1: H - M.b }
  const all = [...s.net, ...s.gross, ...s.bench, 0]
  const ticks = niceTicks(Math.min(...all), Math.max(...all), 4)
  const lo = Math.min(ticks[0], ...all), hi = Math.max(ticks[ticks.length - 1], ...all)
  const y = (v: number) => top.y0 + ((hi - v) / (hi - lo || 1)) * (top.y1 - top.y0)
  const dd = points.map((p) => p.drawdown), ru = points.map((p) => p.runup)
  const dlo = Math.min(0, ...dd), dhi = Math.max(0, ...ru)
  const yd = (v: number) => low.y0 + ((dhi - v) / (dhi - dlo || 1)) * (low.y1 - low.y0)
  const path = (values: number[], map: (v: number) => number) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${map(v).toFixed(1)}`).join(' ')
  const area = (values: number[]) => `${path(values, yd)} L${x(values.length - 1).toFixed(1)} ${yd(0).toFixed(1)} L${x(0).toFixed(1)} ${yd(0).toFixed(1)} Z`
  const net: Pt[] = s.net.map((v, i) => [x(i), y(v)])
  const label = (v: number) => (scale === 'percent' ? fmtPct(v, 1) : fmtMoney(v))
  const years = [t[0], t[Math.floor(t.length / 2)], t[t.length - 1]]
  return (
    <svg className="rp-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={uiText('Cumulative P&L with benchmark, drawdown and run-up')} data-points={points.length}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
          <text x={M.l - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" className="rp-axis">{label(v)}</text>
        </g>
      ))}
      <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
      <path d={path(s.gross, y)} fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="1.5 3" strokeLinecap="round" />
      <path d={path(s.bench, y)} fill="none" stroke="var(--muted)" strokeWidth="1.4" strokeDasharray="6 3" />
      <SignedCurve pts={net} baseY={y(0)} x0={M.l} x1={W - M.r} top={top.y0} bottom={top.y1} />
      <line x1={M.l} x2={W - M.r} y1={yd(0)} y2={yd(0)} stroke="var(--line-strong)" />
      <path d={area(ru)} fill="var(--sign-positive)" opacity=".28" />
      <path d={area(dd)} fill="var(--sign-negative)" opacity=".28" />
      <text x={M.l - 6} y={yd(dhi)} textAnchor="end" dominantBaseline="hanging" className="rp-axis">{fmtPct(dhi, 1)}</text>
      <text x={M.l - 6} y={yd(dlo)} textAnchor="end" dominantBaseline="auto" className="rp-axis">{fmtPct(dlo, 1)}</text>
      {years.map((ms, k) => (
        <text key={k} x={Math.min(W - M.r, Math.max(M.l, M.l + ((ms - t[0]) / (t[t.length - 1] - t[0] || 1)) * (W - M.l - M.r)))} y={H - 8} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} className="rp-axis">{new Date(ms).toISOString().slice(0, 10)}</text>
      ))}
    </svg>
  )
}

const tip = (r: EpisodeRow) => [r.id, `MFE ${fmtPct(r.maximumFavorableExcursion, 3)}`, `MAE ${fmtPct(r.maximumAdverseExcursion, 3)}`, `${uiText('Net')} ${fmtPct(r.netContribution, 3)}`].join(' · ')

/** Per-episode decision-bar excursions of the episodes on the current trade-list page: MFE up, MAE down, net as a tick. */
export function ExcursionBars({ rows, width, height }: { rows: EpisodeRow[]; width: number; height: number }) {
  if (!rows.length) return <p className="muted small">{uiText('No episodes on this page.')}</p>
  const W = Math.max(280, width), H = Math.max(140, height)
  const values = rows.flatMap((r) => [r.maximumFavorableExcursion, r.maximumAdverseExcursion, r.netContribution]).filter(finite)
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values)
  const y = (v: number) => M.t + ((hi - v) / (hi - lo || 1)) * (H - M.t - M.b)
  const band = (W - M.l - M.r) / rows.length
  const bar = Math.max(1, Math.min(10, band * 0.6))
  return (
    <svg className="rp-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={uiText('Episode excursions: favourable above zero, adverse below, net contribution as a tick')} data-episodes={rows.length}>
      <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
      <text x={M.l - 6} y={y(hi)} textAnchor="end" dominantBaseline="hanging" className="rp-axis">{fmtPct(hi)}</text>
      <text x={M.l - 6} y={y(lo)} textAnchor="end" dominantBaseline="auto" className="rp-axis">{fmtPct(lo)}</text>
      {rows.map((r, i) => {
        const cx = M.l + band * (i + 0.5)
        return (
          <g key={r.id} data-episode={r.id}>
            <title>{tip(r)}</title>
            {finite(r.maximumFavorableExcursion) && <rect x={cx - bar / 2} y={y(Math.max(0, r.maximumFavorableExcursion))} width={bar} height={Math.max(0.5, y(0) - y(Math.max(0, r.maximumFavorableExcursion)))} fill="var(--sign-positive)" opacity=".7" />}
            {finite(r.maximumAdverseExcursion) && <rect x={cx - bar / 2} y={y(0)} width={bar} height={Math.max(0.5, y(Math.min(0, r.maximumAdverseExcursion)) - y(0))} fill="var(--sign-negative)" opacity=".7" />}
            {finite(r.netContribution) && <line x1={cx - bar / 2 - 2} x2={cx + bar / 2 + 2} y1={y(r.netContribution)} y2={y(r.netContribution)} stroke="var(--text)" strokeWidth="1.5" />}
          </g>
        )
      })}
    </svg>
  )
}

/** Complete-episode net contribution histogram with Core's mean (dashed) and median (dotted). */
export function TradeHistogram({ histogram, width, height }: { histogram: Extract<TradeAnalysis, { histogram: unknown }>['histogram']; width: number; height: number }) {
  const bins = histogram.bins
  if (!bins.length) return <p className="muted small">{uiText('No complete episodes in this split.')}</p>
  const W = Math.max(280, width), H = Math.max(160, height)
  const x0 = bins[0].lower, x1 = bins[bins.length - 1].upper
  const x = (v: number) => M.l + ((v - x0) / (x1 - x0 || 1)) * (W - M.l - M.r)
  const peak = Math.max(1, ...bins.map((b) => b.count))
  // Labels sit above the bars: the lower of mean and median reads leftwards from its line, the higher rightwards.
  const top = 30
  const y = (c: number) => top + (1 - c / peak) * (H - top - M.b)
  const marks = ([['mean', histogram.mean, '5 3'], ['median', histogram.median, '1.5 3']] as const).filter(([, v]) => finite(v))
  const lowest = [...marks].sort((a, b) => (a[1] as number) - (b[1] as number))[0]?.[0]
  return (
    <svg className="rp-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={uiText('Histogram of complete-episode net contributions with mean and median')} data-bins={bins.length}>
      {bins.map((b, i) => (
        <rect key={i} x={x(b.lower) + 0.5} y={y(b.count)} width={Math.max(1, x(b.upper) - x(b.lower) - 1)} height={y(0) - y(b.count)} fill={b.upper <= 0 ? 'var(--sign-negative)' : b.lower >= 0 ? 'var(--sign-positive)' : 'var(--muted)'} opacity=".75">
          <title>{`${fmtPct(b.lower, 3)} … ${fmtPct(b.upper, 3)}: ${b.count}`}</title>
        </rect>
      ))}
      <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
      {x0 < 0 && x1 > 0 && <line x1={x(0)} x2={x(0)} y1={top} y2={y(0)} stroke="var(--line-strong)" />}
      {marks.map(([name, v, dash]) => {
        const left = marks.length > 1 && name === lowest
        return (
          <g key={name}>
            <line x1={x(v as number)} x2={x(v as number)} y1={top - 12} y2={y(0)} stroke="var(--text)" strokeWidth="1.4" strokeDasharray={dash} />
            <text x={x(v as number) + (left ? -4 : 4)} y={top - 14} textAnchor={left ? 'end' : 'start'} className="rp-axis">{`${uiText(name === 'mean' ? 'Mean' : 'Median')} ${fmtPct(v as number, 3)}`}</text>
          </g>
        )
      })}
      <text x={M.l} y={H - 8} className="rp-axis">{fmtPct(x0, 2)}</text>
      <text x={W - M.r} y={H - 8} textAnchor="end" className="rp-axis">{fmtPct(x1, 2)}</text>
      <text x={M.l - 6} y={y(peak)} textAnchor="end" dominantBaseline="hanging" className="rp-axis">{peak}</text>
    </svg>
  )
}
