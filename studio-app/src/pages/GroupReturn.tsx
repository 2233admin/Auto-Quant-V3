import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { FactorCumulativePoint, FactorDiagnostics, FactorSpreadSplit } from '../api'
import { FigureCard, MetricGrid, SegmentedToggle, type MetricGroup } from '../components/workbench'
import { signedNumber, signRole } from '../design/signConvention'
import { SignedCurve, type CurvePoint } from '../components/SignedCurve'
import { annualizationNote, partitionLabel } from '../components/spreadBasis'
import { groupReturnCaption } from './figureEvidence'
import { num, pct, utcDay, utcMs } from '../format'
import { IcByHorizonCard } from './FactorCharts'
import { niceTicks, SPLIT_LABEL } from './factorMath'
import { studyTestVisible, TEST_HIDDEN_NOTE } from './testGate'
import { readoutX, TearGroupHero, tearHeroSplits } from './TearGroupHero'

const int = (v: number) => v.toLocaleString('en-US')
const growth = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(3)}×` : '—')
/** Signed percentage of a per-bar fraction; `digits` is the decimals of the percent. */
const spct = (v: number | null | undefined, digits = 2) =>
  typeof v === 'number' && Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(digits)}%` : '—'

type LineKey = 'high' | 'middle' | 'low' | 'spread'
/** Monochrome by design: the four lines differ in weight and dash, and the spread is the strongest neutral line. */
const LINES: { key: LineKey; label: string; stroke: string; width: number; dash?: string; round?: boolean }[] = [
  { key: 'high', get label() { return uiText("High group") }, stroke: 'var(--muted)', width: 1.8 },
  { key: 'middle', get label() { return uiText("Middle group") }, stroke: 'var(--muted)', width: 1.4, dash: '6 3' },
  { key: 'low', get label() { return uiText("Low group") }, stroke: 'var(--stroke)', width: 1.6, dash: '1.5 3', round: true },
  { key: 'spread', get label() { return uiText("Long-short (high minus low)") }, stroke: 'var(--text)', width: 2.2 },
]

const m = { l: 56, r: 16, t: 22, b: 40 }

/** Compounded group curves at `width` x `height` CSS px. Test-split points are removed before any scale, marker or readout is built when test is hidden. */
export function GroupPlot({ points, width: W, height: H, label }: { points: FactorCumulativePoint[]; width: number; height: number; label: string }) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const t = points.map((p) => utcMs(p.timestamp))
  const t0 = t[0]
  const t1 = t[t.length - 1]
  const all = points.flatMap((p) => [p.low, p.middle, p.high, p.spread]).filter(Number.isFinite)
  const ticks = niceTicks(Math.min(1, ...all), Math.max(1, ...all), 5)
  const lo = Math.min(ticks[0], ...all)
  const hi = Math.max(ticks[ticks.length - 1], ...all)
  const x = (ms: number) => m.l + ((ms - t0) / (t1 - t0 || 1)) * (W - m.l - m.r)
  const y = (v: number) => m.t + ((hi - v) / (hi - lo || 1)) * (H - m.t - m.b)
  const path = (key: LineKey) => points.map((p, i) => `${i ? 'L' : 'M'}${x(t[i]).toFixed(1)} ${y(p[key]).toFixed(1)}`).join(' ')
  const spreadPts: CurvePoint[] = points.map((p, i) => [x(t[i]), y(p.spread)])
  const years: number[] = []
  for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) years.push(Date.UTC(yr, 0, 1))
  // Split boundaries come from the drawn points: the first point of each later split.
  const bounds = points.flatMap((p, i) => (i > 0 && p.split !== points[i - 1].split ? [{ i, split: p.split }] : []))

  const nearest = (clientX: number) => {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box) return null
    const px = ((clientX - box.left) / box.width) * W
    let best = 0
    for (let i = 1; i < t.length; i++) if (Math.abs(x(t[i]) - px) < Math.abs(x(t[best]) - px)) best = i
    return best
  }
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Escape') return
    e.preventDefault()
    if (e.key === 'Escape') return setHover(null)
    setHover((h) => Math.max(0, Math.min(points.length - 1, (h ?? (e.key === 'ArrowRight' ? -1 : points.length)) + (e.key === 'ArrowRight' ? 1 : -1))))
  }
  const hp = hover !== null ? points[hover] : null
  const boxW = 176
  const boxH = 18 * 5 + 10
  // Flips left of the pointer near the right margin and never leaves the plot on either side.
  const bx = hover !== null ? readoutX(x(t[hover]), W, boxW) : 0

  return (
  <svg
    ref={svgRef}
    className="plot plot--fill"
    viewBox={`0 0 ${W} ${H}`}
    role="img"
    aria-label={label}
    tabIndex={0}
    onPointerMove={(e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX))}
    onPointerLeave={() => setHover(null)}
    onKeyDown={onKey}
    onBlur={() => setHover(null)}
  >
    {ticks.map((v) => (
      <g key={v}>
        <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke="var(--grid)" strokeWidth="1" opacity={v === 1 ? 1 : 0.5} strokeDasharray={v === 1 ? undefined : '2 3'} />
        <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className="ax">{v.toFixed(2)}</text>
      </g>
    ))}
    <text transform={`translate(13 ${(m.t + H - m.b) / 2}) rotate(-90)`} textAnchor="middle" className="ax">{uiText("growth multiple")}</text>
    {bounds.map((b) => (
      <g key={b.i}>
        <line x1={x(t[b.i])} x2={x(t[b.i])} y1={m.t} y2={H - m.b} stroke="var(--stroke)" strokeWidth="1" opacity=".7" />
        <text x={x(t[b.i]) + 5} y={m.t - 8} className="ax">{SPLIT_LABEL[b.split]}</text>
      </g>
    ))}
    <text x={m.l + 5} y={m.t - 8} className="ax">{SPLIT_LABEL[points[0].split]}</text>
    {years
      .filter((yr) => yr > t0 + 90 * 864e5 && yr < t1 - 90 * 864e5)
      .map((yr) => (
        <g key={yr}>
          <line x1={x(yr)} x2={x(yr)} y1={H - m.b} y2={H - m.b + 4} stroke="var(--stroke)" />
          <text x={x(yr)} y={H - m.b + 16} textAnchor="middle" className="ax">{new Date(yr).getUTCFullYear()}</text>
        </g>
      ))}
    <text x={m.l} y={H - 8} textAnchor="start" className="ax faint">{utcDay(points[0].timestamp)}</text>
    <text x={W - m.r} y={H - 8} textAnchor="end" className="ax faint">{utcDay(points[points.length - 1].timestamp)}</text>
    {LINES.filter((l) => l.key !== 'spread').map((l) => (
      <path key={l.key} d={path(l.key)} fill="none" stroke={l.stroke} strokeWidth={l.width} strokeDasharray={l.dash} strokeLinejoin="round" strokeLinecap={l.round ? 'round' : undefined} />
    ))}
    {/* The long-short curve: above the starting 1.0 in the positive sign colour, below in the negative one. Groups stay neutral. */}
    <SignedCurve pts={spreadPts} baseY={y(1)} x0={m.l} x1={W - m.r} top={m.t} bottom={H - m.b} width={2.2} casing />
    <text x={W - m.r - 4} y={y(points[points.length - 1].spread) + (points[points.length - 1].spread >= 1 ? 18 : -8)} textAnchor="end" className="val end-label" data-sign={signRole(points[points.length - 1].spread - 1)}>{growth(points[points.length - 1].spread)}</text>
    {hp && hover !== null && (
      <g pointerEvents="none">
        <line x1={x(t[hover])} x2={x(t[hover])} y1={m.t} y2={H - m.b} stroke="var(--text)" strokeWidth="1" strokeDasharray="2 2" />
        {LINES.map((l) => (
          <circle key={l.key} cx={x(t[hover])} cy={y(hp[l.key])} r="3.2" fill={l.stroke} stroke="var(--bg)" strokeWidth="1.5" />
        ))}
        <rect x={bx} y={m.t + 4} width={boxW} height={boxH} fill="var(--raised)" stroke="var(--line-strong)" />
        <text x={bx + 8} y={m.t + 20} className="ax">{utcDay(hp.timestamp)} · {SPLIT_LABEL[hp.split]}</text>
        {[...LINES].reverse().map((l, i) => (
          <text key={l.key} x={bx + 8} y={m.t + 38 + i * 18} className="val" data-sign={l.key === 'spread' ? signRole(hp.spread - 1) : undefined}>
            {l.key === 'spread' ? uiText("Long-short") : l.label.replace(' group', '')}: {growth(hp[l.key])}
          </text>
        ))}
      </g>
    )}
  </svg>
  )
}

export function GroupLegend({ testShown }: { testShown: boolean }) {
  return (
  <span className="legend">
    {LINES.map((l) => (
      <span key={l.key} className="legend-item">
        <svg width="22" height="12" aria-hidden="true">
          <line x1="0" y1="6" x2="22" y2="6" stroke={l.stroke} strokeWidth={l.width} strokeDasharray={l.dash} strokeLinecap={l.round ? 'round' : undefined} />
        </svg>
        <span>{uiValue(l.label)}</span>
      </span>
    ))}
    {!testShown && <span className="faint">{uiText(TEST_HIDDEN_NOTE)}</span>}
  </span>
  )
}

export function GroupTable({ points }: { points: FactorCumulativePoint[] }) {
  return (
  <table className="tbl">
    <caption className="small muted">{uiText("Compounded group growth multiples")}</caption>
    <thead>
      <tr>
        <th scope="col">{uiText("Date")}</th>
        <th scope="col">{uiText("Split")}</th>
        <th scope="col" className="r">{uiText("Low")}</th>
        <th scope="col" className="r">{uiText("Middle")}</th>
        <th scope="col" className="r">{uiText("High")}</th>
        <th scope="col" className="r">{uiText("Long-short")}</th>
      </tr>
    </thead>
    <tbody>
      {points.map((p) => (
        <tr key={p.timestamp}>
          <td className="mono">{utcDay(p.timestamp)}</td>
          <td>{SPLIT_LABEL[p.split]}</td>
          <td className="r mono">{growth(p.low)}</td>
          <td className="r mono">{growth(p.middle)}</td>
          <td className="r mono">{growth(p.high)}</td>
          <td className="r mono">{growth(p.spread)}</td>
        </tr>
      ))}
    </tbody>
  </table>
  )
}

const SPREAD_INFO = (basis: string | undefined, periodsPerYear: number | null | undefined) => (
  <>
    <p>{typeof periodsPerYear === 'number'
      ? uiTemplate("High minus low group, gross of costs. Per-bar figures are per bar; annualized figures use the Study's declared {0} bars per year.", [periodsPerYear])
      : uiText("High minus low group, gross of costs, per-bar not annualised.")}</p>
    {basis && <p className="faint">{basis}</p>}
  </>
)

/** Core's annualized long-short figures, only when it published them (the Study declared bars per year); Studio scales nothing. */
export const spreadAnnualized = (s: FactorSpreadSplit) => typeof s.annualizedReturn === 'number' || typeof s.annualizedSharpe === 'number'

type SpreadSummary = NonNullable<FactorDiagnostics['spreadSummary']>
/**
 * Whether the annualized figures are listed: when published, or when Core publishes its annualization basis, in which
 * case a null figure is a dash titled with Core's reason. Older Cores without a basis list them only when published.
 */
const annualizedListed = (s: FactorSpreadSplit, sum: SpreadSummary) => spreadAnnualized(s) || !!sum.annualization?.status
/** "Long-short Q5−Q1 · validation" from Core's group names; `fallback` (today's wording) when Core names none. */
const spreadScope = (sum: SpreadSummary | undefined, template: string, fallback: string) => {
  const groups = partitionLabel(sum)
  return groups ? uiTemplate(template, [groups]) : fallback
}

const spreadTiles = (s: FactorSpreadSplit, sum: SpreadSummary): MetricGroup['tiles'] => [
  { label: uiText("Total return"), value: spct(s.totalReturn, 1), metric: 'spreadTotalReturn' },
  { label: uiText("Max drawdown"), value: signedNumber(s.maximumDrawdown == null ? null : s.maximumDrawdown * 100, 1, '%'), metric: 'spreadMaxDrawdown' },
  { label: uiText("Sharpe per bar"), value: num(s.sharpePerBar, 3), metric: 'spreadSharpePerBar' },
  ...(annualizedListed(s, sum) ? [
    { label: uiText("Annualized return"), value: spct(s.annualizedReturn, 1), metric: 'spreadAnnualizedReturn' as const, title: annualizationNote(sum.annualization) },
    { label: uiText("Annualized Sharpe"), value: num(s.annualizedSharpe, 2), metric: 'spreadAnnualizedSharpe' as const, title: annualizationNote(sum.annualization) },
  ] : []),
  { label: uiText("Hit rate"), value: pct(s.hitRate, 1), metric: 'spreadHitRate' },
  { label: uiText("Mean per bar"), value: spct(s.meanPerBar, 3), metric: 'spreadMeanPerBar' },
  { label: uiText("Observations"), value: typeof s.observations === 'number' ? int(s.observations) : '—', metric: 'spreadObservations' },
]

/** Validation long-short groups, plus the test group only when the test split is visible (the same rule as the core metrics). Values arrive from the Core summary; nothing is re-derived. */
export function spreadGroups(study: FactorDiagnostics, testShown: boolean): MetricGroup[] {
  const sum = study.spreadSummary
  if (!sum || sum.status !== 'available') return []
  const by = (split: string) => sum.splits.find((s) => s.split === split)
  const validation = by('validation')
  const test = testShown ? by('test') : undefined
  if (!validation) return []
  const info = SPREAD_INFO(sum.basis, sum.periodsPerYear)
  return [
    { heading: spreadScope(sum, 'Long-short {0} · validation', uiText("Long-short · validation")), info, infoLabel: uiText('Long-short definition'), tiles: spreadTiles(validation, sum) },
    ...(test ? [{ heading: spreadScope(sum, 'Long-short {0} · test audit', uiText("Long-short · test audit")), info, infoLabel: uiText('Long-short definition'), tiles: spreadTiles(test, sum) }] : []),
  ]
}

/**
 * The group-return curve points a Run may draw: empty unless group evidence exists for it (not single-asset), sorted by time,
 * with test-split points removed whenever the test audit is hidden. One rule for the Factor page and the Assistant result card.
 */
export function groupCurvePoints(study: FactorDiagnostics): FactorCumulativePoint[] {
  if (study.quantileEvidence.status !== 'available' || study.predictionUniverse.evaluationMode === 'single-asset-temporal') return []
  const testShown = studyTestVisible(study)
  return [...(study.quantilePath?.cumulative?.points ?? [])]
    .filter((p) => testShown || p.split !== 'test')
    .sort((a, b) => utcMs(a.timestamp) - utcMs(b.timestamp))
}

type View = 'group' | 'ic'

/**
 * The Factor page's chart card. With group curves published it is the Group cumulative return chart, with Rank IC one click
 * away in the card header; without them (single-asset Runs, older snapshots) it is the Rank IC chart. The long-short tiles
 * live under it with the other metrics (`spreadGroups`).
 */
export function FactorHero({ study, minHeight = 260 }: { study: FactorDiagnostics; minHeight?: number }) {
  const language = useLanguage()
  const testShown = studyTestVisible(study)
  const [choice, setChoice] = useState<View | null>(null)
  const quantiles = study.quantileEvidence.status === 'available' && study.predictionUniverse.evaluationMode !== 'single-asset-temporal'
  const points = groupCurvePoints(study)
  // A Study that declared 5 or 10 groups draws them from its tear sheet; every other Run keeps the tertile curve below.
  const tearSplits = quantiles ? tearHeroSplits(study) : []
  const groups = tearSplits.length > 0 || (quantiles && points.length >= 2)
  const view: View = choice ?? (groups ? 'group' : 'ic')
  const assets = study.predictionUniverse.predictionAssets?.length ?? 0
  const toggle = groups ? (
    <SegmentedToggle
      label={uiText("Hero chart")}
      value={view}
      onChange={setChoice}
      options={[
        { id: 'group', label: uiText("Group return") },
        { id: 'ic', label: uiText("Rank IC") },
      ]}
    />
  ) : undefined
  const sum = study.spreadSummary
  const basis = annualizationNote(sum?.annualization)
  const headline = (scope: string) => <MetricGrid label={uiText("Long-short headline")} scope={scope} tiles={(sum?.splits ?? []).filter(s => s.split === "validation").flatMap(s => [{ label: "Total return", value: signedNumber(s.totalReturn == null ? null : s.totalReturn * 100, 1, "%"), signed: true, metric: 'spreadTotalReturn' as const }, { label: "Max drawdown", value: signedNumber(s.maximumDrawdown == null ? null : s.maximumDrawdown * 100, 1, "%"), signed: true, metric: 'spreadMaxDrawdown' as const }, ...(sum && annualizedListed(s, sum) ? [{ label: "Annualized return", value: signedNumber(s.annualizedReturn == null ? null : s.annualizedReturn * 100, 1, "%"), signed: true, metric: 'spreadAnnualizedReturn' as const, hint: basis }, { label: "Annualized Sharpe", value: num(s.annualizedSharpe, 2), metric: 'spreadAnnualizedSharpe' as const, hint: basis }] : [])])} />
  // The chips are Core's long-short headline, named by the groups Core publishes for it ("Q5−Q1"). An older Core names
  // none: its headline is the high-minus-low tertile spread, which the scope says beside an N-group chart.
  const scope = (fallback: string) => spreadScope(sum, 'Long-short {0} · validation · development', fallback)
  if (view === 'group' && tearSplits.length > 0) {
    return <>{headline(scope(translate(language, 'Three-group long-short · validation · development', '三分组多空 · 验证集 · 开发')))}<TearGroupHero study={study} splits={tearSplits} toggle={toggle} minHeight={minHeight} /></>
  }
  if (view === 'group' && groups) {
    const cum = study.quantilePath?.cumulative
    const desc = `Compounded growth multiple of the low, middle and high factor groups and of the long-short spread (high minus low), starting near 1.0. ${cum?.basis ?? ''} ${testShown ? `${points.length} of ${int(cum?.totalRows ?? points.length)}` : points.length} bars are drawn. ${testShown ? '' : TEST_HIDDEN_NOTE + '.'}`.trim()
    return (
      <>{headline(scope("Long-short · validation · development"))}<FigureCard label={uiText("FIG A")} subtitle={uiText("Published group growth, before costs.")} caption={groupReturnCaption(study)} development
        title={uiText("Group cumulative return")}
        info={
          <>
            <p>{uiValue(desc)}</p>
            {cum?.basis && <p>{cum.basis}</p>}
          </>
        }
        toggle={toggle}
        legend={<GroupLegend testShown={testShown} />}
        table={<GroupTable points={points} />}
        minHeight={minHeight}
      >
        {({ width, height }) => (
          <GroupPlot
            points={points}
            width={width}
            height={height}
            label={uiTemplate("Low, middle and high factor groups compounded at {0}-bar horizon, gross of costs, plus the high-minus-low long-short curve.", [cum?.horizon ?? 1])}
          />
        )}
      </FigureCard></>
    )
  }
  return (
    <IcByHorizonCard
      study={study}
      minHeight={minHeight}
      toggle={toggle}
      infoExtra={
        !quantiles ? (
          <p>{uiText("Group return curves do not exist for this Run: it is scored through time on ")}{assets === 1 ? uiText("a single asset") : uiTemplate("{0} assets", [assets || 'its'])}{uiText(", so there is no cross-section to split into groups.")}</p>
        ) : undefined
      }
    />
  )
}
