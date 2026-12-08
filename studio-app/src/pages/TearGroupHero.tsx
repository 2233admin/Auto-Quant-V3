import { MetricExplanation } from '../components/MetricExplanation'
import { Select } from '../components/ui'
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { translate, uiText, useLanguage } from '../i18n'
import type { FactorDiagnostics, FactorSplit } from '../api'
import type { TearPoint } from './tearSheetTypes'
import { FigureCard } from '../components/workbench'
import { SignedCurve, type CurvePoint } from '../components/SignedCurve'
import { signRole } from '../design/signConvention'
import { chartTextWidth, niceTicks, SPLIT_LABEL } from './factorMath'
import { gatedSplits, studyTestVisible, TEST_HIDDEN_NOTE } from './testGate'
import { utcDay, utcMs } from '../format'

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const growth = (v: number | null | undefined) => (finite(v) ? `${v.toFixed(3)}×` : '—')

/** Declared group counts the hero draws from the tear sheet; a three-group Study keeps the tertile curve. */
const HERO_QUANTILES = [5, 10]

/**
 * Splits whose N-group tear-sheet path the hero may draw, in train, validation, test order: empty unless the tear sheet is
 * available, declares 5 or 10 groups and its outcome is a forward return (the tear sheet's own condition for return curves).
 * Test is dropped by the shared gate before any value is read, and a split needs at least two published rows to be drawn.
 */
export function tearHeroSplits(study: FactorDiagnostics): FactorSplit[] {
  const sheet = study.tearSheet
  if (!sheet || sheet.status !== 'available' || !HERO_QUANTILES.includes(sheet.quantiles ?? 0) || sheet.outcome !== 'forward-return') return []
  return gatedSplits(study, ['train', 'validation', 'test'] as const).filter((s) => (sheet.splits?.[s]?.path?.length ?? 0) >= 2)
}

type Series = { name: string; stroke: string; width: number; dash?: string; round?: boolean; opacity?: number }

/** Monochrome like the tertile hero: Q1 dotted, Qn solid, the groups between dashed and darker towards the top. */
function groupSeries(n: number): Series[] {
  return Array.from({ length: n }, (_, q) =>
    q === 0
      ? { name: 'Q1', stroke: 'var(--stroke)', width: 1.6, dash: '1.5 3', round: true }
      : q === n - 1
        ? { name: `Q${n}`, stroke: 'var(--muted)', width: 1.8 }
        : { name: `Q${q + 1}`, stroke: 'var(--muted)', width: 1.2, dash: '6 3', opacity: 0.45 + (0.4 * q) / (n - 1) },
  )
}

/** One published value per row; a missing or null value is a gap, never zero. */
const groupValue = (p: TearPoint, q: number) => p.groupCumulative[q] ?? null

const m = { l: 56, r: 16, t: 22, b: 40 }

/**
 * Left edge of a `width`-wide hover readout for a pointer at `px` on a plot `W` wide: right of the pointer, flipped to its
 * left when it would cross the right margin, and always inside the plot.
 */
export function readoutX(px: number, W: number, width: number) {
  const want = px + 12 + width > W - m.r ? px - 12 - width : px + 12
  return Math.max(0, Math.min(W - width, want))
}

/** Runs of consecutive finite points, so a null value breaks the line instead of joining across it. */
function runs(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): CurvePoint[][] {
  const out: CurvePoint[][] = []
  let run: CurvePoint[] = []
  values.forEach((v, i) => {
    if (finite(v)) run.push([x(i), y(v)])
    else if (run.length) { out.push(run); run = [] }
  })
  if (run.length) out.push(run)
  return out
}
const pathOf = (parts: CurvePoint[][]) => parts.map((run) => run.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' ')).join(' ')

export type ReadoutLine = { kind: 'header' | 'spread' | 'group'; text: string; x: number; y: number }

/**
 * The hover readout of the N-group plot, laid out from its own text: the date and split, the spread on a line of its own,
 * then the groups from the top, in two columns once there are more than five. Widths come from the text, so no line runs
 * out of the box or into the next column. `x` and `y` are text baselines relative to the box's top-left corner.
 */
export function readoutLayout(header: string, spread: string, groups: string[]): { width: number; height: number; lines: ReadoutLine[] } {
  const columns = groups.length > 5 ? 2 : 1
  const perColumn = Math.ceil(groups.length / columns)
  const colW = Math.max(0, ...groups.map((g) => chartTextWidth(g, true))) + 12
  return {
    width: 16 + Math.max(chartTextWidth(header), chartTextWidth(spread, true), columns * colW - 12),
    height: 48 + perColumn * 16,
    lines: [
      { kind: 'header', text: header, x: 8, y: 16 },
      { kind: 'spread', text: spread, x: 8, y: 34 },
      ...groups.map((text, i): ReadoutLine => ({ kind: 'group', text, x: 8 + Math.floor(i / perColumn) * colW, y: 52 + (i % perColumn) * 16 })),
    ],
  }
}

/** The N group indices and the long-short gross index of one split, drawn from the published tear-sheet path at `width` x `height` CSS px. */
export function TearGroupPlot({ rows, quantiles, split, spreadName, width: W, height: H, label }: {
  rows: TearPoint[]; quantiles: number; split: FactorSplit; spreadName: string; width: number; height: number; label: string
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const series = groupSeries(quantiles)
  const t = rows.map((p) => utcMs(p.timestamp))
  const t0 = t[0]
  const t1 = t[t.length - 1]
  const all = rows.flatMap((p) => [...series.map((_, q) => groupValue(p, q)), p.grossCumulative]).filter(finite)
  const ticks = niceTicks(Math.min(1, ...all), Math.max(1, ...all), 5)
  const lo = Math.min(ticks[0], ...all)
  const hi = Math.max(ticks[ticks.length - 1], ...all)
  const x = (i: number) => m.l + ((t[i] - t0) / (t1 - t0 || 1)) * (W - m.l - m.r)
  const xMs = (ms: number) => m.l + ((ms - t0) / (t1 - t0 || 1)) * (W - m.l - m.r)
  const y = (v: number) => m.t + ((hi - v) / (hi - lo || 1)) * (H - m.t - m.b)
  const spread = rows.map((p) => p.grossCumulative)
  const last = spread[spread.length - 1]
  const years: number[] = []
  for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) years.push(Date.UTC(yr, 0, 1))

  const nearest = (clientX: number) => {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box) return null
    const px = ((clientX - box.left) / box.width) * W
    let best = 0
    for (let i = 1; i < t.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i
    return best
  }
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Escape') return
    e.preventDefault()
    if (e.key === 'Escape') return setHover(null)
    setHover((h) => Math.max(0, Math.min(rows.length - 1, (h ?? (e.key === 'ArrowRight' ? -1 : rows.length)) + (e.key === 'ArrowRight' ? 1 : -1))))
  }
  const hp = hover !== null ? rows[hover] : null
  const readout = hp
    ? readoutLayout(`${utcDay(hp.timestamp)} · ${SPLIT_LABEL[split]}`, `${spreadName}: ${growth(hp.grossCumulative)}`, series.map((s, q) => `${s.name}: ${growth(groupValue(hp, q))}`).reverse())
    : null
  const boxW = readout?.width ?? 0
  const bx = hover !== null ? readoutX(x(hover), W, boxW) : 0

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
      <text x={m.l + 5} y={m.t - 8} className="ax">{SPLIT_LABEL[split]}</text>
      {years
        .filter((yr) => yr > t0 + 90 * 864e5 && yr < t1 - 90 * 864e5)
        .map((yr) => (
          <g key={yr}>
            <line x1={xMs(yr)} x2={xMs(yr)} y1={H - m.b} y2={H - m.b + 4} stroke="var(--stroke)" />
            <text x={xMs(yr)} y={H - m.b + 16} textAnchor="middle" className="ax">{new Date(yr).getUTCFullYear()}</text>
          </g>
        ))}
      <text x={m.l} y={H - 8} textAnchor="start" className="ax faint">{utcDay(rows[0].timestamp)}</text>
      <text x={W - m.r} y={H - 8} textAnchor="end" className="ax faint">{utcDay(rows[rows.length - 1].timestamp)}</text>
      {series.map((s, q) => (
        <path key={s.name} data-series={s.name} d={pathOf(runs(rows.map((p) => groupValue(p, q)), x, y))} fill="none" stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash} opacity={s.opacity} strokeLinejoin="round" strokeLinecap={s.round ? 'round' : undefined} />
      ))}
      {/* The long-short gross curve in the sign colours against the starting 1.0, one piece per run of published values. */}
      {runs(spread, x, y).map((run, i) => (
        <SignedCurve key={i} pts={run} baseY={y(1)} x0={m.l} x1={W - m.r} top={m.t} bottom={H - m.b} width={2.2} casing />
      ))}
      {finite(last) && (
        <text x={W - m.r - 4} y={y(last) + (last >= 1 ? 18 : -8)} textAnchor="end" className="val end-label" data-sign={signRole(last - 1)}>{growth(last)}</text>
      )}
      {hp && readout && hover !== null && (
        <g pointerEvents="none">
          <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={H - m.b} stroke="var(--text)" strokeWidth="1" strokeDasharray="2 2" />
          {series.map((s, q) => {
            const v = groupValue(hp, q)
            return finite(v) ? <circle key={s.name} cx={x(hover)} cy={y(v)} r="3" fill={s.stroke} stroke="var(--bg)" strokeWidth="1.5" /> : null
          })}
          {finite(hp.grossCumulative) && <circle cx={x(hover)} cy={y(hp.grossCumulative)} r="3.2" fill="var(--text)" stroke="var(--bg)" strokeWidth="1.5" />}
          <rect x={bx} y={m.t + 4} width={readout.width} height={readout.height} fill="var(--raised)" stroke="var(--line-strong)" />
          {readout.lines.map((line, i) => (
            <text key={i} x={bx + line.x} y={m.t + 4 + line.y} className={line.kind === 'header' ? 'ax' : 'val'} data-sign={line.kind === 'spread' && finite(hp.grossCumulative) ? signRole(hp.grossCumulative - 1) : undefined}>
              {line.text}
            </text>
          ))}
        </g>
      )}
    </svg>
  )
}

/** The plotted values as a table: one row per published bar, one column per group and the spread; null shows as a dash. */
export function TearGroupTable({ rows, quantiles, spreadName }: { rows: TearPoint[]; quantiles: number; spreadName: string }) {
  const names = groupSeries(quantiles).map((s) => s.name)
  return (
    <table className="tbl">
      <caption className="small muted">{uiText("Compounded group growth multiples")}</caption>
      <thead>
        <tr>
          <th scope="col">{uiText("Date")}</th>
          {names.map((name) => <th key={name} scope="col" className="r">{name}</th>)}
          <th scope="col" className="r">{spreadName}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.timestamp}>
            <td className="mono">{utcDay(p.timestamp)}</td>
            {names.map((name, q) => <td key={name} className="r mono">{growth(groupValue(p, q))}</td>)}
            <td className="r mono">{growth(p.grossCumulative)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * The Factor page's group-return hero for a Study that declared 5 or 10 groups: every group index and the long-short gross
 * index of one split, read from the published tear-sheet path. `splits` comes from `tearHeroSplits`, so the test split is
 * offered only once the shared gate allows it; validation is the default.
 */
export function TearGroupHero({ study, splits, toggle, minHeight }: { study: FactorDiagnostics; splits: FactorSplit[]; toggle?: ReactNode; minHeight: number }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const [chosen, setChosen] = useState<FactorSplit>('validation')
  const sheet = study.tearSheet
  const split = splits.includes(chosen) ? chosen : splits.includes('validation') ? 'validation' : splits[0]
  const data = split ? sheet?.splits?.[split] : undefined
  if (!sheet || !split || !data) return null
  const n = sheet.quantiles ?? 0
  const rows = [...data.path].sort((a, b) => utcMs(a.timestamp) - utcMs(b.timestamp))
  const testShown = studyTestVisible(study)
  const splitName = (s: FactorSplit) => s === 'validation' ? tr('Validation', '验证集') : s === 'train' ? tr('Train', '训练集') : tr('Test audit', '测试审计')
  const spreadName = tr('Long-short gross', '多空毛收益')
  const series = groupSeries(n)
  const caption = tr(
    `${n} groups, as declared by the Study. Drawn: the ${splitName(split)} split. Each split's index restarts at 1, unlike the three-group curve, which runs continuously across splits.`,
    `${n} 个分组，由 Study 声明。当前绘制：${splitName(split)}。每个划分的指数都从 1 重新开始；三分组曲线则跨划分连续累计。`,
  )
  const desc = tr(
    `Compounded growth index of each of the ${n} factor groups (Q1 lowest factor, Q${n} highest) and of the long-short gross spread (Q${n} minus Q1), from the tear-sheet path the Study published for the ${splitName(split)} split, gross of costs. ${rows.length} bars are drawn.`,
    `${n} 个因子分组（Q1 为因子最低，Q${n} 为最高）各自的复利增长指数，以及多空毛收益（Q${n} 减 Q1），取自 Study 为${splitName(split)}发布的完整报告路径，未扣除成本。共绘制 ${rows.length} 根 K 线。`,
  )
  const legend = (
    <span className="legend">
      <label className="legend-item">
        {tr('Evidence split', '证据划分')}{' '}
        <Select aria-label={tr('Hero chart split', '主图的数据划分')} value={split} onChange={next => setChosen(next as FactorSplit)}
          options={splits.map(s => ({ value: s, label: splitName(s) }))} />
      </label>
      {series.map((s) => (
        <span key={s.name} className="legend-item">
          <svg width="22" height="12" aria-hidden="true">
            <line x1="0" y1="6" x2="22" y2="6" stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash} opacity={s.opacity} strokeLinecap={s.round ? 'round' : undefined} />
          </svg>
          <span>{s.name}</span>
        </span>
      ))}
      <span className="legend-item">
        <svg width="22" height="12" aria-hidden="true">
          <line x1="0" y1="6" x2="22" y2="6" stroke="var(--text)" strokeWidth={2.2} />
        </svg>
        <span>{tr(`Long-short gross (Q${n} minus Q1)`, `多空毛收益（Q${n} 减 Q1）`)}</span>
      </span>
      {!testShown && <span className="faint">{uiText(TEST_HIDDEN_NOTE)}</span>}
    </span>
  )
  return (
    <FigureCard
      label={uiText("FIG A")}
      subtitle={uiText("Published group growth, before costs.")}
      caption={caption}
      development
      title={uiText("Group cumulative return")}
      info={
        <>
          <p>{desc}</p>
          {!testShown && <p>{uiText(TEST_HIDDEN_NOTE)}</p>}
          <MetricExplanation id="tearGroupGrowth" />
          <MetricExplanation id="tearLongShort" />
        </>
      }
      toggle={toggle}
      legend={legend}
      table={<TearGroupTable rows={rows} quantiles={n} spreadName={spreadName} />}
      minHeight={minHeight}
    >
      {({ width, height }) => (
        <TearGroupPlot
          rows={rows}
          quantiles={n}
          split={split}
          spreadName={spreadName}
          width={width}
          height={height}
          label={tr(
            `Q1 to Q${n} factor groups compounded at the ${sheet.primaryHorizon ?? 1}-bar horizon within the ${splitName(split)} split, gross of costs, plus the Q${n}-minus-Q1 long-short gross curve.`,
            `Q1 至 Q${n} 因子分组在${splitName(split)}内按 ${sheet.primaryHorizon ?? 1} 根 K 线周期的复利曲线（未扣成本），以及 Q${n} 减 Q1 的多空毛收益曲线。`,
          )}
        />
      )}
    </FigureCard>
  )
}
