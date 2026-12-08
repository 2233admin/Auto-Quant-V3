import { Select } from '../components/ui'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { DeclaredCrossSectionPanel, OverlapReport, RunBuildStrategy } from './DeclaredCrossSectionPanel'
import { measuredStageText, StagePipeline } from '../actions/StagePipeline'
import { lockedFacts, VariantAction } from './FactorEditor'
import { useState, type ReactNode } from 'react'
import { printAction } from '../components/PrintAction'
import type { FactorDiagnostics, ProjectSnapshot, RunRow } from '../api'
import { jobError, type Idea, type IdeaBinding } from '../actions/ideaApi'
import { isTerminal, type Job } from '../actions/types'
import { ActionRow, MetricGrid, PaneCard, RunTools, StatusLine, type LockedParam } from '../components/workbench'
import { Verdict } from '../components/Verdict'
import { RunParametersDialog } from './RunParametersDialog'
import { routeHref } from '../route'
import { testVisible, TEST_HIDDEN_NOTE } from './testGate'
import { coreGroups } from './FactorWorkbench'
import { FactorHero, spreadGroups } from './GroupReturn'
import { signedNumber } from '../design/signConvention'
import { FactorComparisons } from './FactorComparisons'
import { readingOrder } from '../metrics/catalogue'
import { FactorValuesCard } from './FactorValues'
import { TearGroupStats } from './TearGroupStats'
import { AuditWithheld, type WithheldAudit } from './AuditWithheld'
import { pageHandoff, useHandoff } from './assistant/openaliceLink'

export type IdeaVerdictState = 'Supported' | 'Inconclusive' | 'Could not be tested'

/** Translate an existing Core diagnosis, never statistical thresholds or portfolio admission. */
export function ideaVerdict(study: FactorDiagnostics | null, adjustmentPass: boolean | null | undefined): IdeaVerdictState {
  const q = study?.factorQualification
  if (!q?.available || !q.diagnosis || q.claim?.claim !== 'decision-signal' || q.claim.outcome !== 'forward-return') return 'Could not be tested'
  // The current Judge has no falsification protocol for a caller's prose.
  return q.diagnosis.stage === 'decision-signal-positive' && adjustmentPass === true ? 'Supported' : 'Inconclusive'
}

/** A compact selection of the existing validation tiles; no new numerical calculations. */
export function ideaMetricGroups(study: FactorDiagnostics, project: ProjectSnapshot) {
  const labels = ['Mean rank IC', 'HAC t', 'HAC p', 'Hit rate', 'Rank IC IR', 'Observations']
  return [
    ...coreGroups({ study, project, validation: study.summary.validation, testAudit: undefined, testVisible: false, defs: study.protocol.semantics })
      .map(g => ({ ...g, tiles: g.tiles.filter(t => labels.map(uiText).includes(t.label)) })),
    ...(study.quantileEvidence.status === 'available' ? spreadGroups(study, false) : []),
  ]
}

export function IdeaVerdict({ project, idea, study, run, job, busy, onDeclareTrial, runs = run ? [run] : [], onSelectRun, params = [], loading: evidenceLoading = false, sections, withheld = null, onLoadSource, loadSourceReason = null, loadSourceDirty = false }: { project: ProjectSnapshot; idea: Idea; study: FactorDiagnostics | null; run: RunRow | null; job: Job | null; busy: string; onDeclareTrial?: () => void; runs?: RunRow[]; onSelectRun?: (id: string) => void; params?: LockedParam[]; loading?: boolean; /** The shown Run's full report, rendered under the headline figures. */ sections?: ReactNode; /** Core withholds the shown Run's explorer with its audit: the withheld line replaces the answer. */ withheld?: WithheldAudit | null
  /** Puts the shown Run's frozen candidate into the editor as an unsaved draft; `loadSourceReason` is why it cannot now. */ onLoadSource?: (source: string) => void; loadSourceReason?: string | null
  /** The editor holds unsaved edits: loading asks for a second click before replacing them. */ loadSourceDirty?: boolean }) {
  const [parameters, setParameters] = useState(false)
  const handoff = useHandoff()
  const studyId = run?.studyId ?? project.library?.factor?.studyId ?? null
  const sessions = project.sessions.filter(s => (s.session?.studyId ?? s.studyId) === run?.studyId)
  const integrity = sessions[0]?.selectionIntegrity
  // Session adjustment describes its leader, which may differ from this candidate Run.
  const boundEvidence = idea.evidence?.runId === run?.id ? idea.evidence : null
  const adjustment = boundEvidence?.selectionAdjustment
  const family = boundEvidence?.researchFamily
  const count = family?.totalExecutions ?? integrity?.researchFamily?.totalExecutions ?? project.runs.filter(r => r.studyId === 'ohlcv-factor-quality').length
  const failedJob = job && isTerminal(job.status) && job.status !== 'succeeded' && ['session.start', 'session.check', 'experiment.evaluate', 'factor.variant'].includes(job.actionId)
  const failedRun = run && run.status !== 'succeeded'
  const binding: IdeaBinding = idea.bindings.find(b => b.runId === run?.id && !!run) ?? idea.bindings.find(b => b.jobId === job?.jobId) ?? idea.bindings[0] ?? idea
  const pending = !!busy || (job && !isTerminal(job.status))
  const hasAttempt = !!run || !!failedJob
  // Fetching a finished Run's evidence is not an analysis in progress.
  const loading = evidenceLoading && !pending && !!run
  const status = failedJob || failedRun ? 'Could not be tested' : ideaVerdict(study, adjustment?.passes)
  const sentence = status === 'Supported'
    ? 'The declared ranking claim is supported on development data; independent confirmation is still required.'
    : status === 'Inconclusive'
      ? 'The evidence does not establish this ranking claim; it has not been disproved.'
      : 'This attempt could not answer the original question because execution or the required protocol was unavailable.'
  const validation = study?.protocol.splits.splits.validation
  const range = validation ? `${validation.start} – ${validation.end}` : 'No validated evidence range'
  const showEvidence = !!study && status !== 'Could not be tested'
  const diagnostics = study ? { label: uiText("Open diagnostics"), href: routeHref({ view: 'factor', id: project.id, run: study.run.id }) } : undefined
  const failure = job && (job.result || job.stderrTail || job.stdoutTail)
    ? jobError(job)
    : `The analysis command failed${!run ? ' before producing a Run' : ''}. This retained job receipt has no error details; inspect the candidate before retrying.`
  const word = pending ? 'In progress' : !hasAttempt ? 'Not tested' : withheld && !failedRun ? 'Completed' : status
  // A finished job must not speak for a newer action: only a running measured job drives the row.
  const liveMeasured = Boolean(job && !isTerminal(job.status) && job.stageMode === 'measured')
  const measuredDone = job?.stageMode === 'measured' && !liveMeasured
  const stageText = job?.stageMode === 'measured' ? measuredStageText(job)
    : job?.stageMode === 'whole-action' ? uiText('Command-level progress')
    : null
  const statusText = loading ? uiText('Loading this Run’s evidence…')
    : pending ? (liveMeasured ? stageText ?? '' : uiText(busy) || uiText('Analysis in progress'))
    : !hasAttempt ? uiText('Not tested')
    : `${failedJob || failedRun ? uiText('Analysis failed') : uiText('Analysis complete')}${stageText ? ` · ${stageText}` : ''}`
  const duration = run?.durationMs != null ? `${(run.durationMs / 1000).toFixed(1)}s` : job?.startedAt && job.endedAt ? `${((Date.parse(job.endedAt) - Date.parse(job.startedAt)) / 1000).toFixed(1)}s` : uiText('Duration not recorded')
  const exportJson = () => {
    // Export exactly the evidence already allowed on this page, never hidden test payloads.
    const payload = { run, question: binding, verdict: word, developmentEvidenceOnly: true, validation: study?.summary.validation ?? null }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = `${run?.id ?? 'idea'}-development.json`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const answered = !pending && hasAttempt
  const build = <RunBuildStrategy handoff={study?.portfolioHandoff} projectId={project.id} route={project.library?.factor?.buildStrategy} shownRunId={run?.id} />
  const runFacts = <MetricGrid label={uiText("Run facts")} scope="development" tiles={[
    ...(showEvidence && !pending && study.summary.validation ? [{ label: uiText("Rank IC"), value: signedNumber(study.summary.validation.meanRankIc, 4), signed: true, focal: true, metric: 'meanRankIc' as const }] : []),
    { label: uiText("Trials"), value: String(count), metric: 'trialsCounted' },
  ]} />
  const sheet = study?.tearSheet
  const groupStats = showEvidence && sheet?.status === 'available' ? sheet.splits?.validation?.derived : undefined
  return <PaneCard label={uiText("Idea verdict")}>
    <div className="idea-answer">
      {/* Reference order: run selector, run actions, one-line stage status, then the evidence. */}
      <div className="idea-run-selector" data-measure="selector">
        <Select aria-label={uiText("Analysis Run")} value={run?.id ?? ''} onChange={next => onSelectRun?.(next)}
          options={[
            ...(!runs.length ? [{ value: '', label: uiText(word) }] : []),
            ...runs.map((r, i) => ({
              value: r.id, label: (r.startedAt?.replace('T', ' ').slice(0, 19) ?? r.id) + ' · '
                + (r.id === run?.id && !loading ? uiText(word) : r.status === 'succeeded' ? uiText("Completed") : uiText("Could not be tested"))
                + uiText(" · Trial ") + (runs.length - i),
            })),
          ]} />
        {!answered && runFacts}
      </div>
      <div className="idea-action-chips" data-measure="chips"><ActionRow align="start" secondary={[
        { label: uiText("Parameters"), onClick: () => setParameters(true) },
        ...(sections ? [...(handoff.available ? [{ label: uiText("AI optimise"), onClick: () => handoff.open(pageHandoff(project, studyId, run, 'optimise')) }] : []), { label: uiText("Versions"), href: '#tab-versions' }] : diagnostics ? [diagnostics] : []),
        ...(handoff.available && (failedRun || failedJob) && !pending ? [{ label: uiText('AI fix'), onClick: () => handoff.open(pageHandoff(project, studyId, run, 'fix')) }] : []),
        ...(run && !pending ? [{ ...printAction(), label: uiText("Export PDF"), ariaLabel: uiText("Export PDF") }, { label: uiText("Export JSON"), onClick: exportJson }] : []),
        ...(onDeclareTrial ? [{ label: uiText("Declare another trial"), onClick: onDeclareTrial }] : []),
      ]} />{handoff.error && <p className="small sig" role="alert">{handoff.error}</p>}</div>
      <div className="idea-status" data-measure="status"><StatusLine state={pending ? 'running' : loading || !hasAttempt ? 'idle' : failedJob || failedRun ? 'failed' : 'done'} text={statusText}
        percent={liveMeasured || (measuredDone && !pending) ? undefined : pending ? null : loading ? undefined : hasAttempt && !failedJob && !failedRun ? 100 : undefined}
        details={job?.stageMode === 'measured' && (liveMeasured || !pending) && <StagePipeline job={job} />} elapsed={hasAttempt ? duration : undefined} /></div>
      {!answered && build}
      {pending ? <div className="idea-empty" aria-busy="true" />
      : loading ? <div className="idea-empty" aria-busy="true"><p className="small muted">{uiText('Loading this Run’s evidence…')}</p></div>
      : !hasAttempt ? <div className="idea-empty"><p>{uiText("Define the factor on the left, then run one bounded analysis.")}</p></div>
      : withheld && !failedRun && !failedJob ? <AuditWithheld withheld={withheld} />
      : <><div className="answer-strip" data-measure="answer"><Verdict variant="bar" tone={status === 'Supported' ? 'ok' : status === 'Could not be tested' ? 'bad' : 'warn'} word={status} children={status === 'Supported' ? uiText('Development evidence only') : undefined} detail={uiText(sentence)}
          reasons={readingOrder({ range: validation && !failedJob && !failedRun ? range : null, horizon: study?.protocol.primaryHorizon ?? '—', executions: count, sources: family?.uniqueSourceTrials ?? count, adjustment: adjustment?.passes === true ? 'passes' : adjustment?.passes === false ? 'fails' : 'none' }).map(text => ({ tone: 'info' as const, text }))} />{runFacts}</div>
        {showEvidence && <>
          <div className="idea-hero result-figure" data-measure="hero"><FactorHero key={study.run.id} study={study} minHeight={200} /></div>
          <section className="idea-core-metrics" data-measure="metrics" aria-label={uiText("Core metrics")}><h2 className="set-title">{uiText("Core metrics")}</h2><MetricGrid groups={ideaMetricGroups(study, project)} /></section>
          <FactorValuesCard key={study.run.id} projectId={project.id} runId={study.run.id} />
          {groupStats && <section className="idea-groups" data-measure="groups" aria-label={uiText('Group returns')}><TearGroupStats derived={groupStats} scope={uiTemplate('Validation · {0}-bar primary horizon', [sheet?.primaryHorizon ?? study.protocol.primaryHorizon])} /></section>}
          <FactorComparisons study={study} runs={runs} projectId={project.id} />
          {sections && <div className="idea-sections" data-measure="sections">{sections}</div>}
        </>}
        {study && <OverlapLine projectId={project.id} redundancy={study.redundancy} validationIc={study.summary.validation?.meanRankIc} />}
        {build}
        {run?.id && <RunTools projectId={project.id} runId={run.id} />}
        {study && <><VariantAction project={project} study={study} />
          <details className="idea-protocol" data-measure="protocol" open={study.crossSection?.status === 'available'}><summary>{uiText("Evaluated cross-section and split overlap")}</summary><DeclaredCrossSectionPanel study={study} />
          {study.crossSection?.status !== 'available' && study.splitOverlap && <OverlapReport report={study.splitOverlap} />}</details></>}
        {study && status === 'Could not be tested' && !failedJob && !failedRun && <p className="small">{study.factorQualification.diagnosis?.explanation ?? uiText("Core publishes no applicable qualification protocol.")}</p>}
        {(failedJob || failedRun) && <p className="small idea-failure">{failedRun ? run.summary : failure}</p>}
        <dl className="set-kv">
          <dt>{uiText("Evidence range")}</dt><dd>{failedJob || failedRun ? uiText("No completed evidence for this attempt") : uiTemplate("Validation · {0}", [range])}</dd>
          <dt>{uiText("Trials retained")}</dt><dd>{count} {count === 1 ? uiText("execution") : uiText("executions")} · {family?.uniqueSourceTrials ?? count}{uiText(" distinct sources")}</dd>
          <dt>{uiText("Test audit")}</dt><dd>{study && !failedJob && !failedRun && testVisible(study.protocol, study.summary) ? uiText("Published diagnostic only; never independent confirmation") : uiText(TEST_HIDDEN_NOTE)}</dd>
          <dt>{uiText("Sealed holdout")}</dt><dd>{uiText("Not opened")}</dd>
        </dl>
        <details className="idea-evidence"><summary>{uiText("Question identity and evidence")}</summary>
          <blockquote className="idea-original">“{binding.hypothesis}”</blockquote>
          {showEvidence && <p className="small">{uiValue(study.factorQualification.diagnosis?.explanation)}</p>}
          <dl className="set-kv"><dt>{uiText("Hypothesis SHA-256")}</dt><dd className="mono" title={binding.hypothesisSha256}>{binding.hypothesisSha256 ? uiTemplate('SHA-256: {0}', [binding.hypothesisSha256.slice(0, 12)]) : uiText('Not reported')}</dd><dt>{uiText("Wording policy")}</dt><dd>{uiTemplate('Recorded value: {0}', [binding.verdictPolicy])}</dd><dt>{uiText("Authority")}</dt><dd>{uiText("Studio audit binding")}</dd></dl>
          {run && <a className="small" href={routeHref({ view: 'run', id: project.id, run: run.id })}>{uiText("Inspect this immutable Run")}</a>}
        </details>
      </>}
    </div>
    <RunParametersDialog open={parameters} onClose={() => setParameters(false)} title={uiText("Study parameters")} facts={parameters && study ? lockedFacts(study) : params} note={uiText("Locked by the Study.")}
      projectId={project.id} runId={run?.id ?? null} onLoad={onLoadSource} loadReason={loadSourceReason} dirty={loadSourceDirty} />
  </PaneCard>
}
import { OverlapLine } from './FactorRedundancy'
