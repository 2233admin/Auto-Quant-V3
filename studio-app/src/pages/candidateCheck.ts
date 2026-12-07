import { actionCall } from '../actions/client'
import { CHECK_ID, launchPreviewed, previewAction } from '../actions/candidateApi'
import type { ActionsBootstrap, Job } from '../actions/types'
import { isTerminal } from '../actions/types'

/**
 * What one `aq session check` said about the saved candidate. `text` is the line for the status bar; `issue` is the
 * first failing message Core published, or null. `readable` is false when the job ended without a result to read.
 */
export type CheckVerdict = { ok: boolean; text: string; issue: string | null; readable: boolean }

type Message = { message?: unknown; status?: unknown }
type Envelope = { data?: { status?: unknown; summary?: unknown; errors?: Message[]; checks?: Message[] }; error?: { message?: unknown; issues?: Message[] } }

const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const first = (items: Message[] | undefined, keep: (item: Message) => boolean = () => true) => words(items?.find((item) => item && keep(item) && words(item.message))?.message)

/**
 * Read a finished session.check job. Core records a failed preflight as a result and the command still exits 0, so the
 * verdict comes from the result's own status, never from the exit code; a result that cannot be read is not a pass.
 */
export function checkVerdict(job: Pick<Job, 'status' | 'result' | 'stdoutTail' | 'stderrTail'>): CheckVerdict {
  const tail = (job.stderrTail || job.stdoutTail || '').trim().split('\n').slice(-6).join('\n')
  const envelope = job.result && typeof job.result === 'object' ? (job.result as Envelope) : null
  const data = envelope?.data
  if (job.status === 'succeeded' && data?.status === 'passed') return { ok: true, text: 'Preflight passed.', issue: null, readable: true }
  if (job.status === 'succeeded' && data?.status === 'failed') {
    const issue = first(data.errors) ?? first(data.checks, (c) => c.status === 'failed') ?? words(data.summary)
    return { ok: false, text: words(data.summary) ?? issue ?? '', issue, readable: true }
  }
  if (job.status === 'succeeded') return { ok: false, text: tail, issue: null, readable: false }
  return { ok: false, text: tail || `Preflight ${job.status}.`, issue: first(envelope?.error?.issues) ?? words(envelope?.error?.message), readable: true }
}

/** session.check is a fixed bounded preflight: no trial, no second confirmation. Runs it and waits for its verdict. */
export async function runCandidateCheck(bootstrap: ActionsBootstrap, project: string, session: string, signal?: AbortSignal): Promise<CheckVerdict> {
  const preview = await previewAction(bootstrap, CHECK_ID, project, { session }, signal)
  const { jobId } = await launchPreviewed(bootstrap, preview, false)
  for (;;) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const job = await actionCall<Job>(bootstrap, 'GET', `/api/v1/jobs/${encodeURIComponent(jobId)}`, undefined, signal)
    if (isTerminal(job.status)) return checkVerdict(job)
    await new Promise((resolve) => window.setTimeout(resolve, 600))
  }
}
