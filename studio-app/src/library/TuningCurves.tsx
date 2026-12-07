import { FigureCard } from '../components/workbench/FigureCard'
import { num } from '../format'
import { coreWord, translate, useLanguage } from '../i18n'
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
    return <p className="muted small tn-note">{tr('Core publishes no metric family for this Session, so no per-attempt curve is overlaid. The run chart below draws the published values in order.', 'Core 没有发布此会话的指标族，因此不叠加逐次曲线。下方的序列图按顺序绘制已发布的数值。')}</p>
  }
  if (!factorLane) {
    return <p className="muted small tn-note">{tr('This Session’s lane publishes one objective value per attempt and no per-attempt curve, so no curves are overlaid. The run chart below draws the published values in order.', '此会话所属方向每次尝试只发布一个目标值，没有逐次曲线，因此不叠加曲线。下方的序列图按顺序绘制已发布的数值。')}</p>
  }
  if (drawn.length < 2) {
    return <p className="muted small tn-note">{tr('Pick two to four finished attempts in the matrix to overlay their curves. Crashed attempts have no curve.', '在矩阵中选择二到四次已完成的尝试即可叠加曲线。崩溃的尝试没有曲线。')}</p>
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
    return <p className="muted small tn-note">{tr(`Core marks these Runs not comparable (${fields || 'no field named'}), so no curve is overlaid. `, `Core 判定这些运行不可比较（${fields || '未注明字段'}），因此不叠加曲线。`)}{link}</p>
  }
  if (!c.factors || c.factors.length !== drawn.length) {
    return <p className="muted small tn-note">{tr('Core published no curve for these Runs. ', 'Core 没有为这些运行发布曲线。')}{link}</p>
  }
  // Each level compounds from the Run's first published bar, so a validation-only slice would still carry the train
  // split. The whole published curve is drawn instead, as on the Run comparison page; test passes the shared gate.
  const series = c.factors.map((f) => f.points.filter((p) => p.split !== 'test' || testVisible(f.protocol, f.summary)))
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
        subtitle={tr('Cumulative high-minus-low growth multiple, compounded from the first published bar across the train and validation splits (test only where Core publishes a visible test audit); as published, not rebased.', '高减低累计增长倍数，自首个发布的 K 线起跨训练集和验证集复利（测试集仅在 Core 发布可见的测试审计时绘制）；按发布值绘制，未重新定基。')}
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
