import type { ExperimentRow, FactorCumulativePoint, SessionSnapshot, TrialRow } from '../api'
import { testVisible } from '../pages/testGate'
import { MAX_COMPARE } from './runHistoryApi'

/** The Session decision as Core wrote it; anything else stays visible as OTHER rather than being dropped. */
export type Decision = 'BASELINE' | 'KEEP' | 'REVERT' | 'CRASH' | 'OTHER'
export const DECISIONS: readonly Decision[] = ['BASELINE', 'KEEP', 'REVERT', 'CRASH', 'OTHER']

/**
 * One spent attempt of a Session: the fixed baseline or one Experiment. Every number is copied from Core:
 * `value` is the objective value (`primaryValue` / `candidateValue`), `leaderValue` the leader value the attempt
 * was judged against. Nothing is derived here.
 */
export type Attempt = {
  runId: string
  role: 'baseline' | 'candidate'
  sequence: number
  verdict: string
  decision: Decision
  hypothesis: string
  value: number | null
  leaderValue: number | null
  improvement: number | null
  leader: boolean
  /** Run status where the decision matrix carries the row; Experiments alone publish only the verdict. */
  status: string | null
  /** True when the decision matrix (and so the ranked table) lists this attempt. */
  inMatrix: boolean
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function decisionOf(role: string, verdict: string): Decision {
  if (role === 'baseline') return 'BASELINE'
  return verdict === 'KEEP' || verdict === 'REVERT' || verdict === 'CRASH' ? verdict : 'OTHER'
}

/**
 * Every attempt of the Session in sequence order. The Experiment list is the full record; the decision matrix is
 * capped by Core (latest trials plus the leader), so it only adds the baseline row and Run status. Older payloads
 * without Experiments fall back to the matrix rows.
 */
export function attemptsOf(session: SessionSnapshot): Attempt[] {
  const trials: TrialRow[] = session.decisionMatrix?.trials ?? []
  const byRun = new Map(trials.map((t) => [t.runId, t]))
  const leaderRun = session.session?.leader?.runId ?? trials.find((t) => t.isCurrentLeader)?.runId ?? null
  const baseline = trials.find((t) => t.role === 'baseline')
  const head: Attempt[] = baseline
    ? [{ runId: baseline.runId, role: 'baseline', sequence: 0, verdict: baseline.verdict, decision: 'BASELINE', hypothesis: baseline.hypothesis, value: finite(baseline.primaryValue), leaderValue: null, improvement: null, leader: baseline.runId === leaderRun, status: baseline.status, inMatrix: true }]
    : []
  const experiments: ExperimentRow[] = [...(session.experiments ?? [])].sort((a, b) => a.sequence - b.sequence)
  const rest: Attempt[] = experiments.length
    ? experiments.map((e) => {
        const t = byRun.get(e.runId)
        return { runId: e.runId, role: 'candidate', sequence: e.sequence, verdict: e.verdict, decision: decisionOf('candidate', e.verdict), hypothesis: e.hypothesis, value: finite(e.candidateValue), leaderValue: finite(e.leaderValue), improvement: finite(e.improvement), leader: e.runId === leaderRun, status: t?.status ?? null, inMatrix: !!t }
      })
    : trials.filter((t) => t.role !== 'baseline').sort((a, b) => a.sequence - b.sequence).map((t) => ({
        runId: t.runId, role: 'candidate', sequence: t.sequence, verdict: t.verdict, decision: decisionOf('candidate', t.verdict), hypothesis: t.hypothesis, value: finite(t.primaryValue), leaderValue: null, improvement: finite(t.objectiveImprovementVsPriorLeader), leader: t.runId === leaderRun, status: t.status, inMatrix: true,
      }))
  return [...head, ...rest]
}

export function decisionCounts(attempts: Attempt[]): Record<Decision, number> {
  const out: Record<Decision, number> = { BASELINE: 0, KEEP: 0, REVERT: 0, CRASH: 0, OTHER: 0 }
  for (const a of attempts) out[a.decision] += 1
  return out
}

/** A finished attempt with a published objective value: the only kind with a curve to draw. */
export const drawable = (a: Attempt) => a.decision !== 'CRASH' && a.value !== null && (a.status === null || a.status === 'succeeded')

/** The pick limit is the Run comparison limit, so every pick set can be drawn by the same Core endpoint. */
export const MAX_PICKS = MAX_COMPARE

/** Opening picks: the baseline, the current leader and the latest finished attempt, without duplicates. */
export function defaultPicks(attempts: Attempt[]): string[] {
  const ok = attempts.filter(drawable)
  const latest = [...ok].reverse().find((a) => a.role === 'candidate')
  const ids = [ok.find((a) => a.role === 'baseline'), ok.find((a) => a.leader), latest].flatMap((a) => (a ? [a.runId] : []))
  return [...new Set(ids)].slice(0, MAX_PICKS)
}

/** Click on a cell: unpick a picked attempt; otherwise add it, letting the earliest pick go past the limit. */
export function togglePick(picks: string[], runId: string): string[] {
  if (picks.includes(runId)) return picks.filter((id) => id !== runId)
  const next = [...picks, runId]
  return next.length > MAX_PICKS ? next.slice(next.length - MAX_PICKS) : next
}

/** The split selection reads. A test split, or none declared, falls back to validation. */
export function selectionSplitOf(session: SessionSnapshot): string {
  const s = session.selectionIntegrity?.selectionSplit
  return s && s !== 'unspecified' && s !== 'test' ? s : 'validation'
}

/**
 * Published cumulative points of one Run, sliced to one split. The test split additionally needs the shared test
 * gate, so a selection-split slice can never carry an unaudited test value.
 */
export function splitSegment(
  factor: { protocol: { testRole?: string }; summary: { testAudit?: unknown }; points: FactorCumulativePoint[] },
  split: string,
): FactorCumulativePoint[] {
  if (split === 'test' && !testVisible(factor.protocol, factor.summary)) return []
  return factor.points.filter((p) => p.split === split)
}
