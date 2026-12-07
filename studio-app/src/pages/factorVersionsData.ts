import type { ExperimentRow, ProjectSnapshot, RunRow, SessionSnapshot } from '../api'
import { otherLaneOf } from './run/runTypes'

/** The Session manifest fields this page reads; Core publishes the whole manifest under `session`. */
type Pointer = { runId?: string; sourceHash?: string; metric?: string; value?: number | null }
type Manifest = { id?: string; studyId?: string; status?: string; createdAt?: string; baseline?: Pointer; leader?: Pointer }

/** One evaluated candidate of the factor. `label` (V1, V2, ...) is a display name from evaluation order; Core stores no version name. */
export type FactorVersion = {
  key: string
  label: string
  sessionId: string
  experiment: ExperimentRow
  /** The Session objective metric the Experiment value is measured in. */
  metric: string | null
  /** This Experiment's Run is its Session's current leader. */
  isLeader: boolean
}
/** The Run a Session started from: what its first Experiment was judged against. */
export type VersionBase = { sessionId: string; runId: string; value: number | null; metric: string | null; createdAt: string | null; isLeader: boolean }
export type FactorVersionSet = { versions: FactorVersion[]; bases: VersionBase[]; sessions: number }

/** The Session objective is shown only when it is declared on the validation split, as Core's Run history does. */
export const validationValue = (metric: string | null | undefined, value: number | null | undefined): number | null =>
  typeof metric === 'string' && metric.startsWith('validation_') && typeof value === 'number' && Number.isFinite(value) ? value : null

const manifestOf = (s: SessionSnapshot): Manifest => ({ id: s.id, studyId: s.studyId, status: s.status, ...(s.session as Manifest | undefined) })

/** The Sessions of one factor Study. Versions are numbered within a Study, never across the Project's Studies. */
function factorSessions(project: ProjectSnapshot, studyId: string): SessionSnapshot[] {
  if (!project.studies.some((s) => s.id === studyId && s.subjectKind === 'factor')) return []
  return project.sessions.filter((s) => manifestOf(s).studyId === studyId)
}

/** Every Experiment of one factor Study's Sessions in evaluation order, numbered from V1, and each Session's starting Run. */
export function factorVersions(project: ProjectSnapshot, studyId: string): FactorVersionSet {
  const sessions = factorSessions(project, studyId)
  const rows = sessions.flatMap((s) => {
    const m = manifestOf(s)
    return (s.experiments ?? []).map((experiment) => ({ experiment, m }))
  })
  rows.sort((x, y) => x.experiment.completedAt.localeCompare(y.experiment.completedAt) || (x.m.id ?? '').localeCompare(y.m.id ?? '') || x.experiment.sequence - y.experiment.sequence)
  const versions = rows.map(({ experiment, m }, index) => ({
    key: `${m.id ?? ''}/${experiment.id}`,
    label: `V${index + 1}`,
    sessionId: m.id ?? '',
    experiment,
    metric: m.leader?.metric ?? m.baseline?.metric ?? null,
    isLeader: !!m.leader?.runId && m.leader.runId === experiment.runId,
  }))
  const bases = sessions.flatMap((s) => {
    const m = manifestOf(s)
    const runId = m.baseline?.runId
    if (!runId) return []
    return [{ sessionId: m.id ?? '', runId, value: m.baseline?.value ?? null, metric: m.baseline?.metric ?? null, createdAt: m.createdAt ?? null, isLeader: m.leader?.runId === runId }]
  })
  return { versions, bases, sessions: sessions.length }
}

/** `V3` for an Experiment Run, `Baseline` for a Session's starting Run, null for any other Run. */
export function versionOfRun(set: FactorVersionSet, runId: string): { kind: 'version'; version: FactorVersion } | { kind: 'baseline'; base: VersionBase } | null {
  const version = set.versions.find((v) => v.experiment.runId === runId)
  if (version) return { kind: 'version', version }
  const base = set.bases.find((b) => b.runId === runId)
  return base ? { kind: 'baseline', base } : null
}

/** The factor's Runs as the Run selector lists them: Factor subject, not another lane's evidence, newest first. */
export function factorRuns(project: ProjectSnapshot): RunRow[] {
  return project.runs.filter((r) => r.subject.kind === 'factor' && !otherLaneOf(project, r.id)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/** The Project's other factor Studies, each with its newest Factor Run (null when it has none), to switch to through the factor route. */
export function otherFactorStudies(project: ProjectSnapshot, studyId: string): { id: string; run: RunRow | null }[] {
  const runs = factorRuns(project)
  return project.studies
    .filter((s) => s.subjectKind === 'factor' && s.id !== studyId)
    .map((s) => ({ id: s.id, run: runs.find((r) => r.studyId === s.id) ?? null }))
}

/**
 * A value column is headed by one metric only when every row is measured in it: the Study's declared objective, or
 * else the one metric all rows share. Otherwise the head stays generic and each row names its own metric.
 */
export function valueColumn(declared: string | null | undefined, rows: (string | null)[]): { metric: string | null; perRow: boolean } {
  const metric = declared || (new Set(rows).size === 1 ? rows[0] : null)
  const perRow = metric === null ? rows.length > 0 : rows.some((m) => m !== metric)
  return perRow ? { metric: null, perRow: true } : { metric, perRow: false }
}

/** Core's own Run-history projection of the headline value (validation only); older servers omit it, so the same rule applies here. */
export function runHeadline(run: RunRow): { metric: string; value: number | null } {
  const history = (run as RunRow & { history?: { primaryMetric?: string; primaryValue?: number | null } }).history
  if (history && typeof history.primaryMetric === 'string') return { metric: history.primaryMetric, value: validationValue(history.primaryMetric, history.primaryValue) }
  return { metric: run.primaryMetric, value: validationValue(run.primaryMetric, run.primaryValue) }
}

/** What the Experiment's code is compared with: Core's own leader pointer, named by the version list. */
export function comparedWith(set: FactorVersionSet, sources: ExperimentSources): { kind: 'baseline' } | { kind: 'version'; label: string } | { kind: 'run'; runId: string } {
  const origin = versionOfRun(set, sources.base.runId)
  if (sources.base.role === 'baseline' || origin?.kind === 'baseline') return { kind: 'baseline' }
  return origin?.kind === 'version' ? { kind: 'version', label: origin.version.label } : { kind: 'run', runId: sources.base.runId }
}

export const experimentSourcesUrl =(projectId: string, version: FactorVersion) =>
  `/api/v1/experiment-sources?${new URLSearchParams({ project: projectId, session: version.sessionId, experiment: version.experiment.id })}`

/** `autoquant-experiment-sources` (autoquant/studio_versions.py): the texts the leader Run and the candidate Run froze. */
export type ExperimentSourceFile = {
  path: string
  kind: 'modified' | 'added' | 'deleted'
  before: string | null
  after: string | null
  beforeBytes: number
  afterBytes: number
  withheld: null | 'too-large' | 'over-budget' | 'not-utf8'
}
export type ExperimentSources = {
  kind: 'autoquant-experiment-sources'
  projectId: string
  sessionId: string
  experimentId: string
  sequence: number
  verdict: string
  base: { runId: string; sourceHash: string; role: 'baseline' | 'kept' }
  candidate: { runId: string; sourceHash: string }
  files: ExperimentSourceFile[]
  limits: { sideBytes: number; totalBytes: number }
}
