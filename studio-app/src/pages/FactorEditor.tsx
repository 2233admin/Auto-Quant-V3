import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { type FactorDiagnostics, type ProjectSnapshot } from '../api'
import { useActions, useOptionalActions } from '../actions/ActionsContext'
import { errorCopy } from '../actions/client'
import { getCandidate, isConflict, previewAction, saveCandidate, type CandidateDoc } from '../actions/candidateApi'
import { getIdea, jobError, waitJob, type Idea } from '../actions/ideaApi'
import { AnalysisParameters, analysisError, PreviewWindow, useAnalysisForm } from './AnalysisParameters'
import { PredictionAssetCheckbox } from './PredictionAssetCheckbox'
import { defaultAnalysis, intakeParams, withoutTable, type AnalysisDraft, type StagedTable } from './ideaEditor'
import { confirmIntake, listSources, type IntakePreview } from './intake/intakeApi'
import { declarationFacts } from './DeclaredCrossSectionPanel'
import { routeHref } from '../route'
import { runCandidateCheck } from './candidateCheck'
import { CheckBadge, CheckIssue, checkState, verdictLine, type CheckMark } from './CheckBadge'
import { StudyParams } from './StudyParams'
import { ConfirmActionDialog, validateHypothesis } from '../actions/ConfirmActionDialog'
import { CopyButton } from '../actions/CopyButton'
import { StartSessionDialog } from '../actions/StartSessionDialog'
import { useCatalog, type CatalogLoad } from '../actions/useCatalog'
import type { ActionsBootstrap, CatalogSession } from '../actions/types'
import { SessionRecovery } from './FactorEditorState'
import { CodeField } from '../components/CodeField'
import { Info } from '../components/Info'
import { sessionTrialLabel } from '../components/TrialCounter'
import { num, when } from '../format'
import { ActionRow, FactChips, PaneCard, TabList, type ActionButton, type Fact } from '../components/workbench'
import { Modal } from '../shell/Modal'
import { SPLIT_LABEL, SPLITS } from './factorMath'
import { gatedSplits } from './testGate'
import './factorEdit.css'

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—')
const btnText = (text: string) => <span className="wb-btn-text">{uiValue(text)}</span>
const SAVE_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M3 2h8l2 2v10H3z" />
    <path d="M5 2v4h5V2M5 14v-4h6v4" />
  </svg>
)
const CHECK_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M3 8.5l3.2 3.2L13 4.5" />
  </svg>
)
const OFF_COMMAND = 'aq studio serve --allow-actions'
/** Block texts that describe the saved file only; they cannot apply while the editor holds unsaved changes. */
const STALE_DISK_BLOCK = /does not differ from the leader/i
const HYP_MIN = 8
const HYP_MAX = 500

type Tested = Pick<FactorDiagnostics, 'run' | 'dataset' | 'predictionUniverse' | 'protocol' | 'summary' | 'crossSection' | 'tearSheet' | 'factorOutcome'>

/** The Study-locked inputs as read-only facts (shown under one lock and one "?"). */
export function lockedFacts(study: Tested): Fact[] {
  const { protocol } = study
  const windows = protocol.splits.splits
  const context = protocol.horizons.filter((h) => h !== protocol.primaryHorizon).sort((a, b) => a - b)
  const range = (a: string | null | undefined, b: string | null | undefined) => `${day(a)} → ${day(b)}`
  const direction = study.factorOutcome?.scoreDirection
  return [
    { label: uiText("Study"), value: study.run.studyId, mono: true },
    { label: uiText("Horizon"), value: uiTemplate("{0}-bar{1}", [protocol.primaryHorizon, context.length > 0 ? ` (+${context.join(', ')})` : '']) },
    { label: uiText("Prediction assets"), value: (study.predictionUniverse.predictionAssets ?? []).join(', ') || '—', mono: true },
    { label: uiText("Analysis window"), value: range(study.dataset.timeRange?.start, study.dataset.timeRange?.end) },
    ...declarationFacts(study.crossSection),
    { label: uiText('Evaluation step'), value: uiText('Every bar') },
    { label: uiText('Outcome length'), value: protocol.primaryHorizon === 1 ? uiText('1 bar') : uiTemplate('{0} bars, overlapping', [protocol.primaryHorizon]) },
    { label: uiText('Direction (fixed)'), value: !direction ? uiText('Not published by this Run') : direction === 'higher-factor-predicts-higher-outcome' ? uiText('Higher value, higher outcome') : direction },
    { label: uiText("Dataset"), value: study.dataset.id, mono: true },
    ...gatedSplits(study, SPLITS).map((sp) => ({ label: SPLIT_LABEL[sp], value: range(windows[sp].start, windows[sp].end) })),
  ]
}

type VariantQuestion = { text: string; bound: boolean }
/** The selected Run's audit binding, never another Run's trial note. */
export function variantQuestion(runId: string, idea: Pick<Idea, 'bindings' | 'hypothesis'>): VariantQuestion {
  const bound = idea.bindings.find(binding => binding.runId === runId)
  return { text: bound?.hypothesis ?? idea.hypothesis, bound: !!bound }
}

export function variantDraft(study: Tested, tables: StagedTable[]) {
  const declaration = study.crossSection?.status === 'available' ? study.crossSection.declared : undefined
  const digest = declaration?.table?.sha256
  const table = digest ? tables.find(candidate => candidate.sha256 === digest) : undefined
  const value: AnalysisDraft = {
    ...defaultAnalysis, horizon: study.protocol.primaryHorizon,
    quantiles: study.tearSheet?.quantiles ?? defaultAnalysis.quantiles,
    barsPerYear: study.protocol.periodsPerYear == null ? '' : String(study.protocol.periodsPerYear),
    start: study.dataset.timeRange?.start?.slice(0, 10) ?? '', end: study.dataset.timeRange?.end?.slice(0, 10) ?? '',
    table: table?.path ?? '', universe: declaration?.universe?.name ?? '',
    coverage: declaration?.universe?.coverage ?? 'complete', allowStatic: declaration?.universe?.membership === 'constant-in-window',
    exclude: declaration?.exclude ? [...declaration.exclude] : [], listedDays: declaration?.min_listed_days ?? defaultAnalysis.listedDays,
    tail: declaration?.winsorize_tail_bps ?? 0, groups: declaration?.neutralize?.groups ?? '',
  }
  return { value: digest && !table ? withoutTable(value) : value, missingTable: !!digest && !table }
}

type VariantInputs = { id: string; source: string; question: string; assets: string[] }
/** The wizard preview can inspect a new target. It can also bind an existing pristine Project, so
 * check absence *after* the intake preview; launch rechecks that preview's target fingerprint. */
export async function previewVariant(b: ActionsBootstrap, study: Tested, inputs: VariantInputs, draft: AnalysisDraft, periods: number | null, discovery: boolean, expectedDigest?: string) {
  const { id, source, question, assets } = inputs
  const { dataset, ...params } = intakeParams(source, assets, draft, periods, discovery)
  if (params.crossSection?.table && !expectedDigest) throw new Error(uiText('Load the Core preview to see staged tables.'))
  const result = await previewAction<IntakePreview>(b, 'project.intake', id, { source: dataset, options: {}, name: id, question, ...params })
  const pkg = result.package
  const population = new Set(pkg.assets.map(a => a.symbol))
  if (!('id' in pkg) || pkg.id !== study.dataset.id || !('version' in pkg) || pkg.version !== study.dataset.version
    || ![1, 4].includes(pkg.schemaVersion) || (pkg.frequency ?? pkg.baseInterval) !== '1d'
    || population.size !== study.dataset.universe.length || !study.dataset.universe.every(a => population.has(a))) {
    throw new Error(uiText('Select a daily package with the same dataset id, version and assets as the Run.'))
  }
  if (!discovery && result.table?.sha256 !== (params.crossSection?.table ? expectedDigest : undefined)) {
    throw new Error(uiText('The table digest changed. Reload the table preview and review the declaration.'))
  }
  await previewAction(b, 'project.create', id, { id, name: id, description: question, template: 'ohlcv-factor-lab' })
  return result
}

export async function confirmVariant(b: ActionsBootstrap, preview: IntakePreview) {
  const { jobId } = await confirmIntake(b, preview)
  const job = await waitJob(b, jobId)
  if (job.status !== 'succeeded') throw new Error(jobError(job))
  return `${routeHref({ view: 'factor', id: preview.project })}&idea=1`
}

export function VariantAction({ project, study }: { project: ProjectSnapshot; study: Tested }) {
  const actions = useOptionalActions()
  const [open, setOpen] = useState(false)
  const reason = actions?.state.mode !== 'on' ? uiText('Read-only session: actions are off.')
    : study.crossSection?.status === 'unavailable' || study.crossSection?.status === 'error' ? study.crossSection.reason
    : !study.predictionUniverse.predictionAssets?.length || !study.dataset.timeRange?.start || !study.dataset.timeRange?.end
      ? uiText('This Run did not publish its prediction assets or analysis window.') : null
  const title = uiText('New idea with these parameters')
  return <><button type="button" className="abtn" data-surface="factor-variant" disabled={!!reason} onClick={() => setOpen(true)}>{title}</button>
    {reason && <small className="muted">{reason}</small>}
    {open && actions?.state.mode === 'on' && <Modal open label={title} className="adialog" onClose={() => setOpen(false)}>
      <VariantDialog key={study.run.id} project={project} study={study} b={actions.state.bootstrap} close={() => setOpen(false)} />
    </Modal>}</>
}

function VariantDialog({ project, study, b, close }: { project: ProjectSnapshot; study: Tested; b: ActionsBootstrap; close: () => void }) {
  const [data, setData] = useState<{ question: VariantQuestion; sources: string[] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    Promise.all([getIdea(b, project.id), listSources(b)]).then(([idea, list]) => {
      if (current) setData({ question: variantQuestion(study.run.id, idea), sources: list.sources.filter(s => s.kind === 'dataset-package').map(s => s.path) })
    }).catch(e => { if (current) setError(analysisError(e)) })
    return () => { current = false }
  }, [b, project.id, study.run.id])
  return <div className="adialog-body">
    <header className="adialog-head"><h2>{uiText('New idea with these parameters')}</h2><p>{uiText('Creates a new Project and Study. The source stays unchanged.')}</p></header>
    {data ? <VariantForm project={project} study={study} b={b} {...data} close={close} /> : <>
      <p role={error ? 'alert' : 'status'}>{error || uiText('Loading…')}</p><button className="abtn" onClick={close}>{uiText('Cancel')}</button>
    </>}
  </div>
}

export function VariantForm({ project, study, b, question: initial, sources, close }: {
  project: ProjectSnapshot; study: Tested; b: ActionsBootstrap; question: VariantQuestion; sources: string[]; close: () => void
}) {
  const { go, jobFinished } = useActions()
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const analysis = useAnalysisForm()
  const [id, setId] = useState(''), [source, setSource] = useState('')
  const [question, setQuestion] = useState(initial.text), [assets, setAssets] = useState(study.predictionUniverse.predictionAssets ?? [])
  const [restored, setRestored] = useState(false), [missingTable, setMissingTable] = useState(false)
  const [initialPreview, setInitialPreview] = useState<IntakePreview | null>(null)
  const [tableDigest, setTableDigest] = useState<string>()
  const [preview, setPreview] = useState<IntakePreview | null>(null), [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  // The shared hook checks exclusions against its current draft. Load inventory only
  // after the restored settings, rather than checking the hook's empty initial draft.
  useEffect(() => {
    if (!initialPreview) return
    setInitialPreview(null)
    try { analysis.receive(initialPreview, true) } catch (e) { setError(analysisError(e)) }
  }, [initialPreview, analysis.receive])
  const clearPreview = () => { setPreview(null); setAcknowledged(false); setError('') }
  const reason = busy ? uiText('Working…') : !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || id === project.id ? uiText('Choose a new Project id using lowercase letters, digits and dashes.')
    : !source ? uiText('Select a staged dataset package.') : !assets.length ? uiText('Select the assets this factor will predict.')
    : question.length < 8 || question.length > 500 ? uiText('Write the question you want this Factor to test (8–500 characters).')
    : !analysis.bars.ok ? uiText(analysis.bars.reason) : null
  const review = async (discovery: boolean) => {
    if (reason || !analysis.bars.ok) return
    clearPreview(); setBusy(true)
    try {
      const draft = restored ? analysis.value : variantDraft(study, []).value
      const result = await previewVariant(b, study, { id, source, question, assets }, draft, restored ? analysis.bars.value : study.protocol.periodsPerYear ?? null, discovery, tableDigest)
      if (!restored) {
        const seed = variantDraft(study, result.crossSectionPreview?.tables ?? [])
        setTableDigest(result.crossSectionPreview?.tables.find(t => t.path === seed.value.table)?.sha256)
        analysis.change(seed.value); setMissingTable(seed.missingTable); setRestored(true)
        setInitialPreview(result)
        return
      } else if (discovery && draft.table && result.crossSectionPreview?.tables.some(t => t.path === draft.table && t.sha256 !== tableDigest)) {
        analysis.change(withoutTable(draft)); setTableDigest(undefined)
        throw new Error(uiText('The table digest changed. Reload the table preview and review the declaration.'))
      }
      analysis.receive(result, discovery)
      if (!discovery) setPreview(result)
    } catch (e) { setError(analysisError(e)) }
    finally { setBusy(false) }
  }
  const confirm = async () => {
    if (busy || !preview || !acknowledged) return
    setBusy(true); setError('')
    try {
      const href = await confirmVariant(b, preview)
      jobFinished()
      if (mounted.current) { close(); go(href) }
    } catch (e) { clearPreview(); setError(analysisError(e)) }
    finally { setBusy(false) }
  }
  return <><div className="adialog-scroll idea-form"><fieldset disabled={busy}>
    <label className="afield">{uiText('Project id')}<input autoFocus className="fe-input" value={id} maxLength={64} onChange={e => { setId(e.target.value); clearPreview() }} /></label>
    <label className="afield">{uiText('Original question')}<textarea className="fe-input" value={question} maxLength={500} onChange={e => { setQuestion(e.target.value); clearPreview() }} /></label>
    {!initial.bound && <p className="small muted">{uiText('This Run has no Studio question binding. The text is the current Project question, not a verified Run-time copy.')}</p>}
    <label className="afield">{uiText('Staged dataset')}<select className="fe-input" value={source} onChange={e => { setSource(e.target.value); setRestored(false); setMissingTable(false); analysis.reset(); clearPreview() }}>
      <option value="">{uiText('Select a complete package')}</option>{sources.map(path => <option key={path}>{path}</option>)}</select></label>
    <p className="small muted">{uiTemplate('Choose dataset {0}, version {1}.', [study.dataset.id, study.dataset.version])} <Info label={uiText('About trial families')}>{uiText('Keeping the question, dataset asset list and prediction assets unchanged shares the trial-family budget. Editing the question or either asset list starts a new family.')} {uiText('Matching metadata does not prove identical source bytes.')}</Info></p>
    <fieldset className="idea-assets"><legend>{uiText('Prediction assets')}</legend>{study.dataset.universe.map(a => <PredictionAssetCheckbox key={a} asset={a} checked={assets.includes(a)} onChange={selected => { setAssets(selected ? [...assets, a] : assets.filter(x => x !== a)); clearPreview() }} />)}</fieldset>
    {!restored && <><FactChips label={uiText('Parameters fixed by the Study')} compact={false} locked facts={[...lockedFacts(study),
        { label: uiText('Groups'), value: study.tearSheet?.quantiles ?? uiText('Not published by this Run') },
        { label: uiText('Bars per year'), value: study.protocol.periodsPerYear === undefined ? uiText('Not published by this Run') : study.protocol.periodsPerYear ?? uiText('Not declared') },
      ]} /></>}
    {missingTable && <p role="status">{uiText('No staged table matches the frozen digest. Only table-backed choices were cleared; the window, one-price rule and winsorization were retained.')}</p>}
    {restored && <><AnalysisParameters {...analysis} inspectReason={reason} onInspect={() => void review(true)} onChange={v => {
      if (v.table !== analysis.value.table) {
        setTableDigest(analysis.inventory?.tables.find(t => t.path === v.table)?.sha256)
        setMissingTable(false)
      }
      analysis.change(v); clearPreview()
    }} />
      {study.tearSheet?.quantiles == null && <p>{uiText('This Run did not publish a group count. Review the form default before confirming.')}</p>}
      {study.protocol.periodsPerYear === undefined && <p>{uiText('This Run did not publish bars per year. The new form leaves it undeclared.')}</p>}</>}
    {preview && <section className="apreview"><h3>{uiText('Confirm dataset')}</h3><PreviewWindow result={preview} /><pre className="cmd mono" translate="no">{preview.display}</pre>
      <p>{uiText(preview.writes)}</p><details><summary>{uiText('Request and dataset package')}</summary><pre className="cmd small">{JSON.stringify({ request: preview.request, package: preview.package }, null, 2)}</pre></details>
      <label className="asecond"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />{uiText('I confirm the displayed command, source declarations, prediction population and Project snapshot write.')}</label></section>}
    {error && <p role="alert" className="sig small">{error}</p>}
  </fieldset></div>
  <footer className="adialog-foot"><button type="button" className="abtn" onClick={close} disabled={busy}>{uiText('Cancel')}</button>
    <button type="button" className="abtn abtn--primary" disabled={!!reason || (!!preview && !acknowledged)} onClick={() => preview ? void confirm() : void review(!restored)}>
      {preview ? uiText('Confirm and bind dataset') : restored ? uiText('Preview intake command') : uiText('Review staged package')}</button>
    {reason && <small>{reason}</small>}</footer></>
}

/** "Blocked: Session session-2026... candidate does not differ from the leader" -> "Blocked: candidate does not differ from the leader". The id stays in the tooltip and behind Details. */
const shortBlock = (text: string) => text.replace(/(Session )\S+ /, '')

/** A line of text that never wraps: the full text sits in the tooltip, and "more" opens it in place. */
function OneLine({ kind, children, text, action }: { kind?: 'error' | 'ok' | 'info'; children?: ReactNode; text: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [text])
  return (
    <div className={`fe-line${open ? ' is-open' : ''}${kind === 'error' ? ' is-error' : ''}`}>
      <p className="fe-line-t small" title={uiText(text)} role={kind === 'error' ? 'alert' : undefined}>{children ?? uiText(text)}</p>
      {action}
      {text.length > 52 && (
        <button type="button" className="linklike fe-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? uiText("less") : uiText("more")}</button>
      )}
    </div>
  )
}

/** This Session's past trials, read-only, from the Project snapshot. `valueLabel` names the Session objective column. */
function History({ project, sessionId, valueLabel }: { project: ProjectSnapshot; sessionId: string | null; valueLabel: string }) {
  const row = project.sessions.find((s) => (s.session?.id ?? s.id) === sessionId)
  const experiments = [...(row?.experiments ?? [])].sort((a, b) => b.sequence - a.sequence)
  const trials = [...(row?.decisionMatrix?.trials ?? [])].sort((a, b) => b.sequence - a.sequence)
  if (!row) return <p className="small muted fe-pad">{uiText("No Session on this Study yet.")}</p>
  if (experiments.length === 0 && trials.length === 0) return <p className="small muted fe-pad">{uiText("This Session has no completed trials yet.")}</p>
  return (
    <div className="fe-hist" role="region" aria-label={uiText("Session trial history")} tabIndex={0}>
      <table className="tbl fe-hist-t">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{uiText("Verdict")}</th>
            <th scope="col" className="r">{valueLabel}</th>
            <th scope="col">{experiments.length > 0 ? uiText("Time (UTC)") : uiText("Role")}</th>
          </tr>
        </thead>
        <tbody>
          {experiments.length > 0
            ? experiments.map((e) => (
                <tr key={e.id} title={e.hypothesis}>
                  <td className="mono">{e.sequence}</td>
                  <td>{uiValue(e.verdict)}</td>
                  <td className="r mono">{num(e.candidateValue, 4)}</td>
                  <td className="mono">{when(e.completedAt)}</td>
                </tr>
              ))
            : trials.map((t) => (
                <tr key={`${t.role}-${t.sequence}-${t.runId}`} title={t.hypothesis}>
                  <td className="mono">{t.sequence}</td>
                  <td>{uiValue(t.verdict)}</td>
                  <td className="r mono">{num(t.primaryValue, 4)}</td>
                  <td>{uiValue(t.role)}</td>
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  )
}

export type Load =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; doc: CandidateDoc }
  | { state: 'error'; message: string }

type Note = { kind: 'ok' | 'error' | 'info'; text: string } | null

/** The left card of the Factor workbench. */
export function FactorEditor({ project, study }: { project: ProjectSnapshot; study: Tested }) {
  return <SessionCandidateEditor project={project} studyId={study.run.studyId} study={study} />
}

/** Labels a page sets on the shared editor; each defaults to the Factor workbench's own label. */
export type EditorCopy = { run?: string; value?: string; placeholder?: string; confirmTitle?: string }
/** A Session blocked because its authority went stale; Core can start a fresh Session beside it. */
const STALE_SESSION = /\bis stale\b/

/** The Study's Session that takes the candidate. After a restart the stale Session stays active beside the fresh one; recovery prefers the fresh one. */
export function pickSession(own: CatalogSession[], recover: boolean): CatalogSession | null {
  return own.find((s) => s.available) ?? (recover ? own.find((s) => !STALE_SESSION.test(s.blockedBy ?? '')) : undefined) ?? own[0] ?? null
}

/** The engine's stale reason for the picked Session, from the catalog block or the candidate read; null when it is not stale. */
export function staleReasonOf(picked: CatalogSession | null, doc: Pick<CandidateDoc, 'editable' | 'blockedReason'> | null): string | null {
  return [picked && !picked.available ? picked.blockedBy : null, doc && !doc.editable ? doc.blockedReason : null].find((r): r is string => !!r && STALE_SESSION.test(r)) ?? null
}

/**
 * The candidate editor of one Study's Session: edit, Save, Check, then the counted evaluation behind a preview and a
 * second confirmation. `study` adds the Factor parameter panel; `recover` offers Restart for a stale Session.
 */
export function SessionCandidateEditor({ project, studyId, study, recover = false, copy }: { project: ProjectSnapshot; studyId: string; study?: Tested; recover?: boolean; copy?: EditorCopy }) {
  const { state } = useActions()
  const catalog = useCatalog(project.id)

  // Which Session takes the candidate: an active Session of this Study, as the server's catalog lists it.
  const studyOf = useMemo(() => new Map(project.sessions.map((s) => [s.session?.id ?? s.id, s.session?.studyId ?? s.studyId])), [project.sessions])
  const sessions = catalog.state === 'ready' ? catalog.target.sessions : []
  const own = sessions.filter((s) => studyOf.get(s.session) === studyId)
  const picked = pickSession(own, recover)
  const sessionId = picked?.session ?? null
  // With actions off the catalog is unavailable; a read-only look still needs a Session id from the snapshot.
  const readOnlySession = state.mode === 'off' ? project.sessions.find((s) => (s.session?.studyId ?? s.studyId) === studyId) : undefined
  const loadSession = sessionId ?? (readOnlySession ? readOnlySession.session?.id ?? readOnlySession.id ?? null : null)
  return <CandidateEditor key={JSON.stringify([project.id, studyId, loadSession])} project={project} studyId={studyId} study={study} catalog={catalog} picked={picked} loadSession={loadSession} recover={recover} copy={copy} />
}

/**
 * Why the editor's Run is unavailable, or null; `retry` offers a catalogue reload. Whether the saved candidate is a new
 * trial is the catalogue's evaluate entry for the picked Session: Core marks it unavailable while the candidate's source
 * hash equals the leader's ("does not differ from the leader"), which an unsaved edit lifts because Run saves first.
 */
export function editorRunReason({ mode, catalog, activeJob, staleReason, picked, dirty, load, conflict, hypProblem, phase }: {
  mode: 'off' | 'loading' | 'on'; catalog: Pick<CatalogLoad, 'state'> & { title?: string; detail?: string }; activeJob: string | null
  staleReason: string | null; picked: CatalogSession | null; dirty: boolean; load: Load; conflict: boolean; hypProblem: string | null
  phase: 'idle' | 'saving' | 'checking'
}): { reason: string | null; retry: boolean } {
  if (mode === 'off') return { reason: null, retry: false }
  if (mode === 'loading' || catalog.state === 'loading') return { reason: 'Checking what can run…', retry: false }
  if (catalog.state === 'error') return { reason: `${catalog.title} ${catalog.detail}`, retry: true }
  const reason = activeJob ? `Blocked: job ${activeJob} is already running in this Project.`
    : staleReason ? 'Restart the session to save or run.'
    : picked && !picked.available && !(dirty && STALE_DISK_BLOCK.test(picked.blockedBy ?? '')) ? picked.blockedBy ?? 'Blocked: this Session cannot take a candidate right now.'
    : load.state === 'loading' ? 'Loading…'
    : load.state === 'error' ? `Could not read the candidate: ${load.message}`
    : load.state === 'ready' && !load.doc.editable ? load.doc.blockedReason ?? 'Blocked: the candidate is not editable.'
    : conflict ? 'Resolve the save conflict above first.'
    : hypProblem ? hypProblem
    : phase === 'saving' ? 'Saving the candidate…'
    : phase === 'checking' ? 'Checking the candidate…'
    : null
  return { reason, retry: false }
}

/**
 * Why Start session is unavailable, or null: a job running in this Project (the catalogue's, or the one this page
 * launched and is still following), or the catalogue's own block for the Study.
 */
export function startSessionReason(activeJob: string | null, runningJob: string | null, entry: { available: boolean; blockedBy?: string | null } | undefined): string | null {
  const job = activeJob ?? runningJob
  if (job) return uiTemplate('Blocked: job {0} is already running in this Project.', [job])
  if (!entry) return 'Blocked: the server does not offer Start session for this Study.'
  return entry.available ? null : entry.blockedBy ?? 'Blocked: this Study cannot start a Session.'
}

/**
 * The field after the candidate file is read again. A finished job re-reads it: edits typed since the field last matched
 * the file (`synced`) survive, and `changed` says the file itself moved under them, which raises the save conflict.
 * The first read and Reload from disk (`discard`) take the file.
 */
export function reloadDraft({ typed, synced, file, discard }: { typed: string; synced: string | null; file: string; discard: boolean }): { draft: string; kept: boolean; changed: boolean } {
  const kept = !discard && synced !== null && typed !== synced && typed !== file
  return { draft: kept ? typed : file, kept, changed: kept && file !== synced }
}

function CandidateEditor({ project, studyId, study, catalog, picked, loadSession, recover, copy }: {
  project: ProjectSnapshot
  studyId: string
  study?: Tested
  catalog: CatalogLoad & { reload: () => void }
  picked: CatalogSession | null
  loadSession: string | null
  recover: boolean
  copy?: EditorCopy
}) {
  const { state, setActiveJobId, activeJobId, jobRunning, version } = useActions()
  const sessionId = picked?.session ?? null
  const bootstrap = state.mode === 'on' ? state.bootstrap : null

  const [load, setLoad] = useState<Load>({ state: 'idle' })
  const [draft, setDraft] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hypothesis, setHypothesis] = useState('')
  const [touched, setTouched] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'saving' | 'checking'>('idle')
  const [note, setNote] = useState<Note>(null)
  const [conflict, setConflict] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [startOpen, setStartOpen] = useState(false)
  const [restartOpen, setRestartOpen] = useState(false)
  const [mark, setMark] = useState<CheckMark | null>(null)
  const language = useLanguage()
  const hypRef = useRef<HTMLTextAreaElement>(null)
  const ids = { hyp: useId(), hypNote: useId() }
  // The field's text as last rendered, the file text it last matched (loaded or saved), and a pending Reload from disk.
  const typed = useRef(draft)
  typed.current = draft
  const synced = useRef<string | null>(null)
  const discard = useRef(false)

  const wantsLoad = state.mode === 'off' ? !!loadSession : state.mode === 'on' && !!sessionId
  useEffect(() => {
    if (!wantsLoad || !loadSession) {
      setLoad({ state: 'idle' })
      return
    }
    const controller = new AbortController()
    setLoad((prev) => (prev.state === 'ready' ? prev : { state: 'loading' }))
    getCandidate(project.id, loadSession, controller.signal)
      .then((doc) => {
        // A finished job re-reads the file; unsaved edits stay in the field (the Session itself changing remounts the editor).
        const next = reloadDraft({ typed: typed.current, synced: synced.current, file: doc.source, discard: discard.current })
        discard.current = false
        synced.current = doc.source
        setLoad({ state: 'ready', doc })
        if (!next.kept) setDraft(next.draft)
        setConflict((was) => next.kept && (was || next.changed))
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        discard.current = false
        setLoad({ state: 'error', message: reason instanceof Error ? reason.message : String(reason) })
      })
    return () => controller.abort()
  }, [wantsLoad, loadSession, project.id, reloadNonce, version])

  const doc = load.state === 'ready' ? load.doc : null
  const dirty = !!doc && draft !== doc.source
  const editable = !!doc && doc.editable && state.mode === 'on' && !!sessionId
  // Recovery: the engine's stale reason, shown once beside Restart; the field stays typeable so Restart can carry the draft.
  const staleReason = recover && state.mode === 'on' ? staleReasonOf(picked, doc) : null
  const typing = editable || (!!staleReason && !!doc)
  const hypProblem = validateHypothesis(hypothesis, HYP_MIN, HYP_MAX)
  const showHypProblem = touched && hypProblem
  const activeJob = catalog.state === 'ready' ? catalog.target.activeJob : null
  const busy = phase !== 'idle' || !!activeJob || jobRunning

  /** Saves `draft`; resolves to the sha256 of the file it wrote, or null when nothing was saved. */
  const save = useCallback(async (): Promise<string | null> => {
    if (!bootstrap || !doc || !sessionId) return null
    setPhase('saving')
    setNote(null)
    try {
      const result = await saveCandidate(bootstrap, project.id, { session: sessionId, source: draft, baseSha256: doc.sha256 })
      const sha256 = result.sha256 ?? doc.sha256
      synced.current = draft
      setLoad({ state: 'ready', doc: { ...doc, source: draft, sha256, bytes: result.bytes ?? new Blob([draft]).size } })
      setNote({ kind: 'ok', text: uiText("Saved to the Session candidate file.") })
      return sha256
    } catch (reason) {
      if (isConflict(reason)) {
        setConflict(true)
        setNote(null)
      } else {
        const copy = errorCopy(reason, 'save the candidate')
        setNote({ kind: 'error', text: `${copy.title} ${copy.detail}` })
      }
      return null
    } finally {
      setPhase('idle')
    }
  }, [bootstrap, doc, sessionId, project.id, draft])

  /**
   * Checks the Session's candidate file, which the editor believes holds `draft` with sha256 `expected` (just saved, or
   * loaded and unedited). The check reads whatever is on disk, so the verdict is recorded against `draft` only when the
   * file still has that sha256 afterwards; otherwise the conflict state is raised and no verdict is shown.
   */
  const check = useCallback(async (expected: string): Promise<boolean> => {
    if (!bootstrap || !sessionId) return false
    setPhase('checking')
    setNote({ kind: 'info', text: uiText("Checking the candidate…") })
    const tr = (en: string, zh: string) => translate(language, en, zh)
    try {
      const { verdict, sameFile } = await runCandidateCheck(bootstrap, project.id, sessionId, expected)
      if (!sameFile) {
        setMark(null)
        setConflict(true)
        setNote({ kind: 'error', text: tr('The candidate file on disk is not the text in the field, so this check is not shown as its verdict.', '磁盘上的候选文件与编辑框中的文本不一致，因此这次检查不作为它的结论显示。') })
        return false
      }
      setMark({ source: draft, verdict })
      setNote({ kind: verdict.kind === 'passed' ? 'ok' : 'error', text: verdictLine(verdict, tr) })
      return verdict.kind === 'passed'
    } catch (reason) {
      const copy = errorCopy(reason, 'check the candidate')
      setNote({ kind: 'error', text: `${copy.title} ${copy.detail}` })
      return false
    } finally {
      setPhase('idle')
    }
  }, [bootstrap, sessionId, project.id, draft, language])

  /** Save alone: the catalogue's candidate-vs-leader block describes the file on disk, so it is read again after the write. */
  const saveAndReload = async () => {
    if (await save()) catalog.reload()
  }

  /** The sha256 of the file the check should find: the one just saved, or the loaded one when nothing was edited. */
  const saveForCheck = async (): Promise<string | null> => (dirty ? save() : doc?.sha256 ?? null)

  const checkAfterSave = async () => {
    if (conflict) return
    const expected = await saveForCheck()
    if (!expected) return
    await check(expected)
    catalog.reload()
  }

  const runAnalysis = async () => {
    if (hypProblem) {
      setTouched(true)
      hypRef.current?.focus()
      return
    }
    const expected = await saveForCheck()
    if (!expected) return
    // The catalog's candidate-vs-leader block describes the file on disk; the server re-evaluates it in the check preview below.
    if (!(await check(expected))) {
      catalog.reload()
      return
    }
    catalog.reload()
    setConfirmOpen(true)
  }

  // ---- why the primary action is unavailable, written beside it ----
  const { reason, retry } = editorRunReason({ mode: state.mode, catalog, activeJob, staleReason, picked, dirty, load, conflict, hypProblem, phase })

  const noSession = state.mode === 'on' && catalog.state === 'ready' && !picked
  const startEntry = catalog.state === 'ready' ? catalog.start?.studies?.find((x) => x.study === studyId) : undefined
  const startBlock = startSessionReason(activeJob, jobRunning ? activeJobId : null, startEntry)
  const canStart = noSession && startBlock === null

  const [tab, setTab] = useState<'candidate' | 'history'>('candidate')
  const [expanded, setExpanded] = useState(false)
  const integrity = project.sessions.find((x) => (x.session?.id ?? x.id) === (sessionId ?? loadSession))?.selectionIntegrity
  const mainReason = noSession ? startBlock : reason
  const on = state.mode === 'on'
  const checked = checkState(mark, draft, phase === 'checking')
  const canRun = on && !noSession && reason === null && !busy
  /** Ctrl+Enter (or Cmd+Enter) in the hypothesis or the editor starts the same flow as Run analysis, when that button is enabled. */
  const runShortcut = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    event.stopPropagation()
    if (canRun) void runAnalysis()
  }
  const hypoVisible = on && !noSession

  /** An enabled button, or one disabled WITH its reason (the kit's ActionButton contract). */
  const button = (label: ReactNode, onClick: () => void, blocked: string | null, title?: string, ariaLabel?: string): ActionButton =>
    blocked === null
      ? { label, onClick, title, ariaLabel }
      : { label, title, ariaLabel, disabled: true, disabledReason: shortBlock(blocked), ...(shortBlock(blocked) !== blocked ? { reasonTitle: blocked } : {}) }
  const primary: ActionButton = {
    ...button(
      noSession ? 'Start session' : phase === 'saving' ? 'Saving…' : phase === 'checking' ? 'Checking…' : copy?.run ?? 'Run analysis',
      () => (noSession ? setStartOpen(true) : void runAnalysis()),
      (noSession ? !canStart : reason !== null || busy) ? mainReason ?? 'A job is already running in this Project.' : null,
    ),
    // Run analysis saves and checks the candidate before its dialog opens, so only Start session is a plain opener.
    ...(noSession ? { surface: 'start-session' } : {}),
  }
  const saveReason = staleReason
    ? 'Restart the session to save or run.'
    : !editable
    ? 'Nothing to save: the candidate is read-only.'
    : !dirty
      ? 'Nothing to save: there are no unsaved changes.'
      : conflict
        ? 'Resolve the save conflict first.'
        : busy
          ? 'Wait for the current step to finish.'
          : null
  const checkReason = staleReason ? 'Restart the session to save or run.' : !editable ? 'Nothing to check: the candidate is read-only.' : conflict ? 'Resolve the save conflict first.' : busy ? 'Wait for the current step to finish.' : null
  const secondary: ActionButton[] = [
    button(<>{SAVE_ICON}{btnText('Save')}</>, () => void saveAndReload(), saveReason, 'Save the candidate', 'Save'),
    button(<>{CHECK_ICON}{btnText('Check')}</>, () => void checkAfterSave(), checkReason, dirty ? 'Check saves your edits first, then checks the saved file.' : 'Check the saved candidate', 'Check'),
    ...(retry && !noSession ? [button('Retry', catalog.reload, null)] : []),
    ...(!noSession && activeJob && activeJobId !== activeJob ? [button('Progress', () => setActiveJobId(activeJob), null, 'Show the progress of the running job')] : []),
  ]

  return (
    <>
      <PaneCard
        label={uiText("Candidate editor")}
        flush
        tabs={
          <TabList
            label={uiText("Candidate pane")}
            tabs={[
              { id: 'candidate', label: uiText("Candidate") },
              { id: 'history', label: uiText("History") },
            ]}
            active={tab}
            onSelect={setTab}
          />
        }
        actions={
          on ? (
            <ActionRow
              primary={primary}
              secondary={noSession ? [] : secondary}
            />
          ) : undefined
        }
        status={
          <>
            {state.mode === 'off' && (
              <OneLine text={uiText('Read-only. Actions are off. Start Studio with --allow-actions to edit and run from this page.')} action={<CopyButton text={OFF_COMMAND} label={uiText("Copy command")} />} />
            )}
            {noSession && <OneLine text={`No active Session on Study ${studyId}. A Session holds the one candidate you edit; starting one opens a trial family.`} />}
            {note && <OneLine kind={note.kind} text={note.text} />}
          </>
        }
      >
        <div className="fe" onKeyDown={(e) => { if (e.key === 'Escape' && expanded) setExpanded(false) }}>
          <div className={`fe-scroll${expanded ? ' is-expanded' : ''}`} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === 'history' ? (
              <History project={project} sessionId={sessionId ?? loadSession} valueLabel={copy?.value ?? uiText("Validation IC")} />
            ) : (
              <>
                {staleReason && !expanded && (
                  <SessionRecovery reason={staleReason} actions={on} command={OFF_COMMAND} onRestart={() => setRestartOpen(true)} busy={busy} carriesDraft={dirty} />
                )}
                {hypoVisible && !expanded && (
                  <div className="fe-hypo">
                    <div className="fe-hypo-head">
                      <label className="fe-h" htmlFor={ids.hyp}>{uiText("What are you testing?")}</label>
                      <span id={ids.hypNote} className={`fe-count small ${showHypProblem ? 'sig' : 'faint'}`} aria-live="polite">
                        {hypothesis.length} / {HYP_MAX}
                      </span>
                    </div>
                    <textarea
                      id={ids.hyp}
                      ref={hypRef}
                      className="fe-input fe-hypo-t"
                      rows={2}
                      value={hypothesis}
                      maxLength={HYP_MAX + 50}
                      placeholder={copy?.placeholder ?? uiText("A 20-bar lookback ranks next-bar returns better than 10-bar")}
                      title={showHypProblem ? hypProblem ?? undefined : uiTemplate("{0} to {1} characters. Ctrl+Enter runs the analysis.", [HYP_MIN, HYP_MAX])}
                      aria-invalid={showHypProblem ? true : undefined}
                      aria-describedby={ids.hypNote}
                      onChange={(event) => setHypothesis(event.target.value)}
                      onBlur={() => setTouched(true)}
                      onKeyDown={runShortcut}
                    />
                  </div>
                )}

                {!expanded && study && (
                <StudyParams
                  study={study}
                  aside={
                    loadSession ? (
                      <span className="fe-trial-chip">{sessionTrialLabel(integrity)}</span>
                    ) : undefined
                  }
                  footer={
                    <><VariantAction key={study.run.id} project={project} study={study} />{(sessionId ?? loadSession) && (
                      <p className="fe-sid small">
                        <span className="muted">{uiText("Session")}</span> <span className="mono" translate="no">{sessionId ?? loadSession}</span>{' '}
                        <CopyButton text={sessionId ?? loadSession ?? ''} label={uiText("Copy id")} />
                      </p>
                    )}</>
                  }
                />
                )}
                {!expanded && !study && (sessionId ?? loadSession) && (
                  <p className="fe-sid small">
                    <span className="fe-trial-chip">{sessionTrialLabel(integrity)}</span>{' '}
                    <span className="muted">{uiText("Study")}</span> <span className="mono" translate="no">{studyId}</span>{' · '}
                    <span className="muted">{uiText("Session")}</span> <span className="mono" translate="no">{sessionId ?? loadSession}</span>{' '}
                    <CopyButton text={sessionId ?? loadSession ?? ''} label={uiText("Copy id")} />
                  </p>
                )}

                <section className="fe-cand" aria-labelledby="fe-cand">
                  <div className="fe-cand-head">
                    <h2 className="fe-h" id="fe-cand">{uiText("Candidate factor")}</h2>
                    {doc && typing && <span className={`fe-chip${dirty ? ' is-dirty' : ''}`} role="status">{dirty ? uiText("Unsaved changes") : uiText("Saved")}</span>}
                    {doc && editable && <CheckBadge state={checked} />}
                    {doc && typing && dirty && (
                      <button type="button" className="abtn abtn--quiet fe-reset" onClick={() => { setDraft(doc.source); setConflict(false) }}>{uiText("Reset to saved")}</button>
                    )}
                    {doc && (
                      <button type="button" className="linklike fe-expand" aria-pressed={expanded} title={expanded ? uiText("Show the hypothesis and Study facts again (Esc)") : uiText("Give the editor the whole card")} onClick={() => setExpanded((v) => !v)}>
                        {expanded ? uiText("Collapse") : uiText("Expand")}
                      </button>
                    )}
                    {doc && (
                      <span className="fe-meta small faint" title={uiTemplate("{0} · {1} bytes · {2}", [doc.path, doc.bytes.toLocaleString('en-US'), doc.sha256.slice(0, 12)])}>
                        <span className="mono" translate="no">{doc.path}</span> · {doc.bytes.toLocaleString('en-US')}{uiText(" bytes")}</span>
                    )}
                  </div>

                  {doc && editable && mark && (checked === 'failed' || checked === 'not-run') && <CheckIssue verdict={mark.verdict} />}

                  {conflict && (
                    <div className="fe-conflict" role="alert">
                      <p className="small">
                        <strong>{uiText("The candidate file changed on disk")}</strong>{uiText(" after you opened it, so Studio did not overwrite it. Your edits are still in the field.")}</p>
                      <div className="fe-row">
                        <button type="button" className="abtn" onClick={() => { discard.current = true; setReloadNonce((n) => n + 1) }} title={uiText("Reload discards your edits.")}>{uiText("Reload from disk")}</button>
                        <CopyButton text={draft} label={uiText("Copy my edits")} />
                      </div>
                    </div>
                  )}

                  {doc ? (
                    <div className="fe-code" onKeyDownCapture={runShortcut}>
                      <CodeField rows={9} label={uiText("Candidate source")} value={draft} onChange={setDraft} readOnly={!typing} />
                    </div>
                  ) : load.state === 'loading' ? (
                    <p className="small muted">{uiText("Loading…")}</p>
                  ) : load.state === 'error' ? (
                    <p className="small sig" role="alert">{uiText("Could not read the candidate: ")}{load.message}</p>
                  ) : (
                    <p className="small muted">{uiText("The candidate source of this Run is not published to the browser. ")}{state.mode === 'off' ? uiText("It appears here once a Session exists and the server can read it.") : uiText("Start a Session to see and edit it here.")}
                    </p>
                  )}
                </section>
              </>
            )}
          </div>

        </div>
      </PaneCard>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} label={copy?.confirmTitle ?? uiText("Confirm Run analysis")} className="adialog">
        {catalog.state === 'ready' && bootstrap && picked && (
          <ConfirmActionDialog
            project={project}
            bootstrap={bootstrap}
            action={catalog.action}
            sessions={[picked]}
            preferred={picked.session}
            fixedHypothesis={hypothesis}
            title={copy?.confirmTitle}
            onClose={() => setConfirmOpen(false)}
            onLaunched={(jobId) => {
              setConfirmOpen(false)
              setActiveJobId(jobId)
            }}
          />
        )}
      </Modal>
      <Modal open={startOpen} onClose={() => setStartOpen(false)} label={uiText("Confirm Start session")} className="adialog">
        {bootstrap && (
          <StartSessionDialog
            project={project}
            bootstrap={bootstrap}
            studyId={studyId}
            onClose={() => setStartOpen(false)}
            onLaunched={(jobId) => {
              setStartOpen(false)
              setActiveJobId(jobId)
            }}
          />
        )}
      </Modal>
      {recover && (
        <Modal open={restartOpen} onClose={() => setRestartOpen(false)} label={uiText("Restart session")} className="adialog">
          {restartOpen && bootstrap && (
            <StartSessionDialog
              project={project}
              bootstrap={bootstrap}
              studyId={studyId}
              draft={staleReason && dirty && doc && sessionId ? { restartFrom: sessionId, baseSha256: doc.sha256, source: draft } : undefined}
              onClose={() => setRestartOpen(false)}
              onLaunched={(jobId) => {
                setRestartOpen(false)
                setActiveJobId(jobId)
              }}
            />
          )}
        </Modal>
      )}
    </>
  )
}
