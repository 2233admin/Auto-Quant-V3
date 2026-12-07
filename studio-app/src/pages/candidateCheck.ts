import { actionCall } from '../actions/client'
import { CHECK_ID, getCandidate, launchPreviewed, previewAction } from '../actions/candidateApi'
import type { ActionsBootstrap, Job, JobStatus } from '../actions/types'
import { isTerminal } from '../actions/types'

/**
 * What one `aq session check` job said about the saved candidate.
 * - `passed` / `failed`: Core's recorded preflight verdict.
 * - `not-run`: the job ended without a verdict (refused by Core before the preflight, timed out, cancelled, or the
 *   command stopped with an error); `issue` then holds Core's reason when it gave one.
 * - `unreadable`: the job finished but its result could not be read.
 * `text` is the line for the status bar; for `failed`, `issue` is the first failing message Core published.
 */
export type CheckVerdict = { kind: 'passed' | 'failed' | 'not-run' | 'unreadable'; job: JobStatus; text: string; issue: string | null }

type Message = { message?: unknown; status?: unknown }
type Envelope = { data?: { status?: unknown; summary?: unknown; errors?: Message[]; checks?: Message[] }; error?: { message?: unknown; issues?: Message[] } }

const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const first = (items: Message[] | undefined, keep: (item: Message) => boolean = () => true) => words(items?.find((item) => item && keep(item) && words(item.message))?.message)

/**
 * Read a finished session.check job. Core records a failed preflight as a result and the command still exits 0, so the
 * verdict comes from the result's own status, never from the exit code. A job that did not succeed produced no verdict
 * at all, and a result that cannot be read is neither a pass nor a fail.
 */
export function checkVerdict(job: Pick<Job, 'status' | 'result' | 'stdoutTail' | 'stderrTail'>): CheckVerdict {
  const tail = (job.stderrTail || job.stdoutTail || '').trim().split('\n').slice(-6).join('\n')
  const envelope = job.result && typeof job.result === 'object' ? (job.result as Envelope) : null
  const data = envelope?.data
  if (job.status !== 'succeeded') return { kind: 'not-run', job: job.status, text: tail, issue: first(envelope?.error?.issues) ?? words(envelope?.error?.message) }
  if (data?.status === 'passed') return { kind: 'passed', job: job.status, text: 'Preflight passed.', issue: null }
  if (data?.status === 'failed') {
    const issue = first(data.errors) ?? first(data.checks, (c) => c.status === 'failed') ?? words(data.summary)
    return { kind: 'failed', job: job.status, text: words(data.summary) ?? issue ?? '', issue }
  }
  return { kind: 'unreadable', job: job.status, text: tail, issue: null }
}

/**
 * A verdict and whether it can be attributed to the bytes the caller expected on disk. `aq session check` takes only the
 * Session id and checks whatever file is there, so after the job the candidate is read again: `sameFile` is true only
 * when its sha256 is still `expectedSha256`. Core's `candidateSourceHash` is a hash over the editable closure's file
 * hashes, not the file's sha256, so it cannot be compared with the editor's document.
 */
export type CheckRun = { verdict: CheckVerdict; sameFile: boolean }

/** session.check is a fixed bounded preflight: no trial, no second confirmation. Runs it and waits for its verdict. */
export async function runCandidateCheck(bootstrap: ActionsBootstrap, project: string, session: string, expectedSha256: string, signal?: AbortSignal): Promise<CheckRun> {
  const preview = await previewAction(bootstrap, CHECK_ID, project, { session }, signal)
  const { jobId } = await launchPreviewed(bootstrap, preview, false)
  for (;;) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const job = await actionCall<Job>(bootstrap, 'GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`, undefined, signal)
    if (isTerminal(job.status)) {
      const verdict = checkVerdict(job)
      const fresh = await getCandidate(project, session, signal)
      return { verdict, sameFile: fresh.sha256 === expectedSha256 }
    }
    await new Promise((resolve) => window.setTimeout(resolve, 600))
  }
}
