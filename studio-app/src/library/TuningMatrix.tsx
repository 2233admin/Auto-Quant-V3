import type { SessionSnapshot } from '../api'
import { Glyph, type GlyphKind } from '../design/icons'
import { num } from '../format'
import { coreWord, translate, uiValue, useLanguage } from '../i18n'
import { decisionCounts, DECISIONS, MAX_PICKS, type Attempt, type Decision } from './tuningAttempts'
import './tuning.css'

/** Shape and word for each decision; the colour in tuning.css only repeats what these already say. */
const MARK: Record<Decision, { glyph: GlyphKind; signal: boolean }> = {
  BASELINE: { glyph: 'selected', signal: false },
  KEEP: { glyph: 'supported', signal: false },
  REVERT: { glyph: 'dropped', signal: false },
  CRASH: { glyph: 'error', signal: true },
  OTHER: { glyph: 'inconclusive', signal: false },
}

type Tr = (en: string, zh: string) => string

export function decisionWord(d: Decision, verdict: string, tr: Tr): string {
  if (d === 'BASELINE') return tr('Baseline', '基线')
  if (d === 'OTHER') return verdict ? uiValue(verdict) : tr('No verdict', '无判决')
  return uiValue(d)
}

export function attemptName(a: Attempt, tr: Tr): string {
  return a.role === 'baseline' ? tr('Baseline', '基线') : tr(`Attempt ${a.sequence}`, `尝试 ${a.sequence}`)
}

/** Name plus decision word; the baseline's name already is its decision. */
export function attemptTitle(a: Attempt, tr: Tr): string {
  return a.decision === 'BASELINE' ? attemptName(a, tr) : `${attemptName(a, tr)}, ${decisionWord(a.decision, a.verdict, tr)}`
}

/** Which split the objective values are measured on: named only when Core declares a selection split, never guessed. */
export function selectionSplitNote(split: string | null, tr: Tr): string {
  return split
    ? tr(`Values are in-sample on the ${split} split, the selection split Core declares for this Study.`, `数值为 Core 为此研究声明的选择数据段（${coreWord(split)}）上的样本内结果。`)
    : tr('Core declares no selection split for this Study.', 'Core 未为此研究声明选择数据段。')
}

/**
 * How many attempts the Session has spent, as Core counts them: `selectionIntegrity.candidateTrials`, then the
 * matrix scope, then the Experiment list. The research family count is quoted beside it when published.
 */
export function TrialSpend({ session, shown }: { session: SessionSnapshot; shown: number }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const si = session.selectionIntegrity
  const spent = si?.candidateTrials ?? session.decisionMatrix?.scope?.totalCandidateTrials ?? session.experiments?.length ?? null
  const family = si?.researchFamily?.totalExecutions
  return (
    <p className="tn-spend" role="note" data-trials={spent ?? undefined}>
      <Glyph kind="inconclusive" />
      <span>
        {spent === null
          ? tr('Core publishes no attempt count for this Session', 'Core 没有发布此会话的尝试次数')
          : tr(`${spent} ${spent === 1 ? 'attempt' : 'attempts'} spent in this Session`, `此会话已花费 ${spent} 次尝试`)}
        {typeof family === 'number' && tr(`; ${family} executions counted in its research family`, `；所属研究族共计 ${family} 次执行`)}
        {tr('. The more attempts, the weaker the best of them is as evidence.', '。尝试越多，其中最好的结果作为证据就越弱。')}
      </span>
      {spent !== null && shown < spent + 1 && <span className="faint small">{tr(`${shown} cells shown.`, `显示 ${shown} 格。`)}</span>}
    </p>
  )
}

export function MatrixLegend({ attempts, picks }: { attempts: Attempt[]; picks: string[] }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const counts = decisionCounts(attempts)
  const unlisted = attempts.filter((a) => !a.inMatrix && picks.includes(a.runId)).length
  return (
    <ul className="tn-legend" aria-label={tr('Matrix legend with counts', '矩阵图例与计数')}>
      {DECISIONS.filter((d) => d !== 'OTHER' || counts.OTHER > 0).map((d) => (
        <li key={d} className={`tn-key is-${d.toLowerCase()}`} data-decision={d}>
          <Glyph kind={MARK[d].glyph} signal={MARK[d].signal} />
          <span>{d === 'OTHER' ? tr('Other verdict', '其他判决') : decisionWord(d, '', tr)}</span>
          <span className="mono" data-count={counts[d]}>{counts[d]}</span>
        </li>
      ))}
      <li className="tn-key is-leader-key"><span className="tn-ring" aria-hidden="true" /><span>{tr('Current leader (ringed, marked “leader”)', '当前最佳（带圆环并标注“最佳”）')}</span></li>
      <li className="tn-key is-picked-key"><span className="tn-tick" aria-hidden="true" /><span>{tr(`Picked for the curves and table: ${picks.length} of at most ${MAX_PICKS}`, `已选入曲线和表格：${picks.length} 个，最多 ${MAX_PICKS} 个`)}{unlisted > 0 && tr(`; ${unlisted} not listed in the ranked table`, `；${unlisted} 个不在排名表中`)}</span></li>
    </ul>
  )
}

/**
 * One cell per spent attempt, in sequence order. A cell carries a glyph and word for the decision and Core's
 * objective value; clicking picks or unpicks the attempt for the overlaid curves and the ranked table. `released` is
 * the attempt a pick past the limit let go; the live region under the cells reads it out.
 */
export function AttemptMatrix({ attempts, picks, onToggle, metric, released }: { attempts: Attempt[]; picks: string[]; onToggle: (runId: string) => void; metric: string | null; released: string | null }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const gone = released === null ? undefined : attempts.find((a) => a.runId === released)
  return (
    <>
      <ul className="tn-matrix" aria-label={tr('Status of each attempt, in sequence order', '每次尝试的状态，按顺序排列')}>
        {attempts.map((a) => {
          const picked = picks.includes(a.runId)
          const word = decisionWord(a.decision, a.verdict, tr)
          const value = num(a.value, 4)
          const label = [
            attemptTitle(a, tr),
            a.status ? tr(`Run ${a.status}`, `运行 ${uiValue(a.status)}`) : null,
            `${metric ?? tr('objective', '目标')} ${value}`,
            a.leader ? tr('current leader', '当前最佳') : null,
            a.inMatrix ? null : tr('not listed in the ranked table', '未列入排名表'),
          ].filter(Boolean).join(', ')
          return (
            <li key={a.runId}>
              <button
                type="button"
                className={`tn-cell is-${a.decision.toLowerCase()}${a.leader ? ' is-leader' : ''}${picked ? ' is-picked' : ''}`}
                data-run={a.runId}
                data-decision={a.decision}
                aria-pressed={picked}
                aria-label={label}
                title={a.hypothesis ? `${label}. ${a.hypothesis}` : label}
                onClick={() => onToggle(a.runId)}
              >
                <span className="tn-cell-id mono" translate="no">{a.role === 'baseline' ? 'B' : `#${a.sequence}`}</span>
                <span className="tn-cell-word"><Glyph kind={MARK[a.decision].glyph} signal={MARK[a.decision].signal} />{word}</span>
                <span className="tn-cell-value mono">{value}</span>
                {a.leader && <span className="tn-cell-lead">{tr('leader', '最佳')}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="sr-only" role="status" aria-live="polite">{gone ? tr(`${attemptName(gone, tr)} unpicked: at most ${MAX_PICKS} attempts can be picked.`, `已取消选择${attemptName(gone, tr)}：最多可选 ${MAX_PICKS} 次尝试。`) : ''}</p>
    </>
  )
}
