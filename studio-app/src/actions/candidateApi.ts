import { actionCall, ActionHttpError, classify } from './client'
import type { ActionsBootstrap, Preview } from './types'

/**
 * Typed client for the candidate editor routes (docs/design/studio-local-actions.md, "Candidate editor and session actions").
 *   GET  /api/v1/candidate?project=<id>&session=<sid>      read the Session candidate source
 *   POST /api/v1/actions  candidate.save                   synchronous write, refuses a stale baseSha256
 *   POST /api/v1/actions  session.check | session.start   preview, then a confirmed job
 */

/** autoquant/studio_actions.py CANDIDATE_RELATIVE: the one file the editor reads and saves. */
export const CANDIDATE_PATH = 'factors/candidate.py'

export const SAVE_ID = 'candidate.save'
export const CHECK_ID = 'session.check'
export const START_ID = 'session.start'

export type CandidateDoc = {
  path: string
  source: string
  sha256: string
  bytes: number
  editable: boolean
  blockedReason?: string
}

export type SaveResult = { sha256: string; bytes: number }

/**
 * Reads need no token and work with actions off: the editor then renders the same source read-only. A refusal keeps
 * Core's code (for example `studio.blocked` for an initial candidate that may not be repaired).
 */
export async function getCandidate(project: string, session: string, signal?: AbortSignal): Promise<CandidateDoc> {
  const query = new URLSearchParams({ project, session })
  const response = await fetch(`/api/v1/candidate?${query}`, { signal, headers: { Accept: 'application/json' }, cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.ok === false) {
    const code: string = body?.error?.code ?? `http.${response.status}`
    throw new ActionHttpError(classify(response.status, code), response.status, code, body?.error?.message ?? `${response.status} ${response.statusText}`, body?.error?.issues ?? [])
  }
  const data = body?.data as CandidateDoc
  return { ...data, blockedReason: data.blockedReason ?? undefined }
}

/** True only for the stale-baseSha256 refusal (409 studio.conflict); other 409s are blocked or busy and keep their own text. */
export function isConflict(error: unknown): boolean {
  return error instanceof ActionHttpError && (error.code === 'studio.conflict' || error.issues.some((i) => i.code === 'candidate.conflict'))
}

export async function saveCandidate(
  bootstrap: ActionsBootstrap,
  project: string,
  params: { session: string; source: string; baseSha256: string },
): Promise<SaveResult> {
  return actionCall<SaveResult>(bootstrap, 'POST', '/api/v1/actions', { actionId: SAVE_ID, project, params, confirm: true })
}

/** Preview an action; the preview carries the exact command, its hash and, where it applies, the trial number. An action with its own preview shape names it as T. */
export function previewAction<T = Preview>(bootstrap: ActionsBootstrap, actionId: string, project: string, params: Record<string, unknown>, signal?: AbortSignal) {
  return actionCall<T>(bootstrap, 'POST', '/api/v1/actions/preview', { actionId, project, params }, signal)
}

/** Launch sends back exactly the params Core echoed in the preview, whatever their shape. */
export function launchPreviewed(bootstrap: ActionsBootstrap, preview: Pick<Preview, 'actionId' | 'project' | 'commandHash'> & { params: Record<string, unknown> }, second: boolean) {
  return actionCall<{ jobId: string }>(bootstrap, 'POST', '/api/v1/actions', {
    actionId: preview.actionId,
    project: preview.project,
    params: preview.params,
    confirm: true,
    commandHash: preview.commandHash,
    secondConfirm: second,
  })
}
