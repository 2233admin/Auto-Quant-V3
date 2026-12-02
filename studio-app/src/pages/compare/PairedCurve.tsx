import type { FactorCumulativePoint } from '../../api'
import { uiText } from '../../i18n'
import { RUN_LETTERS } from '../../library/runHistoryApi'

type Point = { date: number; value: number }
function values(points: FactorCumulativePoint[], group: string): Point[] {
  return points.flatMap(p => {
    const value = p[group as 'spread']
    const date = Date.parse(p.timestamp)
    return typeof value === 'number' && Number.isFinite(value) && Number.isFinite(date) ? [{ date, value }] : []
  })
}
/** Reference grey; every subject shares the one accent and differs by dash, so no line reads as a sign or a winner. */
export const CURVE_DASH = ['', '', '6 4', '2 3'] as const

/** Overlaid cumulative curves for two to four Runs on one common scale; the first series is the reference. */
export function PairedCurve({ series: raw, group, width, height }: { series: FactorCumulativePoint[][]; group: string; width: number; height: number }) {
  const series = raw.map(s => values(s, group))
  const points = series.flat()
  if (!points.length) return <p>{uiText('No published cumulative curve for this group.')}</p>
  const lo = Math.min(0, ...points.map(p => p.value)), hi = Math.max(...points.map(p => p.value), lo + 0.001)
  const start = Math.min(...points.map(p => p.date)), end = Math.max(...points.map(p => p.date), start + 1)
  const x = (d: number) => 55 + (d - start) / (end - start) * (width - 110)
  const y = (v: number) => 20 + (hi - v) / (hi - lo) * (height - 55)
  // End labels keep at least 12px apart so close final values stay readable.
  const ends = series.flatMap((s, i) => s.length ? [{ i, y: y(s[s.length - 1].value), value: s[s.length - 1].value }] : []).sort((p, q) => p.y - q.y)
  ends.forEach((e, k) => { if (k) e.y = Math.max(e.y, ends[k - 1].y + 12) })
  return <svg width={width} height={height} role="img" aria-label={uiText('Baseline and subject cumulative group growth')}>
    {[lo, (lo + hi) / 2, hi].map(t => <g key={t}><line x1={55} x2={width - 55} y1={y(t)} y2={y(t)} stroke="var(--grid)" /><text x={48} y={y(t) + 4} textAnchor="end" fill="var(--muted)" fontSize="11">{t.toFixed(2)}</text></g>)}
    {series.map((s, i) => <g key={i} data-run={RUN_LETTERS[i]}><path d={s.map((p, n) => `${n ? 'L' : 'M'}${x(p.date)},${y(p.value)}`).join(' ')} fill="none" stroke={i ? 'var(--signal-graphic)' : 'var(--stroke)'} strokeWidth="2" strokeDasharray={CURVE_DASH[i] || undefined} />
      {ends.filter(e => e.i === i).map(e => <text key={i} x={width - 50} y={e.y + 4} fill="var(--text)" fontSize="11">{RUN_LETTERS[i]} {e.value.toFixed(2)}</text>)}</g>)}
    <text x={55} y={height - 8} fill="var(--muted)" fontSize="11">{new Date(start).toISOString().slice(0, 10)}</text>
    <text x={width - 55} y={height - 8} textAnchor="end" fill="var(--muted)" fontSize="11">{new Date(end).toISOString().slice(0, 10)}</text>
  </svg>
}
