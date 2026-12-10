import { coreWord, getLanguage, translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LiveTrial, ProjectSnapshot, SessionSnapshot, SessionTrialRow, SessionTrials, TrialRef, TrialRow, WorkspaceSummary } from '../api'
import { useOptionalActions } from '../actions/ActionsContext'
import { StartSessionDialog } from '../actions/StartSessionDialog'
import { Progress } from '../components/motion/Progress'
import { annualizationNote, partitionLabel, spreadTitle } from '../components/spreadBasis'
import { useReservedRows } from '../components/reserve'
import { Loading } from '../components/States'
import { Glyph } from '../design/icons'
import { signedNumber, signRole } from '../design/signConvention'
import { num, pct, plural, ret, when } from '../format'
import { FactorVariantDialog } from '../pages/FactorVariantDialog'
import { openLaunchedVariant, type VariantLaunch } from '../pages/factorVariant'
import type { NeighborConfig } from '../pages/portfolio/portfolioTypes'
import { routeHref } from '../route'
import { Modal } from '../shell/Modal'
import { loadState, sessionOf, useAllProjects, type Loaded } from './data'
import { DataTable, type Col } from './DataTable'
import { Empty, LoadNote, PageHead } from './parts'
import { RunKindSegment, type RunKind } from './RunFilters'
import { searchObjects, type RunObject } from './RunHistory'
import { useRead } from './runHistoryApi'
import { EvidenceInvalidBadge, evidenceInvalid } from './runColumns'
import { AttemptMatrix, decisionWord, MARK, MatrixLegend, TrialSpend } from './TuningMatrix'
import { AttemptRunChart, hypothesisText, TrialCurvesCard } from './TuningCurves'
import {
  attemptsOf, currentPicks, declaredSelectionSplit, isFactorTrial, isPortfolioTrial, parameterPairs, parameterName, parameterText, sessionProgress,
  togglePick, trialDecision, trialFigures, type SessionProgress, type TuningState,
} from './tuningAttempts'
import './runHistory.css'
import './tuning.css'

/** Trial as the Session decision matrix publishes it; `metrics` is only read for display. */
type Trial = TrialRow & { metrics?: Record<string, number | null> }
type Matrix = {
  /** Core's metric family of the Session (`factor`, `portfolio`, `rl-policy`, `generic`). */
  metricFamily?: string
  objective?: { direction?: string; metric?: string; minimumImprovement?: number }
  scope?: { trialLimit: number; totalCandidateTrials: number; displayedCandidateTrials: number; omittedCandidateTrials: number }
  trials?: Trial[]
}

const matrixOf = (s: SessionSnapshot): Matrix | null => (s.decisionMatrix as Matrix | null | undefined) ?? null
const trialsOf = (s: SessionSnapshot): Trial[] => matrixOf(s)?.trials ?? []

/** The read of `/api/v1/session-trials`: undefined while loading, `error` the backend's reason. */
export type TrialsState = { data?: SessionTrials; error?: string }

// ----------------------------------------------------------------------------------------------- list pane

const updatedOf = (s: SessionSnapshot) => s.session?.updatedAt ?? s.session?.createdAt ?? ''

/** A Project with tuning tasks; `kinds` are the libraries its Sessions tune, in lane order. */
export type TuningObject = Omit<RunObject, 'kind'> & { kinds: string[] }

/**
 * The libraries a Project's Sessions tune: `factor` when one is on a Factor Study, `strategy` when one is on a Portfolio
 * Study. A Session on another Study (governed RL) adds neither and is listed under All only.
 */
function sessionKinds(l: Loaded, sessions: SessionSnapshot[]): string[] {
  const library = (l.project ?? l.summary).library
  const studies = new Set(sessions.map((s) => s.session?.studyId ?? s.studyId))
  return [
    ...((library?.factors ?? []).some((card) => studies.has(card.studyId)) ? ['factor'] : []),
    ...((library?.strategies ?? []).some((card) => studies.has(card.studyId)) ? ['strategy'] : []),
  ]
}

/** Every Project with at least one Session, the newest Session update first; `count` is its Sessions. */
export function tuningObjects(all: Loaded[]): TuningObject[] {
  return all.flatMap((l) => {
    const sessions = l.project?.sessions ?? []
    if (!sessions.length) return []
    const latestAt = sessions.map(updatedOf).reduce((a, b) => (b > a ? b : a), '') || l.summary.latestRunAt || ''
    return [{ id: l.summary.id, name: l.project?.name ?? l.summary.name, kinds: sessionKinds(l, sessions), count: sessions.length, latestAt }]
  }).sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.name.localeCompare(b.name))
}

/** The list pane: name search, the kind segment, the count and one card per Project (name, kinds, tuning tasks, last update). */
export function TuningObjectList({ objects, selected, onSelect, kind, onKind, query, onQuery }: { objects: TuningObject[]; selected: string; onSelect: (project: string) => void; kind: string; onKind: (kind: RunKind) => void; query: string; onQuery: (query: string) => void }) {
  const listed = searchObjects(objects, query)
  return <nav className="run-objects tn-objects" aria-label={uiText('Projects')}>
    <input className="run-object-search" type="search" aria-label={uiText('Search objects')} placeholder={uiText('Search name')} value={query} onChange={(e) => onQuery(e.target.value)} />
    <RunKindSegment kind={kind} onSelect={onKind} />
    <p className="small muted run-object-count">{uiTemplate('{0} objects', [listed.length])}</p>
    <ul>
      {listed.map((o) => <li key={o.id}><button type="button" aria-current={selected === o.id ? 'true' : undefined} title={o.name} onClick={() => onSelect(o.id)}>
        <span className="run-object-name" translate="no">{o.name}</span>
        <span className="run-object-meta">{o.kinds.map((k) => <Fragment key={k}><span className="run-object-kind">{uiText(k)}</span> · </Fragment>)}{uiTemplate('{0} tuning tasks', [o.count])}</span>
        <span className="run-object-time mono">{when(o.latestAt)}</span>
      </button></li>)}
    </ul>
  </nav>
}

/**
 * Where the page starts; tests render it in a given state. `project` is the chosen Project (else the first card),
 * `session` the chosen Session (else the newest), `apply` an open variant dialog, `restart` an open start dialog and
 * `trials` a `/api/v1/session-trials` answer used instead of a fetch.
 */
export type TuningInitial = { project?: string; session?: string; kind?: RunKind; apply?: TrialRef; restart?: boolean; trials?: TrialsState }

export function TuningPage({ workspace, id, go }: { workspace: WorkspaceSummary | null; id?: string; go: (href: string) => void }) {
  const all = useAllProjects(workspace)
  return <TuningView key={id ?? ''} all={all} go={go} initial={id ? { project: id } : undefined} />
}

/** Per Project, the chosen Session id; per `project/session`, the attempt-matrix picks. */
export type Held = { session: Record<string, string>; picks: Record<string, string[]> }

/**
 * The Project to keep selected: the first card shown when nothing is chosen yet, or when the chosen one (a route's
 * Project) turned out not to exist once every Project loaded; otherwise the choice stands.
 */
export function pinnedProject(chosen: string | null, selected: string, unknown: boolean): string | null {
  return selected && (chosen === null || unknown) ? selected : chosen
}

/** Master-detail: Projects with a Session on the left, the selected Project's tuning tasks on the right. */
export function TuningView({ all, go, initial }: { all: Loaded[]; go: (href: string) => void; initial?: TuningInitial }) {
  const [kind, setKind] = useState<RunKind>(initial?.kind ?? '')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(initial?.project ?? null)
  // The chosen Session and the matrix picks live here: a Project shows the loading placeholder while a new Run reloads it.
  const [held, setHeld] = useState<Held>({ session: {}, picks: {} })
  const { loading } = loadState(all)
  const everything = useMemo(() => tuningObjects(all), [all])
  const objects = kind ? everything.filter((o) => o.kinds.includes(kind)) : everything
  const selected = objects.find((o) => o.id === chosen)?.id ?? objects[0]?.id ?? ''
  const unknown = chosen !== null && loading === 0 && !everything.some((o) => o.id === chosen)
  // Projects arrive one at a time: the first card shown stays selected when a newer one arrives above it.
  useEffect(() => {
    const next = pinnedProject(chosen, selected, unknown)
    if (next !== chosen) setChosen(next)
  }, [chosen, selected, unknown])
  const project = all.find((l) => l.summary.id === selected)?.project ?? null
  const projectIds = useMemo(() => all.map((l) => l.summary.id), [all])
  const reserved = useReservedRows('tuning-index', loading > 0 ? null : everything.length, 4)
  const missing = !!initial?.project && loading === 0 && !everything.some((o) => o.id === initial.project)
  const lede = project ? <><span translate="no">{project.name}</span> · {uiTemplate('{0} tuning tasks', [project.sessions.length])}</> : undefined
  return (
    <div className="pg tuning">
      <PageHead icon="tuning" micro="TUNING" title={uiText('Tuning tasks')} lede={lede} />
      <LoadNote all={all} />
      {missing && <p className="small muted" role="status">{uiText('This Project has no Session.')}</p>}
      {everything.length === 0 && loading > 0 ? (
        <Loading minHeight={84 + 49 * reserved} />
      ) : everything.length === 0 ? (
        <Empty kind="message">{uiText('No Session in this Workspace.')}</Empty>
      ) : (
        <div className="run-split tn-split">
          <TuningObjectList objects={objects} selected={selected} onSelect={setChosen} kind={kind} onKind={setKind} query={query} onQuery={setQuery} />
          <div className="run-panel tn-panel">
            {project
              ? <ProjectTuning key={project.id} project={project} go={go} initial={!initial?.project || initial.project === project.id ? initial : undefined} held={held} onHeld={setHeld} projectIds={projectIds} />
              : <Empty kind="message">{uiText('No tuning task of this kind.')}</Empty>}
          </div>
        </div>
      )}
    </div>
  )
}

// ----------------------------------------------------------------------------------------------- one Project

/** The Project's Sessions, the most recently updated first. */
export const sessionChoices = (sessions: SessionSnapshot[]) => [...sessions].sort((a, b) => updatedOf(b).localeCompare(updatedOf(a)))

/** A task in the dropdown: updated time, Study and objective metric. */
export const taskLabel = (s: SessionSnapshot) => `${when(updatedOf(s) || null)} · ${sessionOf(s).studyId || '—'} · ${matrixOf(s)?.objective?.metric ?? '—'}`

/**
 * The selected Project: the task dropdown and Restart, then the chosen Session. Restart previews and confirms
 * `session.start` for the Session's Study; Apply previews and confirms `factor.variant` from one trial, then opens the new
 * Project. Both are disabled with the reason as their title when actions are off. `study` keeps one Study's Sessions
 * (the Strategy page's Portfolio Study) and offers Start session when it has none; `neighborhood` omits the raw table.
 */
export function ProjectTuning({ project, go, initial, held, onHeld, projectIds, study: only, neighborhood = true }: { project: ProjectSnapshot; go: (href: string) => void; initial?: TuningInitial; held?: Held; onHeld?: (update: (held: Held) => Held) => void; projectIds?: string[]; study?: string; neighborhood?: boolean }) {
  const actions = useOptionalActions()
  const b = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  const sessions = useMemo(() => sessionChoices(only ? project.sessions.filter((s) => sessionOf(s).studyId === only) : project.sessions), [project.sessions, only])
  // Without a page holding them (as in tests) the chosen Session and the picks are this pane's own.
  const [own, setOwn] = useState<Held>({ session: initial?.session ? { [project.id]: initial.session } : {}, picks: {} })
  const state = held && onHeld ? { held: { session: { ...own.session, ...held.session }, picks: held.picks }, update: onHeld } : { held: own, update: setOwn }
  const chosen = state.held.session[project.id] ?? ''
  const [restart, setRestart] = useState(!!initial?.restart)
  const [apply, setApply] = useState<TrialRef | null>(initial?.apply ?? null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const session = sessions.find((s) => sessionOf(s).id === chosen) ?? sessions[0]
  const sid = session ? sessionOf(session).id : ''
  const studyId = session ? sessionOf(session).studyId : only ?? ''
  const fetched = useRead<SessionTrials>(sid && !initial?.trials ? `/api/v1/session-trials?${new URLSearchParams({ project: project.id, session: sid })}` : undefined)
  const trials: TrialsState | undefined = initial?.trials ?? fetched
  const offReason = !actions || actions.state.mode === 'off' ? uiText('Read-only session: actions are off.') : actions.state.mode === 'loading' ? uiText('Loading…') : null
  const actionReason = offReason ?? (busy ? uiText('Wait for the current action to finish.') : null)
  const restartReason = actionReason ?? (studyId ? null : uiText('This Session names no Study.'))
  // A launched variant is followed while this pane is shown; leaving it aborts the follow, which then never navigates.
  const following = useRef<AbortController | null>(null)
  useEffect(() => () => following.current?.abort(), [])
  const followApplied = async (launched: VariantLaunch) => {
    setApply(null)
    if (!b) return
    actions?.setActiveJobId(launched.jobId)
    following.current?.abort()
    const controller = (following.current = new AbortController())
    setBusy(true); setFailure('')
    await openLaunchedVariant(b, launched, controller.signal, (href) => { actions?.jobFinished(); go(href) }, setFailure)
    if (!controller.signal.aborted) setBusy(false)
  }
  if (!session && !only) return <Empty>{uiText('This Project has no Session.')}</Empty>
  return (
    <>
      <div className="tn-taskbar">
        {session && <select className="tn-task" aria-label={uiText('Tuning task')} title={sid} value={sid} onChange={(e) => { const next = e.target.value; state.update((h) => ({ ...h, session: { ...h.session, [project.id]: next } })) }}>
          {sessions.map((s) => <option key={sessionOf(s).id} value={sessionOf(s).id}>{taskLabel(s)}</option>)}
        </select>}
        <button type="button" className="abtn tn-restart" data-surface="tuning-start-session" disabled={!!restartReason} title={restartReason ?? uiText('Start a new Session for this Study: preview, then confirm.')} onClick={() => setRestart(true)}>{session ? uiText('Restart') : uiText('Start session')}</button>
        {!!restartReason && !session && <span className="small muted">{restartReason}</span>}
      </div>
      {failure && <pre className="cmd small" role="alert">{failure}</pre>}
      {session ? <SessionView key={sid} project={project} session={session} go={go} trials={trials} picks={state.held.picks[`${project.id}/${sid}`]}
        onPicks={(picks) => state.update((h) => ({ ...h, picks: { ...h.picks, [`${project.id}/${sid}`]: picks } }))} onApply={setApply} applyReason={actionReason} />
        : <Empty>{uiText('No Session on this Study yet.')}</Empty>}
      {neighborhood && project.portfolioExplorer && <section className="tn-card" aria-labelledby="tn-neighborhood">
        <header className="tn-card-head"><h2 id="tn-neighborhood">{uiText('Parameter neighborhood')}</h2></header>
        <Neighborhood project={project} />
      </section>}
      <Modal open={restart && !!b} onClose={() => setRestart(false)} label={uiText('Confirm Start session')} className="adialog">
        {restart && b && studyId && <StartSessionDialog project={project} bootstrap={b} studyId={studyId} onClose={() => setRestart(false)} onLaunched={(jobId) => { setRestart(false); actions?.setActiveJobId(jobId) }} />}
      </Modal>
      <Modal open={!!apply && !!b} onClose={() => setApply(null)} label={uiText('Save as new study and run')} className="adialog">
        {apply && b && <FactorVariantDialog b={b} projectId={project.id} study={studyId} session={null} trial={apply} taken={projectIds} lines={[]} onClose={() => setApply(null)} onLaunched={(launched) => void followApplied(launched)} />}
      </Modal>
    </>
  )
}

// ----------------------------------------------------------------------------------------------- one Session

const STATE_WORD: Record<TuningState, string> = { finished: 'Tuning finished', running: 'Tuning running', stale: 'Session stale', stopped: 'Tuning stopped', open: 'Tuning open' }
const STATE_GLYPH = { finished: 'supported', running: 'inconclusive', stale: 'challenged', stopped: 'error', open: 'selected' } as const

/**
 * One line of state, the finished and failed counts, the share finished as a bar; the attempt details fold below. A stale
 * Session says why and that it needs a new Session (Restart above starts one).
 */
export function StatusCard({ progress, children }: { progress: SessionProgress; children?: ReactNode }) {
  return (
    <section className="tn-card tn-status" data-state={progress.state} aria-label={uiText(STATE_WORD[progress.state])}>
      <div className="tn-status-line">
        <Glyph kind={STATE_GLYPH[progress.state]} signal={progress.state === 'stopped'} />
        <strong title={progress.reason ?? undefined}>{uiText(STATE_WORD[progress.state])}</strong>
        {progress.percent !== null && <span className="tn-status-pct mono">{progress.percent.toFixed(1)}%</span>}
      </div>
      {progress.state === 'stale' && <div className="tn-status-stale" role="status">
        {progress.reason && <p className="small">{uiValue(progress.reason)}</p>}
        <p className="small muted">{uiText('Needs a new Session: Restart starts one for this Study.')}</p>
      </div>}
      {progress.total > 0
        ? <>
          <p className="small muted tn-status-counts">{uiTemplate('{0}/{1} attempts finished · {2} failed', [progress.finished, progress.total, progress.failed])}</p>
          <Progress value={progress.percent} label={uiText('Finished attempts')} />
        </>
        : <p className="small muted tn-status-counts">{uiText('This Session has no recorded trials yet.')}</p>}
      {children}
    </section>
  )
}

const rowLabel = (r: SessionTrialRow) => (r.sequence === 0 || r.role === 'baseline' ? uiText('Baseline') : `#${r.sequence}`)
const none = <span className="run-none">—</span>

/** A queued or running evaluation of this Session: its status, recorded hypothesis and job; it has no Run or number yet. */
export function LiveTrialRow({ live, span }: { live: LiveTrial; span: number }) {
  return (
    <tr className="tn-live" data-state={live.status}>
      <th scope="row"><span className="tn-live-status">{uiText(live.status)}</span></th>
      <td colSpan={Math.max(1, span - 1)}>
        {live.hypothesis && <><span className="lib-hyp" title={live.hypothesis}>{hypothesisText(live.hypothesis)}</span> · </>}
        <span className="mono small" translate="no" title={uiText('Job')}>{live.jobId}</span>
      </td>
    </tr>
  )
}
const percentCell = (v: number | null, signed: boolean, title?: string) => v === null ? (title ? <span className="run-none" title={title}>—</span> : none) : <span className="run-figure" data-sign={signed ? signRole(v) : undefined} title={title}>{signedNumber(v * 100, 2, '%')}</span>
const numberCell = (v: number | null, digits: number, title?: string) => v === null ? (title ? <span className="run-none" title={title}>—</span> : none) : <span className="run-figure" title={title}>{v.toFixed(digits)}</span>
/** A Factor trial's spread name ("Validation Q5−Q1 spread") when Core names its groups; nothing for Portfolio or older rows. */
const spreadNote = (r: SessionTrialRow) => (!isPortfolioTrial(r) && partitionLabel(r.validationSpread) ? spreadTitle(r.validationSpread) : undefined)
/** A Factor trial's annualized Sharpe: its bars-per-year basis or Core's reason it is null, beside the spread name. */
const sharpeNote = (r: SessionTrialRow) => {
  if (isPortfolioTrial(r)) return undefined
  const parts = [spreadNote(r), annualizationNote(r.validationSpread?.annualization)].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}

/**
 * The parameter table's columns: # with the decision glyph (the Run link), the parameters, the objective value, then the
 * figures the rows publish (Portfolio `validationNet`, else the Factor `validationSpread`), then Apply on Factor rows.
 */
export function trialColumns({ rows, projectId, family, metric, onApply, applyReason }: { rows: SessionTrialRow[]; projectId: string; family: string | null; metric: string | null; onApply: (trial: TrialRef) => void; applyReason: string | null }): Col<SessionTrialRow>[] {
  const baseline = rows.find((r) => r.sequence === 0 || r.role === 'baseline')
  const portfolio = rows.some(isPortfolioTrial)
  const figure = (r: SessionTrialRow) => trialFigures(r)
  const cols: Col<SessionTrialRow>[] = [
    {
      id: 'seq', label: '#', rowHeader: true, sort: (r) => r.sequence, render: (r) => {
        const d = trialDecision(r)
        const word = decisionWord(d, r.verdict ?? '', (en, zh) => translate(getLanguage(), en, zh))
        return <a className="tn-seq" href={routeHref({ view: 'run', id: projectId, run: r.trial.run })} title={[word, r.status ? uiValue(r.status) : null, r.trial.run].filter(Boolean).join(' · ')}>
          <Glyph kind={MARK[d].glyph} signal={MARK[d].signal} /><span className="mono">{r.sequence === 0 ? 'B' : r.sequence}</span><span className="sr-only"> {word}</span>
        </a>
      },
    },
    {
      id: 'params', label: uiText('Parameters'), render: (r) => {
        const { pairs, same } = parameterPairs(r, baseline)
        const all = Object.entries(r.parameters ?? {}).map(([k, v]) => `${parameterName(k)}=${parameterText(v)}`).join('\n')
        const invalid = evidenceInvalid(r)
        return <>
          {pairs.length
            ? <span className={`tn-params mono${same ? ' is-same' : ''}`} translate="no" title={same ? `${uiText('Same parameters as the baseline')}\n${all}` : all}>{pairs.map(([k, v]) => `${k}=${v}`).join(' · ')}</span>
            : none}
          {invalid && <> <EvidenceInvalidBadge diagnostic={invalid} /></>}
        </>
      },
    },
    // Listed only when Core publishes hypotheses; older Cores leave the table as it was.
    ...(rows.some((r) => r.hypothesis) ? [{
      id: 'hypothesis', label: uiText('Hypothesis'), render: (r: SessionTrialRow) => r.hypothesis ? <span className="lib-hyp" title={r.hypothesis}>{hypothesisText(r.hypothesis)}</span> : none,
    }] : []),
    { id: 'objective', label: uiText('Objective value'), title: metric ?? undefined, align: 'r', sort: (r) => r.objectiveValue ?? null, render: (r) => numberCell(r.objectiveValue ?? null, 4) },
    { id: 'return', label: uiText('Total return'), align: 'r', sort: (r) => figure(r).totalReturn, render: (r) => percentCell(figure(r).totalReturn, true, spreadNote(r)) },
    { id: 'sharpe', label: uiText(portfolio ? 'Sharpe' : 'Annualized Sharpe'), align: 'r', sort: (r) => figure(r).sharpe, render: (r) => numberCell(figure(r).sharpe, 3, sharpeNote(r)) },
    { id: 'drawdown', label: uiText('Max drawdown'), align: 'r', sort: (r) => figure(r).maxDrawdown, render: (r) => percentCell(figure(r).maxDrawdown, false, spreadNote(r)) },
  ]
  if (portfolio) cols.push({ id: 'sortino', label: uiText('Sortino'), align: 'r', sort: (r) => figure(r).sortino, render: (r) => numberCell(figure(r).sortino, 3) })
  if (rows.some((r) => isFactorTrial(r, family))) {
    cols.push({
      id: 'apply', label: uiText('Action'), render: (r) => isFactorTrial(r, family)
        ? <button type="button" className="abtn tn-apply" data-surface="tuning-apply" disabled={!!applyReason} title={applyReason ?? uiText('Creates a new Project from this trial: preview, then confirm.')} onClick={() => onApply(r.trial)}>{uiText('Apply these parameters')}</button>
        : null,
    })
  }
  return cols
}

/** Default order: the objective value, best first by the objective's direction. */
export const objectiveSort = (direction: string | undefined) => ({ id: 'objective', dir: direction === 'minimize' ? 1 : -1 } as const)

/**
 * One Session: the status card (counts from the Project snapshot, attempt details folded), the curves and the parameter
 * table from `/api/v1/session-trials`. When that read fails the table falls back to the snapshot's decision matrix.
 */
export function SessionView({ project, session, go, trials, picks: held, onPicks, onApply = () => {}, applyReason = null }: {
  project: ProjectSnapshot; session: SessionSnapshot; go: (href: string) => void; trials?: TrialsState
  picks?: string[]; onPicks?: (picks: string[]) => void; onApply?: (trial: TrialRef) => void; applyReason?: string | null
}) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const m = matrixOf(session)
  const matrixTrials = trialsOf(session)
  const attempts = useMemo(() => attemptsOf(session), [session])
  const [own, setOwn] = useState<string[]>()
  const [released, setReleased] = useState<string | null>(null)
  const picks = currentPicks(onPicks ? held : own, attempts)
  const toggle = (runId: string) => {
    const next = togglePick(picks, runId)
    if (onPicks) onPicks(next.picks)
    else setOwn(next.picks)
    setReleased(next.released)
  }
  const rows = trials?.data?.trials
  const live = trials?.data?.liveTrial ?? null
  // With the trial list loaded every attempt it names is a table row, so no cell says it is missing from the table.
  const listed = rows ? new Set(rows.map((r) => r.trial.run)) : null
  const cells = listed ? attempts.map((a) => ({ ...a, inMatrix: listed.has(a.runId) })) : attempts
  const s = sessionOf(session)
  const metric = rows?.find((r) => r.objective?.metric)?.objective?.metric ?? m?.objective?.metric ?? null
  const direction = rows?.find((r) => r.objective?.direction)?.objective?.direction ?? m?.objective?.direction
  const family = m?.metricFamily ?? null
  const split = declaredSelectionSplit(session)
  const cols = rows ? trialColumns({ rows, projectId: project.id, family, metric, onApply, applyReason }) : []
  return (
    <>
      <StatusCard progress={sessionProgress(session, attempts)}>
        {attempts.length > 0 && <details className="tn-details">
          <summary>{uiText('Attempt details')}</summary>
          <p className="muted small">{uiText("Session ")}<span className="mono" translate="no">{s.id}</span> · {s.status ? uiText(s.status) : uiText("status not published")}{uiText(" · Study ")}<span className="mono" translate="no">{s.studyId}</span>
            {m?.objective && <>{uiText(" · objective: ")}{m.objective.direction ?? '—'} <span className="mono" translate="no">{m.objective.metric ?? '—'}</span>{typeof m.objective.minimumImprovement === 'number' && <>{uiText(", minimum improvement ")}{m.objective.minimumImprovement}</>}</>}
          </p>
          <TrialSpend session={session} shown={attempts.length} />
          <MatrixLegend attempts={cells} picks={picks} />
          <AttemptMatrix attempts={cells} picks={picks} metric={metric} onToggle={toggle} released={released} />
          <AttemptRunChart attempts={attempts} metric={metric} split={split} />
        </details>}
      </StatusCard>
      <TrialCurvesCard rows={rows} error={trials?.error} labelOf={rowLabel} marked={picks} />
      <section className="tn-card" aria-labelledby="tn-params">
        <header className="tn-card-head">
          <h2 id="tn-params">{uiText('Parameter combinations')}</h2>
          {rows && <span className="small muted">{uiTemplate('{0} rows', [rows.length])}</span>}
        </header>
        {trials?.error ? <>
          <p className="small muted" role="alert">{uiText('Core could not list the trials of this Session:')} <span className="mono">{trials.error}</span></p>
          {matrixTrials.length > 0
            ? <Ranking trials={matrixTrials} direction={m?.objective?.direction} projectId={project.id} go={go} picks={picks} />
            : <p className="muted small">{tr('No decision matrix rows for this Session.', '此会话没有决策矩阵行。')}</p>}
        </> : !rows ? <Loading minHeight={84 + 49 * Math.min(Math.max(1, attempts.length), 10)} />
          : rows.length === 0 && !live ? <Empty>{uiText('This Session has no recorded trials yet.')}</Empty>
          : <DataTable rows={rows} cols={cols} rowKey={(r) => r.trial.run}
              href={(r) => routeHref({ view: 'run', id: project.id, run: r.trial.run })} go={go} initial={objectiveSort(direction)}
              caption={uiText('Parameter combinations')} selected={(r) => picks.includes(r.trial.run)} className="tn-table"
              after={live ? <LiveTrialRow live={live} span={cols.length} /> : undefined} />}
      </section>
    </>
  )
}

// ----------------------------------------------------------------------------------------------- fallback and neighborhood

type Ranked = Trial & { rank: number | null }

function rankTrials(trials: Trial[], direction: string | undefined): Ranked[] {
  const sign = direction === 'minimize' ? 1 : -1
  const valued = trials.filter((t) => typeof t.primaryValue === 'number' && Number.isFinite(t.primaryValue)).sort((a, b) => ((a.primaryValue as number) - (b.primaryValue as number)) * sign)
  const rank = new Map(valued.map((t, i) => [t.runId, i + 1]))
  return trials.map((t) => ({ ...t, rank: rank.get(t.runId) ?? null }))
}

/** The decision matrix rows of the Project snapshot, shown when the trial list cannot be read. */
function Ranking({ trials, direction, projectId, go, picks }: { trials: Trial[]; direction?: string; projectId: string; go: (href: string) => void; picks: string[] }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const rows = useMemo(() => rankTrials(trials, direction), [trials, direction])
  const href = (t: Ranked) => routeHref({ view: 'run', id: projectId, run: t.runId })
  const cols: Col<Ranked>[] = [
    { id: 'rank', label: tr('Rank', '排名'), align: 'r', sort: (t) => t.rank, render: (t) => t.rank ?? '—' },
    {
      id: 'trial',
      label: tr('Trial', '试验'),
      rowHeader: true,
      sort: (t) => t.sequence,
      render: (t) => (
        <>
          <a href={href(t)}>{t.role === 'baseline' ? tr('Baseline', '基线') : language === 'zh' ? `试验 ${t.sequence}` : uiTemplate("Trial {0}", [t.sequence])}</a>
          {t.isCurrentLeader && <span className="faint small">{tr('current leader', '当前最佳')}</span>}
        </>
      ),
    },
    { id: 'hyp', label: tr('Hypothesis', '假设'), render: (t) => <span className="lib-hyp">{t.hypothesis}</span> },
    { id: 'status', label: tr('Status', '状态'), sort: (t) => t.status, render: (t) => uiText(t.status) },
    { id: 'verdict', label: tr('Verdict', '判决'), sort: (t) => t.verdict, render: (t) => <span className="mono small">{uiValue(t.verdict)}</span> },
    { id: 'value', label: tr('Objective value', '目标值'), align: 'r', sort: (t) => t.primaryValue, render: (t) => num(t.primaryValue, 4) },
    { id: 'delta', label: tr('vs baseline', '相对基线'), align: 'r', sort: (t) => t.objectiveImprovementVsBaseline, render: (t) => num(t.objectiveImprovementVsBaseline, 4) },
  ]
  return <DataTable rows={rows} cols={cols} rowKey={(t) => t.runId} href={href} go={go} initial={{ id: 'rank', dir: 1 }} caption={uiText("Trials ranked by the Session objective")} selected={(t) => picks.includes(t.runId)} />
}

const profile = (c: NeighborConfig) => c.signalProfile ?? '—'

function Neighborhood({ project }: { project: ProjectSnapshot }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const nb = project.portfolioExplorer?.parameterNeighborhood
  const data = nb?.validation
  const configs = data?.configurations ?? []
  if (!nb || nb.available === false || configs.length === 0) {
    return <p className="muted">{tr('The Portfolio Run does not publish a parameter neighborhood', '组合运行没有发布参数邻域')}</p>
  }
  const agg = data?.aggregate
  const cols: Col<NeighborConfig>[] = [
    { id: 'id', label: tr('Configuration', '配置'), rowHeader: true, sort: (c) => c.id, render: (c) => <><span className="mono small" translate="no">{c.id}</span>{c.isBase && <span className="faint small">{tr('selected base', '选定基准')}</span>}</> },
    { id: 'profile', label: tr('Signal profile', '信号配置'), sort: (c) => c.signalProfile ?? null, render: (c) => profile(c) },
    { id: 'band', label: tr('No-trade band', '不交易区间'), align: 'r', sort: (c) => c.noTradeOneWay ?? null, render: (c) => num(c.noTradeOneWay, 2) },
    { id: 'sharpe', label: uiText("Net Sharpe"), align: 'r', sort: (c) => c.netSharpe ?? null, render: (c) => num(c.netSharpe, 2) },
    { id: 'delta', label: tr('vs base', '相对基准'), align: 'r', sort: (c) => c.netSharpeDeltaVsBase ?? null, render: (c) => num(c.netSharpeDeltaVsBase, 2) },
    { id: 'ret', label: tr('Total return', '总收益'), align: 'r', sort: (c) => c.totalReturn ?? null, render: (c) => ret(c.totalReturn) },
    { id: 'turn', label: tr('Turnover / yr', '年换手率'), align: 'r', sort: (c) => c.annualizedOneWayTurnover ?? null, render: (c) => `${num(c.annualizedOneWayTurnover, 1)}x` },
    { id: 'cost', label: tr('Cost drag', '成本拖累'), align: 'r', sort: (c) => c.totalCostDrag ?? null, render: (c) => pct(c.totalCostDrag, 2) },
  ]
  return (
    <>
      <p className="small">
        {plural(nb.policy?.configurationCount ?? configs.length, 'predeclared configuration')}{uiText(" around the selected base, validation split, role")}{' '}
        <span className="mono">{coreWord(nb.policy?.role)}</span>.{agg && <> {pct(agg.positiveNetSharpeRate, 0)}{uiText(" have a positive net Sharpe; ")}{pct(agg.signAgreementWithBaseRate, 0)}{uiText(" share the base sign.")}</>}
      </p>
      <DataTable rows={configs} cols={cols} rowKey={(c) => c.id} initial={{ id: 'sharpe', dir: -1 }} caption={uiText("Parameter neighborhood, validation split")} />
      <p className="small lib-after">
        <a href={routeHref({ view: 'portfolio', id: project.id })}>{uiText("Open the Portfolio page")}</a></p>
    </>
  )
}
