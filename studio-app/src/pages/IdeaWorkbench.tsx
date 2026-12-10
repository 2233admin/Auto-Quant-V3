import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getJson, type FactorDiagnostics, type ProjectSnapshot, type RunRow, type SessionSnapshot } from '../api'
import { factorCard } from '../library/lanes'
import { withheldFor } from './AuditWithheld'
import { useActions } from '../actions/ActionsContext'
import { ActionHttpError } from '../actions/client'
import { CANDIDATE_PATH, getCandidate, launchPreviewed, previewAction, saveCandidate, type CandidateDoc } from '../actions/candidateApi'
import { runCandidateCheck } from './candidateCheck'
import { CheckIssue, checkCopy, verdictLine, type CheckMark } from './CheckBadge'
import { ExpressionHelp } from './ExpressionHelp'
import { StudyParams, studyParamRows, type ParamRow } from './StudyParams'
import { getDatasets, getIdea, jobError, waitJob, type DatasetChoices, type Idea } from '../actions/ideaApi'
import { isTerminal, type Job, type Preview } from '../actions/types'
import { useCatalog, type CatalogLoad } from '../actions/useCatalog'
import { CodeField } from '../components/CodeField'
import { ActionRow, PaneCard, SectionBar, WorkbenchShell, TabList, type ActionButton } from '../components/workbench'
import { Modal } from '../shell/Modal'
import { IdeaVerdict } from './IdeaVerdict'
import { FactorEvidenceSections } from './Factor'
import { NewIdeaDialog } from './NewIdeaDialog'
import { Info } from '../components/Info'
import { nextCandidateLabel, sessionTrialLabel, TrialNote } from '../components/TrialCounter'
import { Icon } from '../design/icons'
import { routeHref } from '../route'
import { candidateExpression, expressionSource, intakeParams, type CreationProtocol } from './ideaEditor'
import { AnalysisParameters, analysisError, PreviewWindow, useAnalysisForm } from './AnalysisParameters'
import { PredictionAssetCheckbox } from './PredictionAssetCheckbox'
import { SessionRecovery } from './FactorEditorState'
import { STATE_COPY } from '../components/stateCopy'
import { FamilyDeclaration, relatedFamilies, type RelatedFamily } from '../actions/FamilyDeclaration'
import { FactorTitle } from './FactorTitle'
import { capabilityReason, FactorParamEditor } from './FactorParamEditor'
import { FactorVariantDialog, type ChangeLine } from './FactorVariantDialog'
import { DatasetOptions, presetDataset } from './datasetGroups'
import {
  frozenParams, groupsUnused, horizonChoices, isDraftRestart, isModified, launchRestart, openLaunchedVariant, paramProblem, previewRestart,
  quantileChoices, restartParams, variantChanges, type DescribeParams, type DraftRestart, type ParamValues, type VariantChanges, type VariantLaunch,
} from './factorVariant'
import './factorEdit.css'
import './ideas.css'

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)

/**
 * The shown Run's Factor explorer from GET /api/v1/run. A Run whose audit the Project snapshot names as withheld has
 * none and is not requested: Core would refuse it, and the page shows the withheld line instead of that error.
 */
export async function runEvidence(project: Pick<ProjectSnapshot, 'id' | 'factorExplorerWithheld'>, runId: string, signal?: AbortSignal): Promise<FactorDiagnostics | null> {
  if (withheldFor(project, runId)) return null
  return (await getJson<{ factorExplorer: FactorDiagnostics | null }>(`/api/v1/run?${new URLSearchParams({ project: project.id, id: runId })}`, signal)).factorExplorer
}

/** Jobs this page follows: the research actions, and a variant whose target is this Project. */
const RESEARCH_JOBS = ['session.start', 'session.check', 'experiment.evaluate', 'factor.variant']
const isStale = (reason: string | null | undefined) => !!reason && /is stale/.test(reason)
/** Buttons name the fix; the recovery note below carries the engine's own reason once. */
export const shortBlocked = (reason: string | null | undefined) => isStale(reason) ? uiText('Restart the session to save or run.') : reason

/**
 * The editor pane's buttons. Unmodified parameters keep exactly Save / Run analysis; a modified parameter grid turns the
 * primary into "Save as new study and run", which previews `factor.variant`.
 */
export function paneButtons({ modified, runLabel, reason, variantReason, saveReason, onRun, onVariant, onSave }: {
  modified: boolean; runLabel: string; reason: string | null; variantReason: string | null; saveReason: string | null
  onRun: () => void; onVariant: () => void; onSave: () => void
}): { primary: ActionButton; secondary: ActionButton[] } {
  const variant = uiText('Save as new study and run')
  const primary: ActionButton = modified
    ? variantReason ? { label: variant, disabled: true, disabledReason: variantReason } : { label: variant, onClick: onVariant }
    : reason ? { label: runLabel, disabled: true, disabledReason: reason, showReason: false } : { label: runLabel, onClick: onRun }
  const save: ActionButton = saveReason ? { label: uiText('Save'), disabled: true, disabledReason: saveReason } : { label: uiText('Save'), onClick: onSave }
  return { primary, secondary: [save] }
}

/**
 * Whether the Session's saved candidate differs from its leader: Core's candidate source hash against the leader's
 * `sourceHash`, both from the Project snapshot. null when the snapshot does not describe the file the editor loaded (its
 * `factors/candidate.py` hash is not `fileSha256`, e.g. after a save on this page) or omits either hash.
 */
export function candidateDiffersFromLeader(session: SessionSnapshot | undefined, fileSha256: string | null | undefined): boolean | null {
  const candidate = session?.candidate
  const leader = session?.session?.leader?.sourceHash
  if (!fileSha256 || !candidate?.sourceHash || !leader || candidate.sourceHashes?.[CANDIDATE_PATH] !== fileSha256) return null
  return candidate.sourceHash !== leader
}

/**
 * Why Run analysis is unavailable for a bound idea, or null. `differs` is `candidateDiffersFromLeader` for the loaded file;
 * only when the snapshot cannot say does the page's own save flag decide whether an unedited candidate is a new trial.
 * Without a Session an editable candidate after a Run is the repair of a failed first Run: it starts a Session, which
 * takes no trial note.
 */
export function boundRunReason({ doc, source, hasRun, sessionId, note, savedForTrial, differs }: {
  doc: Pick<CandidateDoc, 'source' | 'editable' | 'blockedReason'> | null; source: string; hasRun: boolean; sessionId: string | null
  note: string; savedForTrial: boolean; differs: boolean | null
}): string | null {
  if (!doc) return hasRun && !sessionId ? 'There is no active Session for this retained Run.' : 'Loading…'
  if (!doc.editable) return shortBlocked(doc.blockedReason) ?? 'This candidate is read-only.'
  if (!source.trim()) return 'Enter a factor expression or author Python before running.'
  if (hasRun && sessionId && (note.trim().length < 8 || note.trim().length > 500)) return 'Describe this next trial in at least 8 characters.'
  if (sessionId && source === doc.source && (differs === false || (differs === null && !savedForTrial))) return 'Edit the candidate before spending another trial.'
  return null
}

/**
 * Why the action catalogue does not offer `session.start` for `study` now, or null. A catalogue that could not load leaves
 * the decision to the preview, which returns Core's own refusal.
 */
export function startBlocked(catalog: CatalogLoad, study: string): string | null {
  if (catalog.state === 'loading') return 'Checking what can run…'
  if (catalog.state !== 'ready') return null
  const entry = catalog.start?.studies?.find(s => s.study === study)
  if (!entry) return 'Blocked: the server does not offer Start session for this Study.'
  return entry.available ? null : entry.blockedBy ?? 'Blocked: this Study cannot start a Session.'
}

/**
 * Which candidate the editor reads: the Session's; without one, `initial` before the Study's first Run and while every
 * Run of it failed, where Core lets a failed first baseline be repaired (docs/STUDIO.md); else the read-only canonical
 * file. The initial read needs actions.
 */
export function candidateRead(sessionId: string | null, runs: readonly Pick<RunRow, 'status'>[], actions: boolean): string {
  if (sessionId) return sessionId
  return actions && runs.every(r => r.status === 'failed') ? 'initial' : 'canonical'
}

/** Reads the candidate. Core refusing a repair (`studio.blocked`) leaves the canonical file read-only with Core's reason. */
export async function readCandidate(project: string, read: string, repair: boolean, get: typeof getCandidate = getCandidate): Promise<CandidateDoc> {
  try { return await get(project, read) }
  catch (error) {
    if (!repair || !(error instanceof ActionHttpError) || error.code !== 'studio.blocked') throw error
    return { ...(await get(project, 'canonical')), editable: false, blockedReason: error.message }
  }
}

/** One "label: frozen → new" line per changed field, for the confirm dialog. */
export function changeLines(rows: ParamRow[], frozen: ParamValues, changes: VariantChanges): ChangeLine[] {
  const label = (id: string) => rows.find(r => r.id === id)?.label ?? id
  const lines: (ChangeLine | false)[] = [
    !!changes.window && { label: label('window'), from: `${frozen.start} – ${frozen.end}`, to: `${changes.window.start ?? frozen.start} – ${changes.window.end ?? frozen.end}` },
    changes.horizon != null && { label: label('horizon'), from: uiTemplate('{0}-bar', [frozen.horizon ?? '—']), to: uiTemplate('{0}-bar', [changes.horizon]) },
    changes.quantiles != null && { label: label('groups'), from: String(frozen.quantiles ?? '—'), to: String(changes.quantiles) },
    !!changes.predictionAssets && { label: label('universe'), from: frozen.assets.join(', '), to: changes.predictionAssets.join(', ') },
  ]
  return lines.filter((line): line is ChangeLine => !!line)
}

/**
 * The workbench of one Factor Study: `study`, or the Project's first Factor Study when the address names none.
 * `projectIds` are the Workspace's Project ids when known; a generated variant id avoids them.
 */
export function IdeaWorkbench({ project, study, projectIds }: { project: ProjectSnapshot; study?: string; projectIds?: string[] }) {
  const STUDY = factorCard(project, study)?.studyId ?? study ?? 'ohlcv-factor-quality'
  const { state, version, jobFinished, hideDock, go } = useActions()
  const b = state.mode === 'on' ? state.bootstrap : null
  const catalog = useCatalog(project.id)
  const [idea, setIdea] = useState<Idea | null>(null)
  const [packages, setPackages] = useState<DatasetChoices | null>(null)
  const [dataset, setDataset] = useState('')
  const [assets, setAssets] = useState<string[]>([])
  const analysis = useAnalysisForm()
  const { horizon } = analysis.value
  const [accepted, setAccepted] = useState(false)
  const [doc, setDoc] = useState<CandidateDoc | null>(null)
  const [draft, setDraft] = useState('')
  const [expression, setExpression] = useState('')
  const [advanced, setAdvanced] = useState(true)
  const [expandedQuestion, setExpandedQuestion] = useState(false)
  const [editorTab, setEditorTab] = useState('hypothesis')
  const [selectedRun, setSelectedRun] = useState<string | null>(null)
  // Keep the saved text with the verdict only when the post-check file hash matches.
  const [mark, setMark] = useState<CheckMark | null>(null)
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const [savedForTrial, setSavedForTrial] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  // A session.start refused for an undeclared trial family: ask the caller-owned question instead of showing the code.
  const [declare, setDeclare] = useState<RelatedFamily[] | null>(null)
  const failStart = (e: unknown) => { const families = relatedFamilies(e); setDeclare(families); setError(families ? '' : errorText(e)) }
  const [preview, setPreview] = useState<(Preview & CreationProtocol) | null>(null)
  // A draft restart confirms with its own inputs: the preview echoes a hash of the source, not the text.
  const [restartInputs, setRestartInputs] = useState<DraftRestart | null>(null)
  const carry = useRef<{ from: string; source: string } | null>(null)
  const [second, setSecond] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const [newIdea, setNewIdea] = useState(false)
  const [evidence, setEvidence] = useState<FactorDiagnostics | null>(null)
  const [evidenceRun, setEvidenceRun] = useState<string | null>(null)
  // Edited primary parameters: a draft for a new Study; null means the frozen values.
  const [edited, setEdited] = useState<ParamValues | null>(null)
  const [variantOpen, setVariantOpen] = useState(false)
  const [titleOverride, setTitleOverride] = useState<DescribeParams | null>(null)
  useEffect(() => setTitleOverride(null), [project.name, project.description])
  const matchingSessions = project.sessions.filter(s => (s.session?.studyId ?? s.studyId) === STUDY)
  const session = matchingSessions.find(s => (s.session?.status ?? s.status) === 'active' && s.authority?.valid) ?? matchingSessions.find(s => (s.session?.status ?? s.status) === 'active') ?? matchingSessions[0]
  const sessionId = session?.session?.id ?? session?.id ?? null
  const activeSession = session && (session.session?.status ?? session.status) === 'active' ? sessionId : null
  const runs = project.runs.filter(r => r.studyId === STUDY).sort((a, z) => z.startedAt.localeCompare(a.startedAt) || z.id.localeCompare(a.id))
  const latest = runs[0] ?? null
  const shownRun = runs.find(r => r.id === selectedRun) ?? latest
  // A successful job belongs to its named Run, not necessarily to the latest Run.
  const shownJob = shownRun?.id === latest?.id && job && (job.status !== 'succeeded' || job.createdRefs?.runId === shownRun?.id)
    ? job : (shownRun && idea?.jobs.find(j => j.createdRefs?.runId === shownRun.id)) ?? null
  const selectedPackage = packages?.datasets.find(d => d.path === dataset)

  const reload = useCallback(async () => {
    if (!b) {
      const f = factorCard(project, STUDY)
      setIdea({ hypothesis: f?.question ?? project.description, hypothesisSha256: '', verdictPolicy: 'factor-idea-development-v1', bound: f?.bound || project.runs.length > 0, frozen: project.runs.length > 0, initialAuthored: true, request: f?.request ?? null, bindings: [], jobs: [], evidence: f?.evidence ?? null })
      return
    }
    const data = await getIdea(b, project.id)
    setIdea(data)
    const researchJobs = data.jobs.filter(j => RESEARCH_JOBS.includes(j.actionId))
    if (researchJobs.length) setJob(researchJobs[0])
    if (!data.bound) setPackages(await getDatasets(b))
  }, [b, project.id, project.library, STUDY])
  useEffect(() => { reload().catch(e => setError(errorText(e))) }, [reload, version, project.runs.length])
  // A package chosen in the New factor dialog is preselected once, when the server lists it.
  const preset = useRef(false)
  useEffect(() => {
    if (!packages || preset.current) return
    preset.current = true
    const chosen = presetDataset(window.location.search, packages.datasets)
    if (chosen) setDataset(current => current || chosen)
  }, [packages])
  useEffect(() => { hideDock(true); return () => hideDock(false) }, [hideDock])
  const read = candidateRead(sessionId, runs, !!b)
  // The initial candidate after failed Runs, without a Session: the repair of a failed first Run.
  const repairRead = read === 'initial' && !!latest
  useEffect(() => {
    if (!idea?.bound) return
    readCandidate(project.id, read, repairRead).then(d => {
      setDoc(d)
      // After a draft restart the new Session's editor shows the carried text, saved or (if the save failed) unsaved.
      const carried = carry.current && sessionId && sessionId !== carry.current.from ? carry.current.source : null
      if (carried !== null) carry.current = null
      // A new idea never evaluates the template demonstrator by default.
      const authored = carried ?? (sessionId || latest || !b || idea?.initialAuthored ? d.source : '')
      setDraft(authored)
      setExpression(candidateExpression(authored))
      setAdvanced(!candidateExpression(authored))
      setMark(null)
      setSavedForTrial(false)
    }).catch(e => setError(errorText(e)))
  }, [project.id, sessionId, read, idea?.bound, latest?.id])
  const withheld = withheldFor(project, shownRun?.id)
  useEffect(() => {
    setEvidence(null); setEvidenceRun(null)
    if (!shownRun || shownRun.status !== 'succeeded') return
    const c = new AbortController()
    runEvidence(project, shownRun.id, c.signal)
      .then(d => { setEvidence(d); setEvidenceRun(shownRun.id) }).catch(e => { if (!c.signal.aborted) { setError(errorText(e)); setEvidenceRun(shownRun.id) } })
    return () => c.abort()
  }, [project.id, shownRun?.id, shownRun?.status, withheld?.runId])
  useEffect(() => {
    if (!b || !job || isTerminal(job.status)) return
    let live = true
    waitJob(b, job.jobId, j => { if (live) setJob(j) }).then(() => { if (live) { jobFinished(); void reload() } })
    return () => { live = false }
    // Resume an in-flight job after a page reload.
  }, [b, job?.jobId])

  const source = advanced ? draft : expressionSource(expression, draft)
  const stale = !!doc && !doc.editable && isStale(doc.blockedReason)
  const dirty = !!doc && source !== doc.source
  // Core served the initial candidate as editable: Save writes it, and the primary saves and previews Start session.
  const repairing = repairRead && !!doc?.editable
  const busyReason = busy || (job && !isTerminal(job.status) ? 'An analysis is running. Wait for it to finish.' : '')
  const { bars } = analysis
  const inspectReason = !b ? 'Read-only session: actions are off.' : !idea ? 'Loading…' : busyReason || (!dataset ? 'Select a staged dataset package.' : !assets.length ? 'Select the assets this factor will predict.' : !Number.isInteger(horizon) || horizon < 1 || horizon > 60 ? 'Choose a forward horizon from 1 to 60 bars.' : !bars.ok ? bars.reason : null)
  const reason = !b ? 'Read-only session: actions are off.' : !idea ? 'Loading…' : busyReason || (!idea.bound ? inspectReason || (!accepted ? 'Confirm the prediction claim and evidence limits below.' : null)
    : boundRunReason({ doc, source, hasRun: !!latest, sessionId, note, savedForTrial, differs: candidateDiffersFromLeader(session, doc?.sha256) }) ?? (repairing ? startBlocked(catalog, STUDY) : null))

  // The primary parameters become a draft for a new Study when Core can create one from this Project.
  const paramStudy = evidenceRun === shownRun?.id ? evidence : null
  const variantStudy = project.intake?.study.id ?? null
  const groupChoices = idea?.parameterSupport?.groupsSupported?.choices
  const rows = studyParamRows(paramStudy, null, tr, undefined, groupChoices)
  const frozenValues = useMemo(() => (paramStudy ? frozenParams(paramStudy) : null), [paramStudy])
  const canEditParams = !!b && !!idea?.bound && !!variantStudy && !!paramStudy && !!frozenValues
  const values = edited ?? frozenValues
  const changes: VariantChanges = canEditParams && paramStudy && frozenValues && values ? variantChanges(frozenValues, values, paramStudy.dataset.universe) : {}
  const modified = isModified(changes)
  const variantReason = !b ? uiText('Read-only session: actions are off.') : busyReason || (values && paramProblem(values)) || (dirty ? uiText('Save the candidate before creating a new study.') : null)
  const openVariant = () => { if (!variantReason) { setError(''); setVariantOpen(true) } }
  // A launched variant is followed while this page is open; leaving it aborts the follow, which then never navigates.
  const following = useRef<AbortController | null>(null)
  useEffect(() => () => following.current?.abort(), [])
  const followLaunched = async (launched: VariantLaunch) => {
    setVariantOpen(false)
    if (!b) return
    following.current?.abort()
    const controller = (following.current = new AbortController())
    setBusy('Creating the new study…'); setError('')
    await openLaunchedVariant(b, launched, controller.signal, href => { jobFinished(); go(href) }, setError)
    if (!controller.signal.aborted) setBusy('')
  }

  const closePreview = () => { setPreview(null); setRestartInputs(null) }
  const prepare = async (discovery = false) => {
    if (!b || !idea || (discovery ? inspectReason : reason)) return
    setError(''); setSecond(false)
    try {
      if (!idea.bound) {
        setBusy('Checking the staged package…')
        if (!bars.ok) return
        const result = await previewAction<Preview & CreationProtocol>(b, 'project.intake', project.id, intakeParams(dataset, assets, analysis.value, bars.value, discovery))
        analysis.receive(result, discovery)
        if (!discovery) setPreview(result)
      } else {
        if (!doc) return
        setBusy('Saving the candidate…')
        const saved = await saveCandidate(b, project.id, { session: sessionId ?? 'initial', source, baseSha256: doc.sha256 })
        setDoc({ ...doc, source, ...saved })
        setSavedForTrial(true)
        if (sessionId) {
          setBusy('Checking the candidate…')
          const { verdict, sameFile } = await runCandidateCheck(b, project.id, sessionId, saved.sha256)
          setMark(sameFile ? { source, verdict } : null)
          if (!sameFile) { await reload(); throw new Error(tr('The candidate file changed on disk during the check, so Studio shows no verdict for the text in the field. Reload the page to see the file.', '检查期间磁盘上的候选文件被改动，因此 Studio 不为编辑框中的文本显示结论。请重新加载页面查看该文件。')) }
          if (verdict.kind !== 'passed') { await reload(); throw new Error(verdictLine(verdict, tr)) }
        }
        setBusy('Preparing the trial confirmation…')
        setPreview(await previewAction(b, sessionId ? 'experiment.evaluate' : 'session.start', project.id,
          sessionId ? { session: sessionId, hypothesis: note.trim() } : { study: STUDY }))
      }
    } catch (e) { if (idea.bound) failStart(e); else { setError(analysisError(e)); setAccepted(false) } }
    finally { setBusy('') }
  }
  const launch = async () => {
    if (!b || !preview || (preview.requiresSecondConfirm && !second)) return
    setBusy(preview.actionId === 'project.intake' ? 'Binding the staged dataset…' : 'Running preflight and analysis…'); setError('')
    const inputs = preview.actionId === 'session.start' ? restartInputs : null
    try {
      const launched = inputs ? await launchRestart(b, preview, inputs, second) : await launchPreviewed(b, preview, second)
      if (inputs) carry.current = { from: inputs.restartFrom, source: inputs.source }
      const action = preview.actionId
      closePreview()
      const finished = await waitJob(b, launched.jobId, action === 'project.intake' ? undefined : setJob)
      if (action === 'experiment.evaluate') { setSavedForTrial(false); setSelectedRun(null) }
      // A start that created no Session carries nothing; the draft stays in the field as typed.
      if (inputs && !(finished.createdRefs as unknown as { sessionId?: string }).sessionId) carry.current = null
      jobFinished(); await reload()
      if (finished.status !== 'succeeded') setError(jobError(finished))
    } catch (e) { setError(analysisError(e)); closePreview(); setSecond(false) }
    finally { setBusy('') }
  }
  const saveReason = !b ? 'Read-only session: actions are off.' : busyReason || (!doc?.editable ? shortBlocked(doc?.blockedReason) ?? 'The candidate is not editable.' : !source.trim() ? 'Author a candidate first.' : source === doc.source ? 'No unsaved changes.' : null)
  const save = async () => {
    if (!b || !doc || saveReason) return
    setBusy('Saving candidate…'); setError('')
    try {
      const saved = await saveCandidate(b, project.id, { session: sessionId ?? 'initial', source, baseSha256: doc.sha256 })
      setDoc({ ...doc, source, ...saved }); setSavedForTrial(true)
    } catch (e) { setError(errorText(e)) } finally { setBusy('') }
  }
  const runLabel = idea && !idea.bound ? 'Use this dataset' : !latest ? 'Run study' : repairing ? 'Start session' : 'Run analysis'
  const { primary, secondary } = paneButtons({ modified, runLabel, reason, variantReason, saveReason, onRun: () => void prepare(), onVariant: openVariant, onSave: () => void save() })
  const question = idea?.bindings[0]?.hypothesis ?? idea?.hypothesis ?? project.description
  const params = [
    { label: uiText("Dataset"), value: evidence?.dataset.id ?? 'Study snapshot' },
    { label: uiText("Horizon"), value: uiTemplate('{0}-bar', [idea?.request?.horizonPolicy?.primaryForwardBars ?? evidence?.protocol.primaryHorizon ?? '—']) },
    { label: uiText("Assets"), value: (idea?.request?.factorPolicy?.predictionAssets ?? evidence?.predictionUniverse.predictionAssets)?.join(', ') ?? 'Study population' },
    { label: uiText("Validation window"), value: evidence ? `${evidence.protocol.splits.splits.validation.start} – ${evidence.protocol.splits.splits.validation.end}` : 'Fixed by Study' },
    { label: uiText("Test role"), value: evidence?.protocol.testRole ?? 'Study locked' },
    { label: uiText("Selection"), value: 'Validation only' },
  ]
  const frozen = !!latest || !!idea?.frozen
  const recoveryReason = !b ? 'Studio is read-only. Enable actions to edit this candidate.' : doc && !doc.editable ? doc.blockedReason ?? 'The Session is inactive.' : latest && !sessionId && !repairRead ? 'There is no active Session for this retained Run.' : null
  // The recovery line beside Restart states why editing is off; the action row keeps that reason as tooltip only.
  const recoveryShown = !!idea?.bound && !!recoveryReason && editorTab === 'hypothesis' && !busyReason && (!b || (!!doc && !doc.editable))
  const restart = async () => {
    if (!b || busyReason) return
    // A stale Session with unsaved source restarts with that draft; otherwise the ordinary start.
    const inputs = restartParams(STUDY, sessionId, doc, source, stale && dirty)
    setBusy('Preparing a fresh Session…'); setError(''); setSecond(false)
    try { const result = await previewRestart(b, project.id, inputs); setRestartInputs(isDraftRestart(inputs) ? inputs : null); setPreview(result) }
    catch (e) { failStart(e) } finally { setBusy('') }
  }
  // An editor change makes the retained verdict stale.
  const checked = mark?.source === source ? mark.verdict : null
  const trialChip = sessionTrialLabel(session?.selectionIntegrity)
  const enableCommand = `aq studio serve '${(project.rootDir ?? '.').replaceAll("'", "''")}' --allow-actions --port ${window.location.port || '8881'}`
  // A stale Session does not lock the field: typing is allowed, Save and Run wait for the restart.
  const editorReadOnly = !b || (!doc?.editable && !stale) || !!busyReason
  // A Run's frozen candidate goes into the field as an unsaved draft, exactly like typing it; nothing is saved or run.
  const loadSourceReason = !b ? 'Read-only session: actions are off.' : busyReason || (!doc ? 'Loading…' : editorReadOnly ? shortBlocked(doc.blockedReason) ?? 'The candidate is not editable.' : null)
  const loadSource = (text: string) => {
    if (loadSourceReason) return
    setDraft(text); setExpression(candidateExpression(text)); setAdvanced(!candidateExpression(text)); setMark(null); setEditorTab('hypothesis')
  }
  const paramEditor = canEditParams && paramStudy && frozenValues && values
    ? <FactorParamEditor rows={rows} frozen={frozenValues} value={values} onChange={setEdited} horizons={horizonChoices(paramStudy)} quantiles={quantileChoices(frozenValues.quantiles, idea?.parameterSupport?.groupsSupported?.choices)}
        universe={paramStudy.dataset.universe} groupsReason={groupsUnused(paramStudy) ? uiText('Groups are unused for single-asset temporal Studies.') : null} disabled={!!busyReason} support={idea?.parameterSupport} />
    : undefined
  const draftLine = preview?.actionId === 'session.start' && restartInputs
    ? uiTemplate('Draft carried to the new Session: {0} bytes', [(preview.params as unknown as { sourceBytes?: number }).sourceBytes ?? new Blob([restartInputs.source]).size]) : null
  return <div className="pg idea-workbench">
    <FactorTitle projectId={project.id} name={titleOverride?.name ?? project.name} description={titleOverride?.description ?? project.description ?? ''} backHref={routeHref({ view: 'factors' })}
      bootstrap={b} busy={!!busyReason} onSaved={saved => { setTitleOverride(saved); jobFinished() }} marketData={project.marketData} />
    <WorkbenchShell id="idea" ratio={40} left={<PaneCard label={uiText("Factor idea editor")} tabs={<TabList label={uiText("Idea editor")} tabs={[{ id: 'hypothesis', label: uiText("Factor") }, { id: 'history', label: uiText("History") }]} active={editorTab} onSelect={setEditorTab} />} actions={<ActionRow primary={primary} secondary={secondary} chip={idea?.bound ? undefined : trialChip} quietReason={recoveryShown && !modified} />}>
      <div className="idea-form" data-modified={modified || undefined} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (modified) openVariant(); else if (!reason) void prepare() } }} hidden={editorTab !== 'hypothesis'} role="tabpanel" aria-label={uiText("Factor")}>
        {!idea?.bound && <>
        <div className="idea-question-line"><Icon name="lock" /><p className={expandedQuestion ? 'idea-question is-expanded' : 'idea-question'}>{question}</p><Info label={uiText("About the frozen question")}>{uiText("The original question is frozen at the first attempt. A new question needs a new Project; every trial stays in this history.")}<p>{uiText("Supported requires Core's decision-signal-positive diagnosis and a passed trial-family adjustment. Otherwise valid evidence is Inconclusive. Core has no arbitrary-question refutation protocol; this flow never invents a falsification. Execution or protocol failure means Could not be tested.")}</p><button className="linklike" onClick={() => setNewIdea(true)}>{uiText("Start a new question")}</button></Info><button className="linklike idea-question-expand" onClick={() => setExpandedQuestion(v => !v)} aria-expanded={expandedQuestion}>{expandedQuestion ? uiText("Less") : uiText("Expand question")}</button></div>
        </>}
        {!idea?.bound ? <fieldset disabled={!!busyReason}>
          <label className="afield">{uiText("Staged dataset")}<select aria-label={uiText("Staged dataset")} className="fe-input" value={dataset} onChange={e => { setDataset(e.target.value); setAssets([]); setAccepted(false); analysis.reset(); setError('') }}><option value="">{uiText("Select a complete package")}</option><DatasetOptions datasets={packages?.datasets ?? []} /></select></label>
          {selectedPackage && <><p className="small muted">{selectedPackage.path} · {selectedPackage.adjustment} · {selectedPackage.frequency}</p><fieldset className="idea-assets"><legend>{uiText("Prediction assets")}</legend>{selectedPackage.assets.map(a => <PredictionAssetCheckbox key={a} asset={a} checked={assets.includes(a)} onChange={selected => { setAssets(selected ? [...assets, a] : assets.filter(x => x !== a)); setAccepted(false) }} />)}</fieldset></>}
          <AnalysisParameters {...analysis} inspectReason={inspectReason && uiText(inspectReason)} onInspect={() => void prepare(true)} onChange={v => { analysis.change(v); setAccepted(false); setError('') }}
            groups={{ choices: selectedPackage?.parameterSupport?.groupsSupported?.choices, reason: capabilityReason(selectedPackage?.parameterSupport?.groupsSupported)?.text }} />
          <label className="asecond"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} /><span>{uiText("I am testing whether higher factor values rank higher forward returns for these assets. This is development evidence, not a sealed-holdout confirmation.")}</span></label>
          {packages?.datasets.length === 0 && <div className="apreview"><h3>{uiText("No supported staged data")}</h3><p className="small">{packages.stagingNote}</p><pre className="cmd mono">{packages.stagingCommand}</pre><button className="abtn" onClick={() => void reload()}>{uiText("Refresh staged data")}</button></div>}
          {packages?.unavailable.map(d => <p className="small" key={d.path}>{d.path}: {uiValue(d.reason)}</p>)}
        </fieldset> : <>
          <StudyParams compact study={paramStudy} intake={!latest && project.intake?.study.id === STUDY ? project.intake : undefined}
            request={{ horizon: idea?.request?.horizonPolicy?.primaryForwardBars, assets: idea?.request?.factorPolicy?.predictionAssets }} editor={paramEditor} groupChoices={groupChoices}
            aside={modified ? <><span className="sp-modified" role="status">{uiText('Modified')}</span><button type="button" className="wb-link" onClick={() => setEdited(null)}>{uiText('Reset')}</button></> : undefined} />
          {recoveryReason && <SessionRecovery reason={recoveryReason} actions={!!b} command={enableCommand} onRestart={() => void restart()} busy={!!busyReason} carriesDraft={stale && dirty}
            fresh={!sessionId} blocked={b ? startBlocked(catalog, STUDY) : null} />}
          <section className="idea-source" aria-label={uiText("Candidate editor")}><SectionBar as="h3" icon="doc" micro="CANDIDATE">{uiText("Candidate")}</SectionBar><div className="idea-source-toolbar"><TabList label={uiText("Candidate language")} tabs={[{ id: 'expression', label: uiText("Expression") }, { id: 'python', label: uiText("Python") }]} active={advanced ? 'python' : 'expression'} onSelect={tab => { if (tab === 'python') { setDraft(source); setAdvanced(true) } else { setExpression(candidateExpression(draft)); setAdvanced(false) } }} />{!advanced && <ExpressionHelp />}<span className={`idea-check-chip${checked && checked.kind !== 'passed' ? ` is-${checked.kind}` : ''}`} role="status">{checked ? checkCopy(checked.kind, tr)[0] : source !== doc?.source ? uiText("Unsaved changes") : savedForTrial ? uiText("Needs check") : uiText("Saved")}</span>{(!b || (!doc?.editable && !stale)) && <span className="idea-readonly-label">{STATE_COPY.readOnly}</span>}</div>
            {checked && <CheckIssue verdict={checked} />}
            {advanced ? <CodeField label={uiText("Candidate source")} rows={12} value={draft} onChange={setDraft} readOnly={editorReadOnly} /> : <CodeField label={uiText("Factor expression")} rows={12} value={expression} onChange={setExpression} readOnly={editorReadOnly} />}
            {!advanced && !expression && draft && <p className="small muted">{uiText("This Python candidate has no expression adapter.")}</p>}
          </section>
          {frozen && !repairRead && <label className="idea-trial-note"><input aria-label={uiText("What changes in this trial?")} placeholder={uiText("What changes in this trial?")} value={note} minLength={8} maxLength={500} readOnly={!b || !doc?.editable || !!busyReason} onChange={e => setNote(e.target.value)} /><span className="small muted">{note.length}/500</span></label>}
        </>}
        {idea?.bound && <details className="idea-question-fold"><summary><Icon name="lock" />{uiText("Research question (frozen)")}</summary>
          <p className="idea-question-full">{question}</p>
          <p className="small muted"><button className="linklike" onClick={() => setNewIdea(true)}>{uiText("Start a new question")}</button></p>
          {trialChip && <p className="small muted">{trialChip}</p>}
        </details>}
        {declare && b && <FamilyDeclaration bootstrap={b} projectId={project.id} studyId={STUDY} families={declare} onDeclared={() => { setDeclare(null); void restart() }} />}
        {error && <details open><summary className="sig">{uiText("Action needs attention")}</summary><pre className="cmd small" role="alert">{error}</pre></details>}
      </div>
      {editorTab === 'history' && <div className="idea-history" role="tabpanel" aria-label={uiText("History")}><h2 className="set-title">{runs.length}{uiText(" immutable Runs")}</h2>{runs.length ? <ol>{runs.map((r, i) => <li key={r.id}><button className="linklike" onClick={() => setSelectedRun(r.id)}>{uiText("Trial ")}{runs.length - i} · {uiValue(r.status)}</button><p className="small muted">{r.startedAt}</p><a className="small" href={routeHref({ view: 'run', id: project.id, run: r.id })}>{r.id}</a></li>)}</ol> : <p className="small muted">{uiText("No trials yet.")}</p>}</div>}
    </PaneCard>} right={idea ? <IdeaVerdict onDeclareTrial={latest && sessionId && doc?.editable && !busyReason ? () => { setEditorTab('hypothesis'); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.idea-trial-note input')?.focus()) } : undefined} project={project} idea={idea} study={paramStudy} withheld={withheld} sections={evidence && evidenceRun === shownRun?.id ? <FactorEvidenceSections study={evidence} project={project} /> : undefined} run={shownRun} runs={runs} onSelectRun={setSelectedRun} params={params} job={shownJob} busy={busy} loading={shownRun?.status === 'succeeded' && evidenceRun !== shownRun.id}
      onLoadSource={idea.bound ? loadSource : undefined} loadSourceReason={loadSourceReason && uiText(loadSourceReason)} loadSourceDirty={dirty} /> : <PaneCard label={uiText("Idea verdict")}><p>{uiText("Loading…")}</p></PaneCard>} />
    <Modal open={!!preview} onClose={closePreview} label={uiText("Confirm analysis")} className="adialog">
      {preview && <div className="adialog-body"><header className="adialog-head"><h2>{preview.actionId === 'project.intake' ? uiText("Confirm dataset") : preview.requiresSecondConfirm ? uiText("Confirm trial") : uiText("Confirm dataset")}</h2><p className="small">{idea?.hypothesis}</p></header>
        <div className="adialog-scroll">
          {preview.trial && <TrialNote head={preview.actionId === 'experiment.evaluate'
            ? nextCandidateLabel(preview.trial.n, preview.trial.m)
            : uiTemplate('Effective family trial count if the baseline source is new: {0}', [preview.trial.m])}>
            <p className="small">{preview.actionId === 'experiment.evaluate' ? uiValue(preview.trial.notice) : uiText('Reusing a baseline adds no source. A failed preflight creates no Run.')}</p>
          </TrialNote>}
          {draftLine && <p className="small">{draftLine}</p>}
          {preview.actionId === 'project.intake' && <PreviewWindow result={preview} />}
          <pre className="cmd mono">{preview.display}</pre><p className="small muted">{uiText(preview.writes)}</p>
          {!preview.requiresSecondConfirm && <p className="small">{uiText("Prediction population: ")}{assets.join(', ')} · {horizon}{uiText(" daily bars · decision-signal / forward-return.")}</p>}
          <details><summary>{uiText("Command hash")}</summary><p className="mono small">{preview.commandHash}</p></details>
        </div>
        {preview.requiresSecondConfirm && <div className="adialog-pinned"><label className="asecond"><input type="checkbox" checked={second} onChange={e => setSecond(e.target.checked)} />{uiText(preview.actionId === 'project.intake' ? "I confirm the displayed command, source declarations, prediction population and Project snapshot write." : "I understand this creates immutable evidence and counts the trial.")}</label></div>}
        <footer className="adialog-foot"><ActionRow primary={preview.requiresSecondConfirm && !second ? { label: uiText("Confirm and run"), disabled: true, disabledReason: uiText(preview.actionId === 'project.intake' ? "Acknowledge the exact command and snapshot write before confirming." : "Acknowledge the trial before running.") } : { label: preview.actionId === 'project.intake' ? 'Confirm and bind data' : preview.requiresSecondConfirm ? 'Confirm and run' : 'Confirm and bind data', onClick: () => void launch() }} secondary={[{ label: uiText("Cancel"), onClick: closePreview }]} /></footer>
      </div>}
    </Modal>
    <Modal open={variantOpen} onClose={() => setVariantOpen(false)} label={uiText('Save as new study and run')} className="adialog">
      {variantOpen && b && variantStudy && frozenValues && <FactorVariantDialog b={b} projectId={project.id} study={variantStudy} session={activeSession} changes={changes} taken={projectIds}
        lines={changeLines(rows, frozenValues, changes)} onClose={() => setVariantOpen(false)} onLaunched={launched => void followLaunched(launched)} />}
    </Modal>
    <NewIdeaDialog open={newIdea} onClose={() => setNewIdea(false)} />
  </div>
}
