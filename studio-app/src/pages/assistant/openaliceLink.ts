import { useRef, useState } from 'react'
import { useHosted } from '../../actions/ActionsContext'
import { uiText } from '../../i18n'
import type { ProjectSnapshot, RunRow, SessionSnapshot } from '../../api'

/**
 * The hand-off into OpenAlice with the identifiers of what the page shows (docs/STUDIO.md, Host deep-link parameters).
 * Studio's read-only route verifies them together and builds the link; only identifiers are sent, never a message, a
 * figure, source or test data. Opening it creates no chat, changes no code and authorizes no trial.
 */
export const OPENALICE_PATH = '/api/v1/openalice'
export const INVALID_CONTEXT = 'openalice.invalid-context'
export type HandoffIntent = 'optimise' | 'fix' | 'build'
export type HandoffContext = { project?: string | null; study?: string | null; run?: string | null; session?: string | null; intent?: HandoffIntent; check?: string | null }
const FIELDS = ['project', 'study', 'run', 'session', 'intent', 'check'] as const

/** The failure codes Core forwards as `check` for a failed Run (the "Either" and "Failed Run only" rows of the docs). */
export const RUN_CHECK_CODES: ReadonlySet<string> = new Set([
  ...['api', 'execution', 'mutation', 'type', 'alignment', 'numeric', 'non-finite', 'empty', 'nondeterministic', 'lookahead', 'components-api', 'components-nondeterministic', 'components-lookahead',
    'temporal-primary-observations', 'temporal-primary-candidate-variation', 'temporal-primary-target-variation'].map(code => `factor.${code}`),
  ...['api', 'encoder', 'features', 'mutation', 'alignment', 'non-finite', 'bounds', 'nondeterministic'].map(code => `policy.${code}`),
  ...['exit', 'timeout', 'spawn', 'output-missing', 'output-type'].map(code => `judge.${code}`),
])

/** The route's query: only supplied identifiers, in the documented order. */
export function handoffQuery(context: HandoffContext): string {
  const query = new URLSearchParams()
  for (const key of FIELDS) {
    const value = context[key]
    if (typeof value === 'string' && value) query.set(key, value)
  }
  return query.toString()
}

/** The first recorded failure code of a failed Run that Core forwards as `check`, else null. */
export function runCheck(run: Partial<Pick<RunRow, 'status' | 'errors'>> | null | undefined): string | null {
  if (run?.status !== 'failed') return null
  for (const error of run.errors ?? []) {
    const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
    if (typeof code === 'string' && RUN_CHECK_CODES.has(code)) return code
  }
  return null
}

/** The Study's active Session, when the Run is its baseline, leader or one of its Experiments (or no Run is named). */
export function runSession(sessions: readonly SessionSnapshot[], study: string | null | undefined, run: string | null | undefined): string | null {
  const active = sessions.find(s => (s.session?.studyId ?? s.studyId) === study && (s.session?.status ?? s.status) === 'active')
  const id = active?.session?.id ?? active?.id ?? null
  if (!id || !run) return id
  const own = [active?.session?.baseline?.runId, active?.session?.leader?.runId, ...(active?.experiments ?? []).map(e => e.runId)]
  return own.includes(run) ? id : null
}

/** What a Factor or Strategy page hands off: its Project, the Study, the selected Run, that Run's active Session and, to fix a failed Run, its check. */
export function pageHandoff(project: Pick<ProjectSnapshot, 'id' | 'sessions'>, study: string | null | undefined, run: Pick<RunRow, 'id'> & Partial<Pick<RunRow, 'status' | 'errors'>> | null | undefined, intent: HandoffIntent): HandoffContext {
  return { project: project.id, study, run: run?.id, session: runSession(project.sessions, study, run?.id), intent, check: intent === 'fix' ? runCheck(run) : null }
}

type LinkAnswer = { url: string } | { invalid: boolean; message: string }

async function readLink(query: string, signal?: AbortSignal): Promise<LinkAnswer> {
  const response = await fetch(query ? `${OPENALICE_PATH}?${query}` : OPENALICE_PATH, { signal, headers: { Accept: 'application/json' }, cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (response.ok && typeof body?.url === 'string') return { url: body.url }
  const issues: { code?: unknown }[] = Array.isArray(body?.error?.issues) ? body.error.issues : []
  return { invalid: response.status === 422 && issues.some(i => i?.code === INVALID_CONTEXT), message: body?.error?.message ?? `${response.status} ${response.statusText}` }
}

/** The hand-off URL for `context`; Core's 422 `openalice.invalid-context` falls back to the plain desk link. */
export async function handoffUrl(context: HandoffContext, signal?: AbortSignal): Promise<string> {
  const query = handoffQuery(context)
  let answer = await readLink(query, signal)
  if (!('url' in answer) && answer.invalid && query) answer = await readLink('', signal)
  if ('url' in answer) return answer.url
  throw new Error(answer.message)
}

type Opener = { open: (url?: string, target?: string, features?: string) => Window | null }

/**
 * Opens the hand-off in a new tab. The tab opens inside the click, where the browser allows it, and goes to OpenAlice
 * once Studio answers; it closes again when Studio cannot answer.
 */
export async function openHandoff(context: HandoffContext, win: Opener = window): Promise<void> {
  const tab = win.open('', '_blank')
  try {
    const url = await handoffUrl(context)
    // A second attempt outside the click is blocked too, and `noopener` hides whether it opened.
    if (!tab) throw new Error(uiText('The browser blocked the new tab. Allow pop-ups for Studio and try again.'))
    tab.opener = null
    tab.location.href = url
  } catch (error) {
    tab?.close()
    throw error
  }
}

/** A page's hand-off buttons: `open` follows `openHandoff`, one at a time; `error` is why the last one could not open; `available` is false inside a host. */
export function useHandoff() {
  const hosted = useHosted()
  const [error, setError] = useState('')
  const busy = useRef(false)
  const open = (context: HandoffContext) => {
    if (busy.current) return
    busy.current = true
    setError('')
    openHandoff(context).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => { busy.current = false })
  }
  return { open, error, available: !hosted }
}
