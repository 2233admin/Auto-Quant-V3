import { getJson, type FactorDiagnostics, type ProjectResponse, type TrialRef } from '../api'
import { actionCall } from '../actions/client'
import { launchPreviewed, previewAction, START_ID } from '../actions/candidateApi'
import { isTerminal, type ActionsBootstrap, type Job, type Preview } from '../actions/types'
import { uiText } from '../i18n'
import { QUANTILE_CHOICES, type CreationProtocol } from './ideaEditor'

/**
 * The factor page's write paths to Core (docs/STUDIO.md): `factor.variant` (a new Project and Study from edited
 * analysis parameters), `session.start` with an editor draft, and `project.describe`. The browser builds requests and
 * formats answers; it computes no statistic.
 */
export const VARIANT_ID = 'factor.variant'
export const DESCRIBE_ID = 'project.describe'
/** Core's reference horizon set (autoquant/horizons.py DEFAULT_HORIZON_POLICY.diagnosticForwardBars). */
export const REFERENCE_HORIZONS = [1, 5, 10] as const
/** autoquant/workspace.py PROJECT_ID. */
const PROJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The five primary parameters of the compact grid, as the editor holds them. */
export type ParamValues = { start: string; end: string; horizon: number | null; quantiles: number | null; assets: string[] }
/** `factor.variant` `changes`: only fields that differ from the frozen Study. */
export type VariantChanges = { window?: { start?: string; end?: string }; horizon?: number; quantiles?: number; predictionAssets?: string[] }
export type VariantPreview = Omit<Preview, 'params' | 'trial'> & CreationProtocol & {
  newProject: string; params: Record<string, unknown>; trial?: { notice?: string; confirmTrial?: boolean }
}
export type VariantLaunch = { project: string; jobId: string; status?: string; commandHash?: string }

type ParamSource = Pick<FactorDiagnostics, 'dataset' | 'protocol' | 'predictionUniverse'> & Partial<Pick<FactorDiagnostics, 'tearSheet'>>

/** The frozen values of the shown Run, exactly as published. */
export function frozenParams(study: ParamSource): ParamValues {
  return {
    start: study.dataset.timeRange?.start?.slice(0, 10) ?? '',
    end: study.dataset.timeRange?.end?.slice(0, 10) ?? '',
    horizon: study.protocol.primaryHorizon ?? null,
    quantiles: study.tearSheet?.quantiles ?? null,
    assets: [...(study.predictionUniverse.predictionAssets ?? [])],
  }
}

/** The Study's declared horizons plus Core's reference set, within the variant's 1–60 bars. */
export function horizonChoices(study: Pick<FactorDiagnostics, 'protocol'>): number[] {
  return [...new Set([...study.protocol.horizons, study.protocol.primaryHorizon, ...REFERENCE_HORIZONS])]
    .filter(h => Number.isInteger(h) && h >= 1 && h <= 60).sort((a, b) => a - b)
}

export function quantileChoices(frozen: number | null): number[] {
  return [...new Set([...QUANTILE_CHOICES, ...(frozen == null ? [] : [frozen])])].sort((a, b) => a - b)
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

/** Why the edited values cannot be sent; Core validates everything else. */
export function paramProblem(values: ParamValues): string | null {
  if (!DAY.test(values.start) || !DAY.test(values.end) || values.start > values.end) return uiText('Enter both window dates as YYYY-MM-DD, start before end.')
  if (!values.assets.length) return uiText('Select at least one prediction asset.')
  return null
}

export const validVariantId = (id: string, source: string) => id.length <= 64 && PROJECT_ID.test(id) && id !== source

/** A readable unused-looking id from what changed; the confirm dialog lets the researcher edit it. */
export function suggestVariantId(project: string, changes: VariantChanges): string {
  const tags = [
    changes.horizon != null && `h${changes.horizon}`,
    changes.quantiles != null && `q${changes.quantiles}`,
    changes.predictionAssets && `n${changes.predictionAssets.length}`,
    changes.window && `w${(changes.window.end ?? changes.window.start ?? '').replaceAll('-', '').slice(2)}`,
  ].filter(Boolean).join('-') || 'variant'
  const base = project.slice(0, Math.max(1, 63 - tags.length)).replace(/-+$/, '')
  return `${base}-${tags}`
}

/**
 * The preview body. `session` names the candidate the editor shows; `trial` instead names one Session trial (baseline
 * or Experiment) whose frozen source the new Project takes, and then no `session` is sent. Without `changes` the field is
 * left out. `confirmTrial` is the explicit cross-Project acknowledgement; the dialog's second confirmation sends it.
 */
export function variantParams(study: string, newProject: string, changes: VariantChanges | undefined, session: string | null, trial?: TrialRef | null) {
  return { study, newProject, ...(changes ? { changes } : {}), ...(trial ? { trial } : session ? { session } : {}), confirmTrial: true }
}

export const previewStudyVariant = (b: ActionsBootstrap, project: string, params: ReturnType<typeof variantParams>) =>
  previewAction<VariantPreview>(b, VARIANT_ID, project, params)

export const launchStudyVariant = (b: ActionsBootstrap, preview: VariantPreview) =>
  launchPreviewed(b, preview, true) as unknown as Promise<VariantLaunch>

async function projectExists(id: string): Promise<boolean> {
  try { return (await getJson<ProjectResponse>(`/api/v1/project?id=${encodeURIComponent(id)}`)).projects.length > 0 } catch { return false }
}

/**
 * Follow a launched variant until its target Project exists (it is created atomically before the baseline starts) or
 * the job ends. The caller then opens the new Project, whose page follows the same job.
 */
export async function followVariant(b: ActionsBootstrap, launched: VariantLaunch, onJob?: (job: Job) => void, exists = projectExists): Promise<Job> {
  for (let tick = 0; ; tick++) {
    const job = await actionCall<Job>(b, 'GET', `/api/v1/jobs/${encodeURIComponent(launched.jobId)}`)
    onJob?.(job)
    if (isTerminal(job.status) || (tick % 2 === 1 && await exists(launched.project))) return job
    await new Promise(resolve => window.setTimeout(resolve, 450))
  }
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
