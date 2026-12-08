import { useState } from 'react'
import type { SessionTrialRow } from '../api'
import { Info } from '../components/Info'
import { partitionLabel, splitLocalCurve } from '../components/spreadBasis'
import { FigureCard } from '../components/workbench/FigureCard'
import { useFitWidth } from '../design/useFitWidth'
import { num, utcDay, utcMs } from '../format'
import { coreWord, translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { CURVE_DASH, PairedCurve } from '../pages/compare/PairedCurve'
import { slotsRoute } from '../pages/compare/compareRoute'
import { testVisible } from '../pages/testGate'
import { routeHref } from '../route'
import { compareUrl, RUN_LETTERS, useRead, type Comparison } from './runHistoryApi'
import { attemptName, attemptTitle, decisionWord, selectionSplitNote } from './TuningMatrix'
import { drawable, type Attempt } from './tuningAttempts'
import './tuning.css'

type Tr = (en: string, zh: string) => string

/** Picked attempts that have a curve, in sequence order; the first is the grey reference line. */
export function curveAttempts(attempts: Attempt[], picks: string[]): Attempt[] {
  return attempts.filter((a) => picks.includes(a.runId) && drawable(a))
}

/**
 * Published cumulative high-minus-low curves of the picked attempts on one chart, drawn whole as the read-only Run
 * comparison (`/api/v1/run-compare`) publishes them: train and validation, test only past the shared test gate. Only
 * the Factor lane publishes such curves; `family` is Core's metric family of the Session, null when not published.
 */
export function OverlaidCurves({ projectId, attempts, picks, family }: { projectId: string; attempts: Attempt[]; picks: string[]; family: string | null }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const factorLane = family === 'factor'
  const drawn = factorLane ? curveAttempts(attempts, picks) : []
  const url = drawn.length >= 2 ? compareUrl(drawn.map((a) => ({ project: projectId, run: a.runId }))) : undefined
  const state = useRead<Comparison>(url)
  if (family === null) {
    return <p className="muted small tn-note">{tr('Core publishes no metric family for this Session.', 'Core 没有发布此会话的指标族。')}</p>
  }
  if (!factorLane) {
    return <p className="muted small tn-note">{tr('This lane publishes no per-attempt curve.', '此方向没有逐次曲线。')}</p>
  }
  if (drawn.length < 2) {
    return <p className="muted small tn-note">{tr('Pick two to four finished attempts in the matrix.', '在矩阵中选择二到四次已完成的尝试。')}</p>
  }
  if (!state) return <p className="muted small tn-note" role="status">{tr('Loading the published curves…', '正在加载已发布的曲线……')}</p>
  if (state.error || !state.data) return <p className="muted small tn-note" role="alert">{tr('Core could not compare these Runs: ', 'Core 无法比较这些运行：')}<span className="mono">{state.error}</span></p>
  return <CurveFigure comparison={state.data} drawn={drawn} projectId={projectId} tr={tr} />
}

export function CurveFigure({ comparison: c, drawn, projectId, tr }: { comparison: Comparison; drawn: Attempt[]; projectId: string; tr: Tr }) {
  const compareHref = routeHref(slotsRoute(projectId, drawn.map((a) => ({ project: projectId, run: a.runId }))))
  const link = <a href={compareHref}>{tr('Open these Runs in the Run comparison', '在运行对比中打开这些运行')}</a>
  if (c.status !== 'comparable') {
    const fields = c.differences.map((d) => d.field).join(', ')
    return <p className="muted small tn-note">{tr(`Core marks these Runs not comparable (${fields || 'no field named'}). `, `Core 判定这些运行不可比较（${fields || '未注明字段'}）。`)}{link}</p>
  }
  if (!c.factors || c.factors.length !== drawn.length) {
    return <p className="muted small tn-note">{tr('Core published no curve for these Runs. ', 'Core 没有为这些运行发布曲线。')}{link}</p>
  }
  // Each level compounds from the Run's first published bar, so a validation-only slice would still carry the train
  // split. The whole published curve is drawn instead, as on the Run comparison page; test passes the shared gate.
  const series = c.factors.map((f) => f.points.filter((p) => p.split !== 'test' || testVisible(f.protocol, f.summary)))
  // The comparison keeps the three-group curve and names its groups ("Q3−Q1"); older Cores name none.
  const groups = partitionLabel(c.factors[0])
  const splits = (i: number) => [...new Set(series[i].map((p) => p.split))].map(coreWord).join(tr(', ', '、'))
  const dash = (i: number) => (i === 0 ? tr('grey', '灰色') : CURVE_DASH[i] ? tr(i === 2 ? 'dashed' : 'dotted', i === 2 ? '虚线' : '点线') : tr('solid', '实线'))
  const legend = (
    <span className="tn-curve-legend">
      {drawn.map((a, i) => <span key={a.runId} data-letter={RUN_LETTERS[i]}><strong className="mono">{RUN_LETTERS[i]}</strong> {attemptTitle(a, tr)} ({dash(i)})</span>)}
    </span>
  )
  const table = (
    <table className="tbl">
      <caption className="small muted">{tr('Drawn curves: each level is a growth multiple compounded from the first published bar', '已绘制曲线：每个水平都是自首个发布的 K 线起复利的增长倍数')}</caption>
      <thead><tr><th scope="col">{tr('Line', '线')}</th><th scope="col">{tr('Attempt', '尝试')}</th><th scope="col">{tr('Splits drawn', '已绘制数据段')}</th><th scope="col">{tr('Points drawn', '绘制点数')}</th><th scope="col">{tr('Level at the last drawn point (growth multiple compounded from the first published bar)', '最后绘制点的水平（自首个发布的 K 线起复利的增长倍数）')}</th></tr></thead>
      <tbody>{drawn.map((a, i) => <tr key={a.runId}><td className="mono">{RUN_LETTERS[i]}</td><th scope="row">{attemptName(a, tr)}</th><td>{splits(i)}</td><td className="mono">{series[i].length}</td><td className="mono">{num(series[i].at(-1)?.spread, 4)}</td></tr>)}</tbody>
    </table>
  )
  return (
    <>
      <FigureCard
        title={tr('Overlaid curves of the picked attempts', '所选尝试的叠加曲线')}
        subtitle={groups
          ? uiTemplate('Cumulative {0} growth multiple, compounded from the first published bar across the train and validation splits (test only where Core publishes a visible test audit); as published, not rebased.', [groups])
          : tr('Cumulative high-minus-low growth multiple, compounded from the first published bar across the train and validation splits (test only where Core publishes a visible test audit); as published, not rebased.', '高减低累计增长倍数，自首个发布的 K 线起跨训练集和验证集复利（测试集仅在 Core 发布可见的测试审计时绘制）；按发布值绘制，未重新定基。')}
        label={tr('FIG T1', '图 T1')}
        caption={tr('Line A is grey; the others share one accent and differ by dash. Every level carries all compounding before it, train split included, so a gap between lines in the validation split can come from the train split. Gross of costs; with a horizon above 1 bar the forward returns overlap, which can overstate compounded growth. This is no executed portfolio and picks no winner.', '线 A 为灰色，其余共用一种强调色并以线型区分。每个水平都包含此前的全部复利（含训练集），因此验证集中线与线的差距可能来自训练集。未扣成本；周期大于 1 根 K 线时前向收益有重叠，可能夸大复利增长。这不是实际执行的组合，也不挑选胜者。')}
        development
        legend={legend}
        table={table}
        minHeight={240}
        icon="tuning"
      >
        {({ width, height }) => <PairedCurve series={series} group="spread" width={width} height={height} />}
      </FigureCard>
      <p className="small lib-after">{link}</p>
    </>
  )
}

const L = 56
const R = 16
const T = 14
const B = 30

/**
 * Core's objective value for every attempt in sequence order, with the leader value each attempt was judged against
 * drawn as a step line. Both numbers are copied from the Session record; the chart only places them.
 */
export function AttemptChart({ attempts, width, height, tr }: { attempts: Attempt[]; width: number; height: number; tr: Tr }) {
  const values = attempts.flatMap((a) => [a.value, a.leaderValue]).filter((v): v is number => v !== null)
  if (!values.length) return <p className="muted small">{tr('No attempt has a published objective value yet.', '还没有尝试发布目标值。')}</p>
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (hi === lo) { hi += 1; lo -= 1 }
  const pad = (hi - lo) * 0.1
  lo -= pad
  hi += pad
  const n = attempts.length
  const x = (i: number) => L + (n === 1 ? 0.5 : i / (n - 1)) * (width - L - R)
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (height - T - B)
  let step = ''
  let open = false
  attempts.forEach((a, i) => {
    if (i === 0 || a.leaderValue === null) { open = false; return }
    step += `${open ? 'L' : 'M'}${x(i - 1)},${y(a.leaderValue)} H${x(i)} `
    open = true
  })
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - L - R) / 36))))
  return (
    <svg className="tn-fig" width={width} height={height} role="img" aria-label={tr(`Objective value of ${n} attempts in sequence order, with the leader value each was judged against`, `按顺序排列的 ${n} 次尝试的目标值，以及每次尝试所对照的最佳值`)}>
      {[hi - pad, lo + pad].map((t) => <g key={t}><line className="ax" x1={L} x2={width - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{t.toFixed(4)}</text></g>)}
      {lo < 0 && hi > 0 && <line className="zero" x1={L} x2={width - R} y1={y(0)} y2={y(0)} />}
      {step && <path className="tn-step" d={step.trim()} data-series="leader" />}
      {attempts.map((a, i) => {
        const cx = x(i)
        if (a.value === null) {
          const cy = height - B
          return <path key={a.runId} className={`tn-pt is-${a.decision.toLowerCase()}`} d={`M${cx - 4},${cy - 4}L${cx + 4},${cy + 4}M${cx + 4},${cy - 4}L${cx - 4},${cy + 4}`} data-run={a.runId}><title>{attemptTitle(a, tr)}</title></path>
        }
        const cy = y(a.value)
        return (
          <g key={a.runId} data-run={a.runId}>
            {a.leader && <circle className="tn-pt-ring" cx={cx} cy={cy} r={8} />}
            <rect className={`tn-pt is-${a.decision.toLowerCase()}`} x={cx - 4} y={cy - 4} width={8} height={8}><title>{`${attemptTitle(a, tr)}: ${num(a.value, 4)}`}</title></rect>
          </g>
        )
      })}
      {attempts.map((a, i) => (i % every === 0 || i === n - 1) && <text key={`x${a.runId}`} x={x(i)} y={height - 8} textAnchor="middle">{a.role === 'baseline' ? 'B' : `#${a.sequence}`}</text>)}
    </svg>
  )
}

/** `split` is the selection split Core declares for the Study, null when it declares none. */
export function AttemptRunChart({ attempts, metric, split }: { attempts: Attempt[]; metric: string | null; split: string | null }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const name = metric ?? tr('objective', '目标')
  const table = (
    <table className="tbl">
      <caption className="small muted">{tr(`${name} by attempt, as Core recorded it`, `每次尝试的 ${name}，按 Core 记录`)}</caption>
      <thead><tr><th scope="col">{tr('Attempt', '尝试')}</th><th scope="col">{tr('Decision', '决定')}</th><th scope="col">{tr('Objective value', '目标值')}</th><th scope="col">{tr('Leader value judged against', '所对照的最佳值')}</th></tr></thead>
      <tbody>{attempts.map((a) => <tr key={a.runId} data-run={a.runId}><th scope="row">{attemptName(a, tr)}</th><td>{decisionWord(a.decision, a.verdict, tr)}</td><td className="mono">{num(a.value, 4)}</td><td className="mono">{num(a.leaderValue, 4)}</td></tr>)}</tbody>
    </table>
  )
  return (
    <FigureCard
      title={tr('Objective value across attempts', '各次尝试的目标值')}
      subtitle={tr(`${name}, in sequence order; every attempt the Session recorded.`, `${name}，按顺序；包括会话记录的每一次尝试。`)}
      label={tr('FIG T2', '图 T2')}
      caption={tr(`Squares are attempts (filled KEEP, hollow REVERT, dashed the baseline; a cross on the axis is a CRASH), the ring marks the current leader and the step line is the leader value each attempt was judged against. ${selectionSplitNote(split, tr)}`, `方块代表尝试（实心为保留，空心为还原，虚线框为基线；轴上的叉为崩溃），圆环标出当前最佳，阶梯线为每次尝试所对照的最佳值。${selectionSplitNote(split, tr)}`)}
      development
      table={table}
      minHeight={220}
      icon="tuning"
    >
      {({ width, height }) => <AttemptChart attempts={attempts} width={width} height={height} tr={tr} />}
    </FigureCard>
  )
}

// ------------------------------------------------------------------------------------- Session trial curves

/** `growth`: `{timestamp,split,value}` levels over time (Factor long-short or Portfolio net growth); `rank-ic`: validation rank IC by horizon. */
export type CurveMode = 'growth' | 'rank-ic' | 'portfolio'
/**
 * `hypothesis` is the trial's recorded hypothesis, null when Core publishes none. `splitLocal` growth levels restart at 1
 * in each split (Core names the spread's groups), so the line breaks between splits instead of joining them.
 */
export type TrialLine = { run: string; label: string; baseline: boolean; hypothesis: string | null; splitLocal?: boolean; points: { x: number; y: number; split?: string }[] }

/** A trial's recorded hypothesis as published; Core's fixed baseline label is the one translated word. */
export const hypothesisText = (h: string) => (h === 'Fixed Session baseline' ? uiText('Fixed Session baseline') : h)
/** A line's hover name: its label, then its hypothesis when published. */
const lineName = (l: TrialLine) => (l.hypothesis ? `${l.label} · ${hypothesisText(l.hypothesis)}` : l.label)

const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * One line per Session trial from the points `/api/v1/session-trials` publishes, all of the first published curve kind.
 * Growth points are placed by their UTC time; rank IC points are the validation split by horizon. Nothing is derived.
 */
export function trialLines(rows: SessionTrialRow[], labelOf: (row: SessionTrialRow) => string): { mode: CurveMode | null; lines: TrialLine[] } {
  const kind = rows.find((r) => r.curveKind && (r.points?.length ?? 0) > 0)?.curveKind ?? null
  const mode: CurveMode | null = kind === 'rank-ic-by-horizon' ? 'rank-ic' : kind === 'long-short-growth' ? 'growth' : kind === 'portfolio-net-growth' ? 'portfolio' : null
  if (!mode) return { mode: null, lines: [] }
  const lines = rows.filter((r) => r.curveKind === kind).map((r): TrialLine => {
    const splitLocal = mode === 'growth' && splitLocalCurve(r)
    return {
      run: r.trial.run,
      label: labelOf(r),
      baseline: r.sequence === 0 || r.role === 'baseline',
      hypothesis: r.hypothesis || null,
      ...(splitLocal ? { splitLocal } : {}),
      points: (r.points ?? []).flatMap((p) => {
        if (mode === 'rank-ic') return p.split === 'validation' && finiteNumber(p.horizon) && finiteNumber(p.meanRankIc) ? [{ x: p.horizon, y: p.meanRankIc }] : []
        const x = typeof p.timestamp === 'string' ? utcMs(p.timestamp) : Number.NaN
        return finiteNumber(p.value) && Number.isFinite(x) ? [splitLocal ? { x, y: p.value, split: p.split } : { x, y: p.value }] : []
      }),
    }
  })
  return { mode, lines: lines.filter((l) => l.points.length >= (mode === 'rank-ic' ? 1 : 2)) }
}

const CL = 52
const CR = 16
const CT = 22
const CB = 26

/**
 * Every trial's curve on one chart, no legend. The hovered line is drawn on top in the text colour and the others fade;
 * `marked` lines (the attempt-matrix picks) take the accent. Growth levels get a dashed reference at 1, rank IC at 0.
 */
export function TrialCurveChart({ mode, lines, width, height, focus, onFocus, marked }: { mode: CurveMode; lines: TrialLine[]; width: number; height: number; focus: string | null; onFocus: (run: string | null) => void; marked: string[] }) {
  if (!lines.length) return null
  const reference = mode === 'rank-ic' ? 0 : 1
  const ys = lines.flatMap((l) => l.points.map((p) => p.y))
  let lo = Math.min(reference, ...ys)
  let hi = Math.max(reference, ...ys)
  if (hi === lo) { hi += 1; lo -= 1 }
  const horizons = mode === 'rank-ic' ? [...new Set(lines.flatMap((l) => l.points.map((p) => p.x)))].sort((a, b) => a - b) : []
  const xs = lines.flatMap((l) => l.points.map((p) => p.x))
  const start = Math.min(...xs)
  const end = Math.max(...xs, start + 1)
  const plotW = width - CL - CR
  const x = mode === 'rank-ic'
    ? (v: number) => CL + (horizons.length === 1 ? 0.5 : horizons.indexOf(v) / (horizons.length - 1)) * plotW
    : (v: number) => CL + ((v - start) / (end - start)) * plotW
  const y = (v: number) => CT + ((hi - v) / (hi - lo)) * (height - CT - CB)
  const digits = mode === 'rank-ic' ? 3 : 2
  // A split-local line starts a new subpath at each split: levels restart at 1, so no segment joins two splits.
  const path = (l: TrialLine) => l.points.map((p, i) => `${i && !(l.splitLocal && p.split !== l.points[i - 1].split) ? 'L' : 'M'}${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ')
  const rank = (l: TrialLine) => (l.run === focus ? 2 : marked.includes(l.run) ? 1 : 0)
  const ordered = [...lines].sort((a, b) => rank(a) - rank(b))
  const focused = lines.find((l) => l.run === focus)
  const last = focused?.points.at(-1)
  return (
    <svg className={`tn-curves${focused ? ' has-focus' : ''}`} width={width} height={height} role="img" aria-label={uiTemplate('Curves of {0} Session trials', [lines.length])} onMouseLeave={() => onFocus(null)}>
      {[hi, (hi + lo) / 2, lo].map((t) => <g key={t}><line className="ax" x1={CL} x2={width - CR} y1={y(t)} y2={y(t)} /><text x={CL - 6} y={y(t) + 4} textAnchor="end">{t.toFixed(digits)}</text></g>)}
      <line className="ref" x1={CL} x2={width - CR} y1={y(reference)} y2={y(reference)} />
      {ordered.map((l) => (
        <g key={l.run} data-run={l.run} onMouseEnter={() => onFocus(l.run)}>
          <path className={`tn-line${l.baseline ? ' is-baseline' : ''}${marked.includes(l.run) ? ' is-marked' : ''}${l.run === focus ? ' is-focus' : ''}`} d={path(l)} />
          {mode === 'rank-ic' && l.points.map((p) => <circle key={p.x} className="tn-dot" cx={x(p.x)} cy={y(p.y)} r={l.run === focus ? 3 : 2} />)}
          <path className="tn-hit" d={path(l)}><title>{`${lineName(l)} · ${num(l.points.at(-1)?.y, 4)}`}</title></path>
        </g>
      ))}
      {focused && last && <text className="tn-readout" x={CL} y={12}>{`${lineName(focused)} · ${num(last.y, 4)}`}</text>}
      {mode === 'rank-ic'
        ? horizons.map((h) => <text key={h} x={x(h)} y={height - 8} textAnchor="middle">{h}</text>)
        : <><text x={CL} y={height - 8}>{utcDay(new Date(start).toISOString())}</text><text x={width - CR} y={height - 8} textAnchor="end">{utcDay(new Date(end).toISOString())}</text></>}
    </svg>
  )
}

const CURVE_HELP: Record<CurveMode, string> = {
  growth: 'Each line is one trial’s published cumulative long-short growth multiple, compounded from the first published bar, gross of costs. Test points appear only where Core publishes a visible audit.',
  portfolio: 'Each line is one trial’s published net growth path. Test points appear only where Core publishes a visible audit.',
  'rank-ic': 'Each line is one trial’s validation mean rank IC by forward horizon; compare it against zero.',
}

/**
 * The "Curves compared" card over `/api/v1/session-trials`: `rows` undefined while loading, `error` the backend's reason.
 * The data table under the chart is the drawing's text alternative.
 */
export function TrialCurvesCard({ rows, error, labelOf, marked }: { rows?: SessionTrialRow[]; error?: string; labelOf: (row: SessionTrialRow) => string; marked: string[] }) {
  const [fit, width] = useFitWidth<HTMLDivElement>(320)
  const [focus, setFocus] = useState<string | null>(null)
  const published = rows ? trialLines(rows, labelOf) : { mode: null, lines: [] }
  // A curve kind whose every line lacks enough drawable points draws nothing, the same as no curve.
  const { mode, lines } = published.lines.length ? published : { mode: null, lines: [] }
  const hypotheses = lines.some((l) => l.hypothesis)
  // A growth curve whose groups Core names is read as that spread, split by split, not as one compounded path.
  const groups = mode === 'growth' ? partitionLabel(rows?.find((r) => r.curveKind === 'long-short-growth' && splitLocalCurve(r))) : null
  const help = mode && (groups
    ? uiTemplate('Each line is one trial’s published {0} gross growth index, drawn split by split. Test points appear only where Core publishes a visible audit.', [groups])
    : uiText(CURVE_HELP[mode]))
  const body = error
    ? <p className="small muted" role="alert">{uiText('Core could not list the trials of this Session:')} <span className="mono">{error}</span></p>
    : !rows ? <p className="small muted" role="status">{uiText('Loading…')}</p>
    : !mode ? <p className="small muted">{uiText('No trial of this Session publishes a curve.')}</p>
    : <TrialCurveChart mode={mode} lines={lines} width={width} height={280} focus={focus} onFocus={setFocus} marked={marked} />
  return (
    <section className="tn-card tn-curves-card" aria-labelledby="tn-curves">
      <header className="tn-card-head">
        <h2 id="tn-curves">{uiText('Curves compared')}</h2>
        {rows && mode && <span className="small muted">{uiTemplate('{0} of {1} trials drawn', [lines.length, rows.length])}</span>}
        {mode && <Info label={uiTemplate('{0}: how to read it', [uiText('Curves compared')])}><p>{help}</p><p>{uiText('Hover a line to highlight it; trials picked in the attempt matrix use the accent colour.')}</p></Info>}
      </header>
      <div className="tn-curves-body" ref={fit}>{body}</div>
      {mode && lines.length > 0 && (
        <details className="tn-curve-table">
          <summary>{uiText('Data table')}</summary>
          <table className="tbl">
            <thead><tr><th scope="col">{uiText('Trial')}</th>{hypotheses && <th scope="col">{uiText('Hypothesis')}</th>}<th scope="col">{uiText('Points drawn')}</th><th scope="col">{uiText('Last drawn value')}</th></tr></thead>
            <tbody>{lines.map((l) => <tr key={l.run} data-run={l.run}><th scope="row">{l.label}</th>{hypotheses && <td>{l.hypothesis ? hypothesisText(l.hypothesis) : '—'}</td>}<td className="mono">{l.points.length}</td><td className="mono">{num(l.points.at(-1)?.y, 4)}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </section>
  )
}
