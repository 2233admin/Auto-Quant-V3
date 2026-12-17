import { useCallback, useEffect, useRef, useState } from 'react'
import { getJson } from '../api'
import type { RankSummary, FactorCumulativePoint, FactorCurveKind, FactorPoint, RowDiagnostic, SpreadPartition, ValidationSpread } from '../api'

export type Protocol = Record<string, unknown>
export type HistoryRun = SpreadPartition & {
  id: string; project: { id: string; name: string }; studyId: string; subject: string
  objectKind: string; lane: string; verdict: string; status: string
  primaryMetric: string; primaryValue: number | null; startedAt: string; durationMs: number
  /** The immutable Run's `completedAt`; null when unrecorded, absent from older Cores. */
  endedAt?: string | null
  validationHeadlines?: Partial<Record<'netTotalReturn' | 'netAnnualReturn' | 'maxDrawdown' | 'annualVolatility', number | null>>
  /** A Portfolio Run's validation net Sharpe, published separately from the objective; absent from older Cores. */
  sharpe?: number | null
  /**
   * The Run's own validation annualized one-way turnover (times per year), copied by Core onto Portfolio rows and Factor
   * rows with a frozen bars-per-year; absent without one, and from older Cores.
   */
  annualizedOneWayTurnover?: number | null
  sourceHash: string; datasetId: string; costModelId: string | null
  /** From the Run's own result dataset block (`asset_class`, `intervalSurface.baseInterval`); null when it records none. */
  assetClass: string | null; baseInterval: string | null
  /** Absent on a row whose Run evidence could not be read. */
  testAuditVisible: boolean; protocol?: Protocol
  /** The Run's split windows as its protocol records them; older Cores omit the top-level copy. */
  splitWindows?: Partial<Record<'train' | 'validation' | 'test', { start?: string | null; end?: string | null } | null>> | null
  /** The compact chart (Factor kinds, or Portfolio `portfolio-net-growth`) and Factor validation long-short figures, when published. */
  curveKind?: FactorCurveKind | 'portfolio-net-growth' | null; points?: FactorPoint[]; validationSpread?: ValidationSpread | null
  /** Why the row has no figures, for example `studio.run-evidence-invalid`. */
  diagnostic?: RowDiagnostic | null
  /**
   * Factor rows: `role` is the attempt's role at its Session decision (`roleScope` "attempt"); `currentRole` is the Study's
   * current baseline, leader or latest Run, null for an older attempt. Absent from older Cores.
   */
  role?: string | null; roleScope?: string | null; currentRole?: string | null
}
export type HistoryPage = { rows: HistoryRun[]; total: number; diagnostics: { message: string }[] }
/** One Run's reason against the reference Run A, exactly as the two-Run check words it. */
export type Difference = { field: string; reason: string; a: unknown; b: unknown }
/** One differing field across the set: every Run's value and the Runs that lack or differ from the reference. */
export type FieldDifference = { field: string; reason: string; values: unknown[]; runs: number[] }
export type FactorComparison = SpreadPartition & {
  protocol: { testRole?: string }; summary: { validation: RankSummary; testAudit?: RankSummary | null }
  points: FactorCumulativePoint[]
}
/** Core metric row; best/worst are display-only marks by the declared direction, never a selection. */
export type SetMetric = {
  metric: string; source: 'objective' | 'validationHeadline' | 'factorSummary'; scope: 'validation' | 'test-audit'
  direction: 'higher' | 'lower' | null; values: (number | null)[]; best: number[]; worst: number[]; focal: boolean
}
export type TrialFamily = { id: string; deskTrialCount: number; memberProjects: string[]; countAssumption: string; runs: number[] }
/** `autoquant-run-set-comparison`: two to four Runs, the first is the reference; Core decides, Studio renders. */
export type Comparison = {
  kind?: string; status: 'comparable' | 'not-comparable'; reference?: number
  runs: HistoryRun[]; differences: FieldDifference[]; runDifferences: { run: number; differences: Difference[] }[]
  metrics: SetMetric[]; factors?: FactorComparison[]; markAuthority?: string
  trialFamilies: { families: TrialFamily[]; unresolvedRuns: number[] } | null
}
export const MIN_COMPARE = 2
export const MAX_COMPARE = 4
export const RUN_LETTERS = ['A', 'B', 'C', 'D'] as const
export const runKey = (r: HistoryRun) => `${r.project.id}/${r.id}`
/** Same Core endpoint for two to four Runs: one `project` per `run`, in order. */
export function compareUrl(runs: { project: string; run: string }[]) {
  const params = new URLSearchParams()
  for (const r of runs) { params.append('project', r.project); params.append('run', r.run) }
  return `/api/v1/run-compare?${params}`
}

/** Hide a previous response immediately when its request identity changes. */
export function useRead<T>(url: string | undefined) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>()
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    getJson<T>(url, controller.signal).then(data => { if (!controller.signal.aborted) setState({ url, data }) }).catch((e: unknown) => {
      if (!controller.signal.aborted) setState({ url, error: String(e) })
    })
    return () => controller.abort()
  }, [url])
  return state?.url === url ? state : undefined
}

/**
 * Each response is capped at 200 rows; load every page, never silently truncate history.
 *
 * The first load starts before the Workspace summary names a revision (''). An in-flight first load is kept when that
 * revision arrives: restarting it aborted the request and began a cold build again. The revision is not dropped: once
 * the first load settles it reloads, since a Run may have finished while that load ran. A later revision change
 * reloads. A failed load stays failed until `retry`.
 */
export function useHistory(revision: string) {
  const [state, setState] = useState<{ rows: HistoryRun[]; error?: string; warnings?: string; loading: boolean }>({ rows: [], loading: true })
  const [key, setKey] = useState(revision)
  const [attempt, setAttempt] = useState(0)
  const inFlight = useRef(false)
  // Bumped when a load settles, so a revision held back during the first load is applied then.
  const [settled, setSettled] = useState(0)
  useEffect(() => {
    if (revision !== key && !(key === '' && inFlight.current)) setKey(revision)
  }, [revision, key, settled])
  useEffect(() => {
    const controller = new AbortController()
    inFlight.current = true
    setState({ rows: [], loading: true })
    void (async () => {
      const rows: HistoryRun[] = []
      const warnings = new Set<string>()
      let total = 1
      while (rows.length < total) {
        const page = await getJson<HistoryPage>(`/api/v1/runs?offset=${rows.length}&limit=200`, controller.signal)
        total = page.total
        rows.push(...page.rows)
        page.diagnostics.forEach(d => warnings.add(d.message))
        if (!page.rows.length) break
      }
      if (!controller.signal.aborted) setState({ rows, loading: false, warnings: [...warnings].join('; ') })
    })().catch((e: unknown) => { if (!controller.signal.aborted) setState({ rows: [], loading: false, error: String(e) }) })
      .finally(() => { if (!controller.signal.aborted) { inFlight.current = false; setSettled(n => n + 1) } })
    return () => controller.abort()
  }, [key, attempt])
  const retry = useCallback(() => setAttempt(n => n + 1), [])
  return { ...state, retry }
}
