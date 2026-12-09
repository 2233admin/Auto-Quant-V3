import type { ParentDesk, StrategyMandate } from '../api'
import { launchPreviewed, previewAction } from './candidateApi'
import { actionCall, ActionHttpError, type Issue } from './client'
import type { ActionsBootstrap, CatalogSession, Job, Preview } from './types'
import { isTerminal } from './types'

/** docs/STUDIO.md "Strategy mandate and desk-leader fork boundary": a new desk seeded by this desk's Portfolio Session leader. */
export const FORK_ID = 'strategy.fork'
export const FORK_STALE = 'fork.stale-preview'

/** The catalog's per-desk `strategy.fork` target: each Portfolio Session with its own availability, and the desk's overall verdict. */
export type ForkTarget = { project: string; activeJob: string | null; sessions: CatalogSession[]; available: boolean; blockedBy: string | null }

export type ForkPreview = Omit<Preview, 'params' | 'trial'> & {
  params: { session: string; newProject: string; mandate: StrategyMandate }
  trial: { inheritedSourceTrials: number; notice?: string }
  mandate: StrategyMandate
  mandateSha256: string
  parentDesk: ParentDesk
  fork: { newProject: string; sourceProjectId: string; sourceRunId: string; fingerprint: string }
}

export const isForkPreview = (preview: { actionId: string }): preview is ForkPreview => preview.actionId === FORK_ID

/** This desk's fork target, or null when the catalog does not list `strategy.fork` for it. */
export function forkTarget(catalog: { actions?: { id: string; targets?: unknown[] }[] } | null | undefined, project: string): ForkTarget | null {
  const targets = catalog?.actions?.find(a => a.id === FORK_ID)?.targets ?? []
  const target = (targets as Partial<ForkTarget>[]).find(t => t?.project === project)
  if (!target) return null
  return {
    project, activeJob: target.activeJob ?? null, available: target.available === true, blockedBy: target.blockedBy ?? null,
    sessions: (target.sessions ?? []).filter(s => typeof s?.session === 'string').map(s => ({ session: s.session, available: s.available === true, blockedBy: s.blockedBy ?? null })),
  }
}

/** GET /api/v1/actions?project=<id>. A catalog that cannot be read lists no fork, so the page offers what it offered before. */
export async function loadForkTarget(bootstrap: ActionsBootstrap, project: string, signal?: AbortSignal): Promise<ForkTarget | null> {
  try { return forkTarget(await actionCall<{ actions: { id: string; targets: unknown[] }[] }>(bootstrap, 'GET', `/api/v1/actions?project=${encodeURIComponent(project)}`, undefined, signal), project) }
  catch { return null }
}

export function previewFork(bootstrap: ActionsBootstrap, project: string, params: ForkPreview['params']) {
  return previewAction<ForkPreview>(bootstrap, FORK_ID, project, params)
}

const staleIssue = (issues: Issue[] | undefined) => Array.isArray(issues) && issues.some(i => i?.code === FORK_STALE)

/** The launch refused a changed command hash (409 studio.stale-preview) or the fork plan changed under it. */
export const forkLaunchStale = (error: unknown) => error instanceof ActionHttpError && (error.kind === 'stale' || error.code === FORK_STALE || staleIssue(error.issues))

/** The confirmed worker found a different fingerprint than the preview and refused. */
export function forkJobStale(job: Pick<Job, 'result'>): boolean {
  const error = (job.result as { error?: { code?: unknown; issues?: Issue[] } } | null | undefined)?.error
  return error?.code === FORK_STALE || staleIssue(error?.issues)
}

export type ForkOutcome = { state: 'done'; jobId: string; project: string } | { state: 'stale'; preview: ForkPreview }

const jobFailure = (job: Job) => (job.stderrTail || job.stdoutTail || job.status).trim().split('\n').slice(-6).join('\n')
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 700))

/**
 * Launches the previewed fork with both confirmations, hands the job to `onLaunched`, then waits for its terminal result:
 * the new desk exists only once the job succeeded. A stale preview at launch or in the worker is previewed again with the
 * same params and returned for a fresh confirmation; any other refusal or failure throws.
 */
export async function launchFork(bootstrap: ActionsBootstrap, preview: ForkPreview, onLaunched?: (jobId: string) => void, wait: () => Promise<void> = pause): Promise<ForkOutcome> {
  const again = async (): Promise<ForkOutcome> => ({ state: 'stale', preview: await previewFork(bootstrap, preview.project, preview.params) })
  let launched: { jobId: string; project?: string }
  try { launched = await launchPreviewed(bootstrap, preview, true) }
  catch (e) { if (forkLaunchStale(e)) return again(); throw e }
  onLaunched?.(launched.jobId)
  for (;;) {
    const job = await actionCall<Job>(bootstrap, 'GET', `/api/v1/jobs/${encodeURIComponent(launched.jobId)}`)
    if (isTerminal(job.status)) {
      if (job.status === 'succeeded') return { state: 'done', jobId: launched.jobId, project: typeof launched.project === 'string' ? launched.project : preview.fork.newProject }
      if (forkJobStale(job)) return again()
      throw new Error(jobFailure(job))
    }
    await wait()
  }
}
