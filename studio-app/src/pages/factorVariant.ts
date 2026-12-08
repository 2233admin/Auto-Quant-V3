import { getJson, type FactorDiagnostics, type ProjectResponse, type TrialRef } from '../api'
import { actionCall, ActionHttpError } from '../actions/client'
import { launchPreviewed, previewAction, START_ID } from '../actions/candidateApi'
import { relatedFamilies, type RelatedFamily } from '../actions/FamilyDeclaration'
import { jobError, waitJob } from '../actions/ideaApi'
import { isTerminal, type ActionsBootstrap, type Job, type Preview } from '../actions/types'
import { uiText } from '../i18n'
import { routeHref } from '../route'
import { analysisError } from './AnalysisParameters'
import { QUANTILE_CHOICES, type AnalysisWindow, type CreationProtocol } from './ideaEditor'

/**
 * The factor page's write paths to Core (docs/STUDIO.md): `factor.variant` (a new Project and Study from edited
 * analysis parameters), `session.start` with an editor draft, and `project.describe`. The browser builds requests and
 * formats answers; it computes no statistic.
 */
export const VARIANT_ID = 'factor.variant'
export const DESCRIBE_ID = 'project.describe'
/** Core's reference horizon set (autoquant/horizons.py DEFAULT_HORIZON_POLICY.diagnosticForwardBars). */
export const REFERENCE_HORIZONS = [1, 5, 10] as const
/** Further primary horizons offered for a variant; Core accepts any whole 1–60 bars (autoquant/studio_variant.py). */
export const VARIANT_HORIZONS = [3, 20, 30] as const
/** autoquant/workspace.py PROJECT_ID. */
const PROJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** Core's UTC close bound (autoquant/intake_windows.py UTC_CLOSE). */
export const UTC_CLOSE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/

/**
 * The five primary parameters of the compact grid, as the editor holds them. The window bounds are dates, or UTC closes
 * on a timestamped package with bars shorter than a day (`utcWindow`).
 */
export type ParamValues = { start: string; end: string; horizon: number | null; quantiles: number | null; assets: string[] }
/** `factor.variant` `changes`: only fields that differ from the frozen Study. */
export type VariantChanges = { window?: { start?: string; end?: string }; horizon?: number; quantiles?: number; predictionAssets?: string[] }
/** The target family's gate facts as `factor.variant` previews them (autoquant/studio_variant.py); any may be absent. */
export type VariantTrial = {
  familyId?: string | null; otherProjects?: string[]; otherProjectTrials?: number; nextTrial?: number; notice?: string; confirmTrial?: boolean
}
export type VariantPreview = Omit<Preview, 'params' | 'trial'> & CreationProtocol & {
  newProject: string; params: Record<string, unknown>; trial?: VariantTrial
}
export type VariantLaunch = { project: string; jobId: string; status?: string; commandHash?: string }

type ParamSource = Pick<FactorDiagnostics, 'dataset' | 'protocol' | 'predictionUniverse'> & Partial<Pick<FactorDiagnostics, 'tearSheet'>>

/**
 * Whether the window takes UTC closes rather than dates: a timestamped package freezes its span as UTC closes
 * (docs/STUDIO.md, Timestamp window example), and with bars shorter than a day a date would hide the close. A daily
 * package keeps the date picker; on a timestamped one Studio's server expands a date to the whole UTC day.
 */
export function utcWindow(dataset: Pick<ParamSource['dataset'], 'timeRange' | 'baseInterval'>): boolean {
  const range = dataset.timeRange
  return UTC_CLOSE.test(range?.start ?? '') && UTC_CLOSE.test(range?.end ?? '') && dataset.baseInterval !== '1d'
}

/** A UTC close as the `datetime-local` control shows it, to the minute. */
export const closeInput = (value: string) => value.slice(0, 16)
/** The control's value back as a UTC close Core accepts: seconds and `Z` added. */
export const inputClose = (value: string) => (value ? `${value.length === 16 ? `${value}:00` : value.slice(0, 19)}Z` : '')

/** The frozen values of the shown Run, exactly as published. */
export function frozenParams(study: ParamSource): ParamValues {
  const bound = (value: string | undefined) => (utcWindow(study.dataset) ? value : value?.slice(0, 10)) ?? ''
  return {
    start: bound(study.dataset.timeRange?.start),
    end: bound(study.dataset.timeRange?.end),
    horizon: study.protocol.primaryHorizon ?? null,
    quantiles: study.tearSheet?.quantiles ?? null,
    assets: [...(study.predictionUniverse.predictionAssets ?? [])],
  }
}

/** The Study's declared horizons plus Core's reference set and the variant horizons, within the variant's 1–60 bars. */
export function horizonChoices(study: Pick<FactorDiagnostics, 'protocol'>): number[] {
  return [...new Set([...study.protocol.horizons, study.protocol.primaryHorizon, ...REFERENCE_HORIZONS, ...VARIANT_HORIZONS])]
    .filter(h => Number.isInteger(h) && h >= 1 && h <= 60).sort((a, b) => a - b)
}

/** The server's `groupsSupported.choices` when published, else the older fixed list; the frozen count is always listed. */
export function quantileChoices(frozen: number | null, choices?: readonly number[] | null): number[] {
  return [...new Set([...(choices ?? QUANTILE_CHOICES), ...(frozen == null ? [] : [frozen])])].sort((a, b) => a - b)
}

/** Groups are a cross-sectional setting; a single-asset temporal Study has none to change. */
export const groupsUnused = (study: Pick<FactorDiagnostics, 'predictionUniverse'> & Partial<Pick<FactorDiagnostics, 'tearSheet'>>) =>
  study.predictionUniverse.evaluationMode === 'single-asset-temporal' || study.tearSheet?.status === 'protocol-unavailable'

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x))

/** Only the changed fields; prediction assets keep the dataset's order. */
export function variantChanges(frozen: ParamValues, edited: ParamValues, universe: string[] = []): VariantChanges {
  const changes: VariantChanges = {}
  const window = { ...(edited.start !== frozen.start && { start: edited.start }), ...(edited.end !== frozen.end && { end: edited.end }) }
  if (Object.keys(window).length) changes.window = window
  if (edited.horizon != null && edited.horizon !== frozen.horizon) changes.horizon = edited.horizon
  if (edited.quantiles != null && edited.quantiles !== frozen.quantiles) changes.quantiles = edited.quantiles
  if (!sameSet(edited.assets, frozen.assets)) {
    const rank = (a: string) => { const i = universe.indexOf(a); return i < 0 ? universe.length : i }
    changes.predictionAssets = [...edited.assets].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }
  return changes
}

export const isModified = (changes: VariantChanges) => Object.keys(changes).length > 0

/**
 * A preview's requested and effective windows when a bound differs (the effective one is the first and last retained
 * close); null when they agree or the preview publishes no effective window.
 */
export function windowDifference(result: Pick<CreationProtocol, 'requestedWindow' | 'effectiveWindow'>): { requested: Partial<AnalysisWindow> | null; effective: AnalysisWindow } | null {
  const requested = result.requestedWindow ?? null
  const effective = result.effectiveWindow
  if (!effective || (requested?.start === effective.start && requested?.end === effective.end)) return null
  return { requested, effective }
}

/** Why the edited values cannot be sent; Core validates everything else. */
export function paramProblem(values: ParamValues): string | null {
  if (UTC_CLOSE.test(values.start) || UTC_CLOSE.test(values.end)) {
    // Core compares the instants; to the second is enough to catch a reversed pair here.
    if (!UTC_CLOSE.test(values.start) || !UTC_CLOSE.test(values.end) || values.start.slice(0, 19) > values.end.slice(0, 19)) return uiText('Enter both window bounds as UTC date and time, start before end.')
  } else if (!DAY.test(values.start) || !DAY.test(values.end) || values.start > values.end) return uiText('Enter both window dates as YYYY-MM-DD, start before end.')
  if (!values.assets.length) return uiText('Select at least one prediction asset.')
  return null
}

export const validVariantId = (id: string, source: string) => id.length <= 64 && PROJECT_ID.test(id) && id !== source

/**
 * A readable id from what changed; the confirm dialog lets the researcher edit it. An id already in `taken` (the
 * Workspace Project ids, when known) gets -2, -3… instead.
 */
export function suggestVariantId(project: string, changes: VariantChanges, taken: readonly string[] = []): string {
  const tags = [
    changes.horizon != null && `h${changes.horizon}`,
    changes.quantiles != null && `q${changes.quantiles}`,
    changes.predictionAssets && `n${changes.predictionAssets.length}`,
    changes.window && `w${(changes.window.end ?? changes.window.start ?? '').slice(0, 10).replaceAll('-', '').slice(2)}`,
  ].filter(Boolean).join('-') || 'variant'
  // The source id is shortened, never the tags or the suffix, to stay within 64 characters.
  const make = (suffix: string) => `${project.slice(0, Math.max(1, 63 - tags.length - suffix.length)).replace(/-+$/, '')}-${tags}${suffix}`
  const free = (candidate: string) => candidate !== project && !taken.includes(candidate)
  for (let n = 1; ; n++) {
    const candidate = make(n === 1 ? '' : `-${n}`)
    if (free(candidate)) return candidate
  }
}

/**
 * The preview body. `session` names the candidate the editor shows; `trial` instead names one Session trial (baseline
 * or Experiment) whose frozen source the new Project takes, and then no `session` is sent. Without `changes` the field is
 * left out. `confirmTrial` is sent only after the researcher acknowledged Core's `trial-gate.confirmation-required`
 * refusal of a first preview without it.
 */
export function variantParams(study: string, newProject: string, changes: VariantChanges | undefined, session: string | null, trial?: TrialRef | null, confirmTrial = false) {
  return { study, newProject, ...(changes ? { changes } : {}), ...(trial ? { trial } : session ? { session } : {}), ...(confirmTrial ? { confirmTrial: true } : {}) }
}

export const previewStudyVariant = (b: ActionsBootstrap, project: string, params: ReturnType<typeof variantParams>, signal?: AbortSignal) =>
  previewAction<VariantPreview>(b, VARIANT_ID, project, params, signal)

/** Core's refusal when the target family already has trials from another Project and `confirmTrial` was not sent. */
export const TRIAL_CONFIRMATION = 'trial-gate.confirmation-required'
export const isTrialConfirmation = (error: unknown): error is ActionHttpError => error instanceof ActionHttpError && error.code === TRIAL_CONFIRMATION
export type VariantReview = { kind: 'preview'; preview: VariantPreview } | { kind: 'gate'; message: string } | { kind: 'declare'; families: RelatedFamily[] }

/**
 * One preview. The confirmation refusal comes back as `gate` with Core's message, for the researcher to acknowledge
 * before previewing again with `confirmTrial`; the family-declaration refusal comes back as `declare` with the families
 * the target may repeat; every other refusal (budget, …) is thrown.
 */
export async function reviewVariant(b: ActionsBootstrap, project: string, params: ReturnType<typeof variantParams>, signal?: AbortSignal): Promise<VariantReview> {
  try { return { kind: 'preview', preview: await previewStudyVariant(b, project, params, signal) } }
  catch (error) {
    if (isTrialConfirmation(error)) return { kind: 'gate', message: error.message }
    const families = relatedFamilies(error)
    if (families) return { kind: 'declare', families }
    throw error
  }
}

/** autoquant/templates.py OHLCV_STUDY_ID: the Study every variant target is created with, and the one its family is declared on. */
export const TARGET_STUDY = 'ohlcv-factor-quality'

/** The declaration recovery preview (docs/STUDIO.md): the same inputs with `intakeOnly`; it never acknowledges a gate. */
export function intakeOnlyParams(params: ReturnType<typeof variantParams>) {
  const rest: Record<string, unknown> = { ...params }
  delete rest.confirmTrial
  return { ...rest, intakeOnly: true as const }
}

/**
 * `intake`: Core's preview that creates the target with no Session and no trial (`trial` null). `declare`: Core refuses
 * the intake-only preview with the same declaration code once the target exists, so the declaration comes next.
 */
export type IntakeReview = { kind: 'intake'; preview: VariantPreview } | { kind: 'declare'; families: RelatedFamily[] }

export async function reviewVariantIntake(b: ActionsBootstrap, project: string, params: ReturnType<typeof variantParams>, signal?: AbortSignal): Promise<IntakeReview> {
  try { return { kind: 'intake', preview: await previewAction<VariantPreview>(b, VARIANT_ID, project, intakeOnlyParams(params), signal) } }
  catch (error) { const families = relatedFamilies(error); if (families) return { kind: 'declare', families }; throw error }
}

/** Confirms the intake-only preview with the second confirmation and waits for its job; rejects with the job's reason. */
export async function confirmVariantIntake(b: ActionsBootstrap, preview: VariantPreview): Promise<Job> {
  const launched = await launchStudyVariant(b, preview)
  const job = await waitJob(b, launched.jobId)
  if (job.status !== 'succeeded') throw new Error(jobError(job))
  return job
}

/** The confirmed hash belongs to the id the preview was built for; any other id in the field cannot be confirmed. */
export const previewMatches = (preview: Pick<VariantPreview, 'params'> | null, id: string) => !!preview && preview.params.newProject === id

/** Only the newest request's answer counts: starting one, or `cancel`, aborts the one before. */
export function latestOnly() {
  let count = 0
  let controller: AbortController | null = null
  return {
    begin() {
      controller?.abort()
      const own = (controller = new AbortController())
      const mine = ++count
      return { signal: own.signal, current: () => mine === count && !own.signal.aborted }
    },
    cancel() { controller?.abort(); controller = null; count++ },
  }
}

export const launchStudyVariant = (b: ActionsBootstrap, preview: VariantPreview) =>
  launchPreviewed(b, preview, true) as unknown as Promise<VariantLaunch>

async function projectExists(id: string, signal?: AbortSignal): Promise<boolean> {
  try { return (await getJson<ProjectResponse>(`/api/v1/project?id=${encodeURIComponent(id)}`, signal)).projects.length > 0 } catch { return false }
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  const done = () => { signal?.removeEventListener('abort', stop); resolve() }
  const timer = window.setTimeout(done, ms)
  function stop() { window.clearTimeout(timer); reject(signal?.reason) }
  signal?.addEventListener('abort', stop, { once: true })
})

export type FollowOptions = { signal?: AbortSignal; onJob?: (job: Job) => void; exists?: (project: string, signal?: AbortSignal) => Promise<boolean> }

/**
 * Follow a launched variant until its target Project exists (it is created atomically before the baseline starts) or
 * the job ends. The caller then opens the new Project, whose page follows the same job. Rejects once `signal` aborts.
 */
export async function followVariant(b: ActionsBootstrap, launched: VariantLaunch, { signal, onJob, exists = projectExists }: FollowOptions = {}): Promise<Job> {
  for (let tick = 0; ; tick++) {
    signal?.throwIfAborted()
    const job = await actionCall<Job>(b, 'GET', `/api/v1/jobs/${encodeURIComponent(launched.jobId)}`, undefined, signal)
    signal?.throwIfAborted()
    onJob?.(job)
    if (isTerminal(job.status)) return job
    if (tick % 2 === 1) {
      const created = await exists(launched.project, signal)
      signal?.throwIfAborted()
      if (created) return job
    }
    await pause(450, signal)
  }
}

/**
 * Follow the launch, then `open` the new Project's factor page, or `fail` with the job's or the request's reason.
 * Neither is called once `signal` has aborted: a page the researcher left never navigates.
 */
export async function openLaunchedVariant(b: ActionsBootstrap, launched: VariantLaunch, signal: AbortSignal, open: (href: string) => void, fail: (message: string) => void, exists?: FollowOptions['exists']): Promise<void> {
  let job: Job
  try { job = await followVariant(b, launched, { signal, exists }) }
  catch (error) { if (!signal.aborted) fail(analysisError(error)); return }
  if (signal.aborted) return
  if (isTerminal(job.status) && job.status !== 'succeeded') fail(jobError(job))
  else open(`${routeHref({ view: 'factor', id: launched.project })}&idea=1`)
}

export type DraftRestart = { study: string; restartFrom: string; baseSha256: string; source: string }
/**
 * A stale Session with unsaved editor text restarts with that text; otherwise the ordinary start. `baseSha256` is the
 * stale Session's candidate read.
 */
export function restartParams(study: string, session: string | null, doc: { sha256: string } | null, source: string, carry: boolean): DraftRestart | { study: string } {
  return carry && session && doc ? { study, restartFrom: session, baseSha256: doc.sha256, source } : { study }
}
export const isDraftRestart = (params: object): params is DraftRestart => 'restartFrom' in params

export const previewRestart = (b: ActionsBootstrap, project: string, params: DraftRestart | { study: string }) => previewAction(b, START_ID, project, params)
/** The preview substitutes `sourceSha256`/`sourceBytes` for the text, so confirm sends the original inputs, not the echo. */
export const launchRestart = (b: ActionsBootstrap, preview: Pick<Preview, 'actionId' | 'project' | 'commandHash'>, inputs: DraftRestart, second: boolean) =>
  launchPreviewed(b, { ...preview, params: inputs }, second)

export type DescribeParams = { name: string; description: string }
export type DescribePreview = { actionId: string; project: string; params: DescribeParams; commandHash: string; writes?: string; display?: string }

/** Both strings are single-line plain text: name 1–120, description 0–500. */
export function describeProblem({ name, description }: DescribeParams): string | null {
  if (!name.trim() || name.length > 120 || /[\r\n]/.test(name)) return uiText('Name: 1 to 120 characters on one line.')
  if (description.length > 500 || /[\r\n]/.test(description)) return uiText('Description: at most 500 characters on one line.')
  return null
}

export const previewDescribe = (b: ActionsBootstrap, project: string, params: DescribeParams) =>
  previewAction<DescribePreview>(b, DESCRIBE_ID, project, { name: params.name.trim(), description: params.description.trim() })

/** Synchronous: echo the inputs with the unchanged hash; no second confirmation. */
export const confirmDescribe = (b: ActionsBootstrap, preview: DescribePreview) =>
  actionCall<{ actionId: string; project: string; name: string; description: string; archived?: boolean }>(b, 'POST', '/api/v1/actions', {
    actionId: preview.actionId, project: preview.project, params: preview.params, confirm: true, commandHash: preview.commandHash,
  })
