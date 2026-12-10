import type { ExperimentRow, SessionSnapshot, SessionTrialRow, TrialRow } from '../api'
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
    ? [{ runId: baseline.runId, role: 'baseline', sequence: 0, verdict: baseline.verdict, decision: 'BASELINE', hypothesis: baseline.hypothesis, value: finite(baseline.primaryValue), leaderValue: null, leader: baseline.runId === leaderRun, status: baseline.status, inMatrix: true }]
    : []
  const experiments: ExperimentRow[] = [...(session.experiments ?? [])].sort((a, b) => a.sequence - b.sequence)
  const rest: Attempt[] = experiments.length
    ? experiments.map((e) => {
        const t = byRun.get(e.runId)
        return { runId: e.runId, role: 'candidate', sequence: e.sequence, verdict: e.verdict, decision: decisionOf('candidate', e.verdict), hypothesis: e.hypothesis, value: finite(e.candidateValue), leaderValue: finite(e.leaderValue), leader: e.runId === leaderRun, status: t?.status ?? null, inMatrix: !!t }
      })
    : trials.filter((t) => t.role !== 'baseline').sort((a, b) => a.sequence - b.sequence).map((t) => ({
        runId: t.runId, role: 'candidate', sequence: t.sequence, verdict: t.verdict, decision: decisionOf('candidate', t.verdict), hypothesis: t.hypothesis, value: finite(t.primaryValue), leaderValue: null, leader: t.runId === leaderRun, status: t.status, inMatrix: true,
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

/**
 * Click on a cell: unpick a picked attempt; otherwise add it. Past the limit the earliest pick is let go and named in
 * `released`, so the page can announce a change the user did not make directly.
 */
export function togglePick(picks: string[], runId: string): { picks: string[]; released: string | null } {
  if (picks.includes(runId)) return { picks: picks.filter((id) => id !== runId), released: null }
  const next = [...picks, runId]
  return next.length > MAX_PICKS ? { picks: next.slice(next.length - MAX_PICKS), released: next[0] } : { picks: next, released: null }
}

/**
 * The picks shown: the opening picks until the user picks anything, then the user's own picks (an empty set included),
 * kept to attempts the Session still lists.
 */
export function currentPicks(stored: string[] | undefined, attempts: Attempt[]): string[] {
  if (!stored) return defaultPicks(attempts)
  const listed = new Set(attempts.map((a) => a.runId))
  return stored.filter((id) => listed.has(id))
}

/** The selection split exactly as Core declares it. `unspecified` or no value is no declaration and is never filled in. */
export function declaredSelectionSplit(session: SessionSnapshot): string | null {
  const s = session.selectionIntegrity?.selectionSplit
  return s && s !== 'unspecified' ? s : null
}

// ------------------------------------------------------------------------------------------ status card

type Phase = 'queued' | 'running' | 'done' | 'failed'

/** Maps the server's trial status string to a counter. Unknown words count as failed so nothing is silently dropped. */
export function phaseOf(t: Pick<TrialRow, 'status' | 'verdict'>): Phase {
  const s = t.status.toLowerCase()
  if (s === 'succeeded' && t.verdict !== 'CRASH') return 'done'
  if (s === 'queued' || s === 'pending' || s === 'proposed') return 'queued'
  if (s === 'running' || s === 'started' || s === 'in-progress') return 'running'
  return 'failed'
}

export type TuningState = 'finished' | 'running' | 'stale' | 'stopped' | 'open'
/** `percent` is finished over total attempts, null without attempts; `reason` is Core's stale or authority issue text. */
export type SessionProgress = { state: TuningState; total: number; finished: number; failed: number; percent: number | null; reason: string | null }

/**
 * Counts for the status card, from the Project snapshot's attempts. An attempt is finished unless its Run status is still
 * queued or running (an Experiment without a matrix row was recorded with its verdict, so it is finished); it failed on a
 * CRASH or a Run status other than succeeded. A completed or promoted Session is finished; an active one is running while
 * an attempt is live, stale when Core marks it stale and nothing else is wrong (it needs a new Session), stopped when
 * Core marks its authority invalid for any other reason, and otherwise open.
 */
export function sessionProgress(session: SessionSnapshot, attempts: Attempt[]): SessionProgress {
  const phase = (a: Attempt) => (a.status === null ? (a.decision === 'CRASH' ? 'failed' : 'done') : phaseOf({ status: a.status, verdict: a.verdict }))
  const live = attempts.filter((a) => phase(a) === 'queued' || phase(a) === 'running').length
  const failed = attempts.filter((a) => phase(a) === 'failed').length
  const finished = attempts.filter((a) => phase(a) === 'done' || phase(a) === 'failed').length
  const status = session.session?.status ?? session.status ?? ''
  const stale = session.stale ?? null
  const damaged = (session.authority?.issues ?? []).some((i) => i.code !== stale?.code)
  const state: TuningState = status === 'completed' || status === 'promoted' ? 'finished' : live > 0 ? 'running' : stale && !damaged ? 'stale' : session.authority?.valid === false ? 'stopped' : 'open'
  const reason = state === 'stale' ? stale?.reason ?? null : state === 'stopped' ? session.authority?.issues?.map((i) => i.message).join('; ') || null : null
  return { state, total: attempts.length, finished, failed, percent: attempts.length ? (finished / attempts.length) * 100 : null, reason }
}

// -------------------------------------------------------------------------------- session trial rows

const isBaselineRow = (r: SessionTrialRow) => r.sequence === 0 || r.role === 'baseline'
export const trialDecision = (r: SessionTrialRow): Decision => decisionOf(isBaselineRow(r) ? 'baseline' : 'candidate', r.verdict ?? '')

/** A Portfolio trial: Core's Portfolio objective or its published net figures. Its row is not a Factor variant input. */
export const isPortfolioTrial = (r: SessionTrialRow) => r.curveKind === 'portfolio-net-growth' || r.validationNet != null || r.objective?.metric === 'validation_net_sharpe'

/** A Factor trial, the only kind `factor.variant` takes: the Factor objective, curve or spread figures, or a Factor Session. */
export const isFactorTrial = (r: SessionTrialRow, family: string | null) =>
  !isPortfolioTrial(r) && (family === 'factor' || r.objective?.metric === 'validation_mean_ic' || r.curveKind === 'long-short-growth' || r.curveKind === 'rank-ic-by-horizon' || r.validationSpread != null)

export type TrialFigures = { totalReturn: number | null; sharpe: number | null; maxDrawdown: number | null; sortino: number | null }

/** The figures a row publishes: Portfolio `validationNet`, else the Factor `validationSpread` (annualised Sharpe). Absent is null. */
export function trialFigures(r: SessionTrialRow): TrialFigures {
  if (isPortfolioTrial(r)) {
    const n = r.validationNet
    return { totalReturn: finite(n?.totalReturn), sharpe: finite(n?.sharpe), maxDrawdown: finite(n?.maximumDrawdown), sortino: finite(n?.sortino) }
  }
  const s = r.validationSpread
  return { totalReturn: finite(s?.totalReturn), sharpe: finite(s?.annualizedSharpe), maxDrawdown: finite(s?.maximumDrawdown), sortino: null }
}

/** Parameters shown when no key differs from the baseline: window, primary horizon and group count, as published. */
export const DEFAULT_PARAMETER_KEYS = ['window', 'primaryForwardBars', 'quantiles'] as const
const PARAMETER_NAME: Record<string, string> = { primaryForwardBars: 'horizon' }
export const parameterName = (key: string) => PARAMETER_NAME[key] ?? key

const day = (v: unknown) => (typeof v === 'string' ? v.slice(0, 10) : '…')
/** One published parameter value as text: a window as `start–end`, a list joined by commas, an object as JSON. */
export function parameterText(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return value.map(parameterText).join(',')
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>
    return 'start' in o || 'end' in o ? `${day(o.start)}–${day(o.end)}` : JSON.stringify(value)
  }
  return String(value)
}

/**
 * The parameter pairs of a row: the keys whose published value differs from the baseline row's; when there is no
 * baseline, or nothing differs (`same`), the window, primary horizon and group count.
 */
export function parameterPairs(row: SessionTrialRow, baseline: SessionTrialRow | undefined): { pairs: [string, string][]; same: boolean } {
  const p = row.parameters ?? {}
  const b = baseline && baseline !== row ? baseline.parameters ?? {} : null
  const differing = b ? [...new Set([...Object.keys(p), ...Object.keys(b)])].filter((k) => JSON.stringify(p[k]) !== JSON.stringify(b[k])) : []
  const keys = differing.length ? differing : DEFAULT_PARAMETER_KEYS.filter((k) => k in p)
  return { pairs: keys.map((k) => [parameterName(k), parameterText(p[k])]), same: !!b && differing.length === 0 }
}
