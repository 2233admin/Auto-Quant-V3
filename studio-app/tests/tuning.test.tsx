import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ExperimentRow, FactorCumulativePoint, ProjectSnapshot, SessionSnapshot, SessionTrialRow, SessionTrials, TrialRow, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { setLanguage, translate } from '../src/i18n'
import type { Loaded } from '../src/library/data'
import { pinnedProject, ProjectTuning, SessionView, sessionChoices, StatusCard, taskLabel, trialColumns, tuningObjects, TuningView, type TuningInitial } from '../src/library/Tuning'
import { AttemptChart, AttemptRunChart, CurveFigure, OverlaidCurves, TrialCurveChart, TrialCurvesCard, curveAttempts, trialLines } from '../src/library/TuningCurves'
import { AttemptMatrix, MatrixLegend, TrialSpend } from '../src/library/TuningMatrix'
import {
  MAX_PICKS, attemptsOf, decisionCounts, defaultPicks, drawable, isFactorTrial, isPortfolioTrial, parameterPairs, parameterText, sessionProgress, togglePick, trialFigures,
} from '../src/library/tuningAttempts'
import type { Comparison, HistoryRun } from '../src/library/runHistoryApi'
import { previewStudyVariant, variantParams } from '../src/pages/factorVariant'

// Test-split sentinels: none of these may ever reach the markup.
const HIDDEN = /876\.5432|9876\.5|99999/
// The test runner bundles this file elsewhere, so paths are taken from the working directory (the package, or the repository root above it).
const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')

const trial = (runId: string, sequence: number, verdict: string, value: number | null, extra: Partial<TrialRow> = {}): TrialRow => ({
  role: sequence === 0 ? 'baseline' : 'candidate', sequence, experimentId: sequence ? `exp-${sequence}` : null, runId, status: value === null ? 'failed' : 'succeeded',
  verdict, hypothesis: `Hypothesis ${sequence}`, primaryValue: value, objectiveImprovementVsBaseline: null, isCurrentLeader: runId === 'run-3',
  metrics: { validationMeanIc: value, testMeanIc: 876.5432 }, errors: [], ...extra,
})
const experiment = (sequence: number, verdict: string, candidateValue: number | null, leaderValue: number): ExperimentRow => ({
  id: `exp-${sequence}`, sequence, verdict, hypothesis: `Hypothesis ${sequence}`, leaderValue, candidateValue,
  improvement: candidateValue === null ? null : candidateValue - leaderValue, runId: `run-${sequence}`, completedAt: `2026-11-0${sequence}T00:00:00Z`,
})

function session(overrides: Partial<SessionSnapshot> = {}, family = 'factor'): SessionSnapshot {
  return {
    session: { id: 'session-a', status: 'active', studyId: 'ohlcv-factor-quality', leader: { runId: 'run-3' }, updatedAt: '2026-11-05T00:00:00Z' },
    selectionIntegrity: { selectionSplit: 'validation', candidateTrials: 5, researchFamily: { id: 'fam', uniqueSourceTrials: 6, totalExecutions: 9, trialCountAssumption: 'distinct-source', reproducible: true } },
    // Listed out of order on purpose: the view orders by sequence.
    experiments: [experiment(2, 'KEEP', 0.014, 0.01), experiment(1, 'REVERT', 0.008, 0.01), experiment(3, 'KEEP', 0.018, 0.014), experiment(4, 'CRASH', null, 0.018), experiment(5, 'REVERT', 0.012, 0.018)],
    decisionMatrix: {
      metricFamily: family,
      objective: { direction: 'maximize', metric: 'validation_mean_ic' },
      scope: { trialLimit: 3, totalCandidateTrials: 5, displayedCandidateTrials: 3, omittedCandidateTrials: 2 },
      trials: [trial('run-0', 0, 'BASELINE', 0.01), trial('run-3', 3, 'KEEP', 0.018), trial('run-4', 4, 'CRASH', null), trial('run-5', 5, 'REVERT', 0.012)],
    } as SessionSnapshot['decisionMatrix'],
    ...overrides,
  }
}
const project = (...sessions: SessionSnapshot[]) => ({ id: 'proj', name: 'Proj', sessions, runs: [], portfolioExplorer: null } as unknown as ProjectSnapshot)

// ------------------------------------------------------------------- /api/v1/session-trials fixtures
const params = (extra: Record<string, unknown> = {}) => ({ window: { start: '2024-01-01T00:00:00', end: '2024-12-31T00:00:00' }, universe: ['A', 'B'], quantiles: 5, primaryForwardBars: 1, diagnosticForwardBars: [1, 5], ...extra })
const growth = (end: number) => [{ timestamp: '2024-01-01T00:00:00', split: 'train', value: 1 }, { timestamp: '2024-08-01T00:00:00', split: 'validation', value: 1.05 }, { timestamp: '2024-12-31T00:00:00', split: 'validation', value: end }]
const row = (run: string, sequence: number, verdict: string | null, value: number | null, extra: Partial<SessionTrialRow> = {}): SessionTrialRow => ({
  trial: { session: 'session-a', run }, sequence, experimentId: sequence ? `exp-${sequence}` : null, role: sequence ? 'candidate' : 'baseline', verdict,
  status: value === null ? 'failed' : 'succeeded', sourceHash: `hash-${sequence}`, objective: { metric: 'validation_mean_ic', direction: 'maximize', minimumImprovement: 0 },
  objectiveValue: value, parameters: params(), curveKind: 'long-short-growth', points: growth(1 + (value ?? 0) * 10),
  validationSpread: { totalReturn: 0.1234, annualizedSharpe: 1.5, maximumDrawdown: -0.08, observations: 60 }, ...extra,
})
const factorRows = (): SessionTrialRow[] => [
  row('run-0', 0, null, 0.01),
  row('run-1', 1, 'REVERT', 0.008),
  row('run-2', 2, 'KEEP', 0.014, { parameters: params({ quantiles: 10 }) }),
  row('run-3', 3, 'KEEP', 0.018, { validationSpread: { totalReturn: 0.25, annualizedSharpe: 2.25, maximumDrawdown: -0.05 } }),
  row('run-4', 4, 'CRASH', null, { curveKind: undefined, points: undefined, validationSpread: undefined }),
  // An older Run or a single-asset Factor publishes no spread figures.
  row('run-5', 5, 'REVERT', 0.012, { validationSpread: null }),
]
const trials = (rows = factorRows()): SessionTrials => ({ kind: 'autoquant-session-trials', projectId: 'proj', studyId: 'ohlcv-factor-quality', sessionId: 'session-a', trials: rows })
const portfolioRows = (): SessionTrialRow[] => [0, 1, 2].map((n) => row(`run-${n}`, n, n ? 'KEEP' : null, 1 + n / 10, {
  objective: { metric: 'validation_net_sharpe', direction: 'maximize' }, curveKind: 'portfolio-net-growth', validationSpread: undefined,
  validationNet: { totalReturn: 0.05 + n / 100, sharpe: 1.2 + n / 10, maximumDrawdown: -0.03, sortino: 1.8 },
}))

const en = (a: string) => a
const zh = (_: string, b: string) => b
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length
const view = (s: SessionSnapshot, extra: { picks?: string[]; onPicks?: (picks: string[]) => void; trials?: { data?: SessionTrials; error?: string } } = {}) =>
  renderToStaticMarkup(<SessionView project={project(s)} session={s} go={() => {}} {...extra} />)
const pressed = (html: string) => [...html.matchAll(/data-run="([^"]+)" data-decision="[^"]+" aria-pressed="true"/g)].map((m) => m[1])
/** Run ids of the parameter table rows, in display order. */
const tableRuns = (html: string) => [...html.matchAll(/<tr class="is-open[^"]*"><th scope="row"><a class="tn-seq" href="[^"]*[?;]id=([^"&]+)"/g)].map((m) => m[1])
/** One parameter table row's markup, found by its Run link. */
const tableRow = (html: string, run: string) => html.split('<tr class="is-open').find((part) => part.includes(`id=${run}"`)) ?? ''
function inChinese<T>(run: () => T): T {
  setLanguage('zh')
  try { return run() } finally { setLanguage('en') }
}
const b = { enabled: true, token: 't', tokenHeader: 'X-Test', catalog: '' }
function withWindow(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '' }, setTimeout, clearTimeout } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); setLanguage('en') })
}
const actionsOn = (node: ReactElement) => renderToStaticMarkup(<ActionsProvider workspace={{ projects: [], actions: b } as unknown as WorkspaceSummary} routeKey="tuning" refresh={() => {}} go={() => {}}>{node}</ActionsProvider>)

// ------------------------------------------------------------------- list pane and task dropdown

/** A Project whose Sessions' Studies are cards of the `kind` library (none for null). */
const loaded = (id: string, name: string, kind: 'factor' | 'strategy' | null, sessions: SessionSnapshot[]): Loaded => {
  const cards = [...new Set(sessions.map((s) => s.session?.studyId ?? 'ohlcv-factor-quality'))].map((studyId) => ({ studyId }))
  const library = kind ? { factors: kind === 'factor' ? cards : [], strategies: kind === 'strategy' ? cards : [] } : undefined
  return { summary: { id, name, library, latestRunAt: null } as never, state: 'ready', project: { ...project(...sessions), id, name, library } as ProjectSnapshot }
}
const dated = (id: string, updatedAt: string, metric = 'validation_mean_ic') => session({ session: { id, status: 'active', studyId: 'ohlcv-factor-quality', leader: { runId: 'run-3' }, updatedAt }, decisionMatrix: { ...session().decisionMatrix, objective: { direction: 'maximize', metric } } as SessionSnapshot['decisionMatrix'] })
const workspace = () => [
  loaded('momentum', 'Momentum', 'factor', [dated('session-m', '2026-11-02T08:00:00Z')]),
  loaded('desk', 'Rotation desk', 'strategy', [dated('session-old', '2026-11-01T00:00:00Z', 'validation_net_sharpe'), dated('session-new', '2026-11-05T09:30:00Z', 'validation_net_sharpe')]),
  loaded('idle', 'Idle', 'factor', []),
]
const page = (initial?: TuningInitial, all = workspace()) => renderToStaticMarkup(<TuningView all={all} go={() => {}} initial={initial} />)

test('the list holds Projects with a Session, newest update first, and the first card is selected', () => {
  assert.deepEqual(tuningObjects(workspace()).map((o) => [o.id, o.kinds, o.count, o.latestAt]), [
    ['desk', ['strategy'], 2, '2026-11-05T09:30:00Z'],
    ['momentum', ['factor'], 1, '2026-11-02T08:00:00Z'],
  ])
  const html = page({ trials: { data: trials() } })
  assert.match(html, /<nav class="run-objects tn-objects" aria-label="Projects"><input class="run-object-search" type="search"/)
  assert.equal(count(html, /<li><button type="button"(?: aria-current="true")? title=/g), 2)
  assert.doesNotMatch(html, />Idle</)
  assert.match(html, /<button type="button" aria-current="true" title="Rotation desk"><span class="run-object-name" translate="no">Rotation desk<\/span><span class="run-object-meta"><span class="run-object-kind">strategy<\/span> · 2 tuning tasks<\/span><span class="run-object-time mono">2026-11-05 09:30<\/span>/)
  assert.match(html, /<button type="button" title="Momentum">/)
  // The right pane is the first card's: its tasks fill the dropdown.
  assert.match(html, /<option value="session-new" selected="">2026-11-05 09:30 · ohlcv-factor-quality · validation_net_sharpe<\/option><option value="session-old">/)
  // The kind switch narrows the list and the selection follows.
  const factors = page({ kind: 'factor' })
  assert.equal(count(factors, /<li><button type="button"(?: aria-current="true")? title=/g), 1)
  assert.match(factors, /aria-current="true" title="Momentum"/)
  assert.match(factors, /<option value="session-m" selected="">/)
  // A route to a Project picks its card; one without a Session says so once and falls back to the first card.
  assert.match(page({ project: 'momentum' }), /aria-current="true" title="Momentum"/)
  const missing = page({ project: 'idle' })
  assert.equal(count(missing, /This Project has no Session\./g), 1)
  assert.match(missing, /aria-current="true" title="Rotation desk"/)
  assert.match(page(undefined, [loaded('idle', 'Idle', 'factor', [])]), /No Session in this Workspace\./)
  assert.match(inChinese(() => page()), /<span class="run-object-kind">策略<\/span> · 2 个调优任务/)
})

test('a desk tuning a Factor Study and a Portfolio Study is listed under both kinds; a governed RL Session adds neither', () => {
  const both = { ...loaded('desk', 'Rotation desk', null, []), summary: { id: 'desk', name: 'Rotation desk', latestRunAt: null, library: { factors: [{ studyId: 'f' }], strategies: [{ studyId: 'p' }] } } as never }
  both.project = { ...project(dated('s-f', '2026-11-02T00:00:00Z'), dated('s-rl', '2026-11-04T00:00:00Z')), id: 'desk', name: 'Rotation desk', library: both.summary.library } as ProjectSnapshot
  both.project.sessions[0].session!.studyId = 'f'
  both.project.sessions[1].session!.studyId = 'rl'
  assert.deepEqual(tuningObjects([both]).map((o) => o.kinds), [['factor']])
  both.project.sessions[1].session!.studyId = 'p'
  assert.deepEqual(tuningObjects([both]).map((o) => o.kinds), [['factor', 'strategy']])
  for (const kind of ['factor', 'strategy'] as const) assert.match(page({ kind }, [both]), /aria-current="true" title="Rotation desk"><span class="run-object-name" translate="no">Rotation desk<\/span><span class="run-object-meta"><span class="run-object-kind">factor<\/span> · <span class="run-object-kind">strategy<\/span> · 2 tuning tasks/)
})

test('the task dropdown lists Sessions newest first and the chosen Session drives the page', () => {
  const p = workspace()[1].project!
  assert.deepEqual(sessionChoices(p.sessions).map((s) => s.session?.id), ['session-new', 'session-old'])
  assert.equal(taskLabel(p.sessions[0]), '2026-11-01 00:00 · ohlcv-factor-quality · validation_net_sharpe')
  const render = (initial?: TuningInitial) => renderToStaticMarkup(<ProjectTuning project={p} go={() => {}} initial={initial} />)
  const first = render()
  assert.match(first, /<select class="tn-task" aria-label="Tuning task" title="session-new">/)
  assert.match(first, /<span class="mono" translate="no">session-new<\/span>/)
  const switched = render({ session: 'session-old' })
  assert.match(switched, /<option value="session-new">[^<]*<\/option><option value="session-old" selected="">/)
  assert.match(switched, /title="session-old"/)
  assert.match(switched, /<span class="mono" translate="no">session-old<\/span>/)
  assert.doesNotMatch(switched, /translate="no">session-new<\/span>/)
  // An unknown Session id falls back to the newest.
  assert.match(render({ session: 'gone' }), /<option value="session-new" selected="">/)
})

// ------------------------------------------------------------------- status card

test('the status card states the Session, counts finished and failed attempts and shows the share as a bar', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(sessionProgress(session(), attempts), { state: 'open', total: 6, finished: 6, failed: 1, percent: 100, reason: null })
  assert.equal(sessionProgress(session({ session: { id: 's', status: 'completed' } }), attempts).state, 'finished')
  const stale = sessionProgress(session({ authority: { valid: false, issues: [{ message: 'Session is stale (study changed)' }] } }), attempts)
  assert.deepEqual([stale.state, stale.reason], ['stopped', 'Session is stale (study changed)'])
  const live = session()
  live.decisionMatrix!.trials![3] = trial('run-5', 5, 'REVERT', 0.012, { status: 'running' })
  const running = sessionProgress(live, attemptsOf(live))
  assert.deepEqual([running.state, running.finished, running.total], ['running', 5, 6])
  const html = view(session())
  assert.match(html, /<section class="tn-card tn-status" data-state="open" aria-label="Tuning open">/)
  assert.match(html, /<strong>Tuning open<\/strong><span class="tn-status-pct mono">100\.0%<\/span>/)
  assert.match(html, /6\/6 attempts finished · 1 failed/)
  assert.match(html, /role="progressbar" aria-label="Finished attempts" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"/)
  assert.match(renderToStaticMarkup(<StatusCard progress={stale} />), /<strong title="Session is stale \(study changed\)">Tuning stopped<\/strong>/)
  assert.match(renderToStaticMarkup(<StatusCard progress={running} />), /83\.3%/)
  assert.match(inChinese(() => view(session())), /<strong>调优未结束<\/strong>[\s\S]*6\/6 次尝试已结束 · 1 次失败/)
  // The attempt matrix and trial spend fold inside the card.
  assert.match(html, /<details class="tn-details"><summary>Attempt details<\/summary>[\s\S]*class="tn-spend"[\s\S]*class="tn-matrix"[\s\S]*<\/details><\/section>/)
})

test('a Session Core marks stale shows as stale on the Tuning page and needs a new Session; other damage still stops it', (t) => {
  withWindow(t)
  const harness = { code: 'session.harness-stale', message: 'Installed Harness differs from the Session baseline' }
  const stale = session({ authority: { valid: false, issues: [harness] }, stale: { code: harness.code, reason: harness.message } })
  assert.deepEqual([sessionProgress(stale, attemptsOf(stale)).state, sessionProgress(stale, attemptsOf(stale)).reason], ['stale', harness.message])
  const html = renderToStaticMarkup(<ProjectTuning project={project(stale)} go={() => {}} initial={{ trials: { data: trials() } }} />)
  assert.match(html, /<section class="tn-card tn-status" data-state="stale" aria-label="Session stale">/)
  assert.match(html, /<strong title="Installed Harness differs from the Session baseline">Session stale<\/strong>/)
  assert.match(html, /<div class="tn-status-stale" role="status"><p class="small">Installed Harness differs from the Session baseline<\/p><p class="small muted">Needs a new Session: Restart starts one for this Study\.<\/p><\/div>/)
  assert.match(inChinese(() => renderToStaticMarkup(<ProjectTuning project={project(stale)} go={() => {}} initial={{ trials: { data: trials() } }} />)), /<strong[^>]*>会话已过期<\/strong>[\s\S]*已安装的 Harness 与会话基线不一致[\s\S]*需要新会话/)
  // A completed Session stays finished; tampering beside the stale mark is not a stale Session but a stopped one.
  assert.equal(sessionProgress(session({ ...stale, session: { id: 's', status: 'completed' } }), []).state, 'finished')
  const tampered = session({ authority: { valid: false, issues: [harness, { code: 'session.fixed-modified', message: 'Session worktree files outside the editable closure changed' }] }, stale: stale.stale })
  assert.equal(sessionProgress(tampered, attemptsOf(tampered)).state, 'stopped')
  assert.doesNotMatch(renderToStaticMarkup(<StatusCard progress={sessionProgress(session(), attemptsOf(session()))} />), /tn-status-stale/)
})

// ------------------------------------------------------------------- parameter table

test('the parameter table takes its figures from session-trials, sorted by the objective in its direction', () => {
  const html = view(session(), { trials: { data: trials() } })
  assert.deepEqual(tableRuns(html), ['run-3', 'run-2', 'run-5', 'run-0', 'run-1', 'run-4'])
  assert.match(html, /<th scope="col" class="r" title="validation_mean_ic" aria-sort="descending"><button type="button" class="lib-sort">Objective value/)
  const leader = tableRow(html, 'run-3')
  assert.match(leader, /<td class="r num"><span class="run-figure">0\.0180<\/span><\/td><td class="r num"><span class="run-figure" data-sign="positive">\+25\.00%<\/span><\/td><td class="r num"><span class="run-figure">2\.250<\/span><\/td><td class="r num"><span class="run-figure">−5\.00%<\/span><\/td>/)
  // Columns: #, parameters, objective, total return, annualised Sharpe, max drawdown, action.
  assert.match(html, />Parameters<\/th><th[^>]*><button[^>]*>Objective value[\s\S]*?Total return[\s\S]*?Annualized Sharpe[\s\S]*?Max drawdown[\s\S]*?<th scope="col">Action<\/th>/)
  assert.doesNotMatch(html, />Sortino</)
  // Parameters: keys that differ from the baseline; a row with none shows the default keys, muted.
  assert.match(tableRow(html, 'run-2'), /<span class="tn-params mono" translate="no" title="[^"]*">quantiles=10<\/span>/)
  assert.match(tableRow(html, 'run-1'), /<span class="tn-params mono is-same" translate="no" title="Same parameters as the baseline\n[^"]*">window=2024-01-01–2024-12-31 · horizon=1 · quantiles=5<\/span>/)
  assert.match(tableRow(html, 'run-0'), /<span class="tn-params mono" translate="no" title="[^"]*">window=2024-01-01–2024-12-31 · horizon=1 · quantiles=5<\/span>/)
  // The # cell is the Run link with the decision glyph; the picks are highlighted.
  assert.match(tableRow(html, 'run-3'), /<a class="tn-seq" href="[^"]*view=run[^"]*" title="KEEP · succeeded · run-3"><svg[^>]*>[\s\S]*?<\/svg><span class="mono">3<\/span>/)
  assert.equal(count(html, /<tr class="is-open is-picked"/g), 3)
  assert.match(html, /Parameter combinations<\/h2><span class="small muted">6 rows<\/span>/)
  // A minimised objective sorts ascending.
  const minimized = trials(factorRows().map((r) => ({ ...r, objective: { ...r.objective, direction: 'minimize' } })))
  assert.deepEqual(tableRuns(view(session(), { trials: { data: minimized } })), ['run-1', 'run-0', 'run-5', 'run-2', 'run-3', 'run-4'])
  assert.doesNotMatch(html, HIDDEN)
})

test('figures a row does not publish show an em dash, never a zero', () => {
  const html = view(session(), { trials: { data: trials() } })
  assert.match(tableRow(html, 'run-5'), /<span class="run-figure">0\.0120<\/span><\/td><td class="r num"><span class="run-none">—<\/span><\/td><td class="r num"><span class="run-none">—<\/span><\/td><td class="r num"><span class="run-none">—<\/span><\/td>/)
  assert.match(tableRow(html, 'run-4'), /<td class="r num"><span class="run-none">—<\/span><\/td><td class="r num"><span class="run-none">—<\/span><\/td>/)
  assert.deepEqual(trialFigures(factorRows()[5]), { totalReturn: null, sharpe: null, maxDrawdown: null, sortino: null })
  // An older Core publishes rows with only the trial reference and sequence.
  const bare = view(session(), { trials: { data: trials([{ trial: { session: 'session-a', run: 'run-0' }, sequence: 0 }, { trial: { session: 'session-a', run: 'run-1' }, sequence: 1 }]) } })
  assert.deepEqual(tableRuns(bare), ['run-0', 'run-1'])
  assert.equal(count(bare, /<span class="run-none">—<\/span>/g), 10)
  // The Session's metric family says these are Factor trials, so each can still be applied.
  assert.equal(count(bare, /Apply these parameters/g), 2)
  assert.match(bare, /No trial of this Session publishes a curve\./)
})

test('parameter pairs compare published values with the baseline and format windows, lists and objects', () => {
  const rows = factorRows()
  assert.deepEqual(parameterPairs(rows[2], rows[0]), { pairs: [['quantiles', '10']], same: false })
  assert.deepEqual(parameterPairs(rows[1], rows[0]), { pairs: [['window', '2024-01-01–2024-12-31'], ['horizon', '1'], ['quantiles', '5']], same: true })
  assert.deepEqual(parameterPairs(rows[1], undefined).same, false)
  assert.deepEqual(parameterPairs({ ...rows[1], parameters: params({ costModel: { model: 'linear', baseCostBps: 5 }, universe: ['A', 'B', 'C'] }) }, rows[0]).pairs, [['universe', 'A,B,C'], ['costModel', '{"model":"linear","baseCostBps":5}']])
  assert.equal(parameterText(null), '—')
  assert.deepEqual(parameterPairs({ trial: { session: 's', run: 'r' }, sequence: 3 }, rows[0]).pairs.map(([k]) => k), ['window', 'universe', 'quantiles', 'horizon', 'diagnosticForwardBars'])
})

// ------------------------------------------------------------------- Apply and Restart

test('Apply on a Factor row opens the variant dialog with that trial reference and previews factor.variant without changes', async (t) => {
  withWindow(t)
  const rows = factorRows()
  const applied: unknown[] = []
  const cols = trialColumns({ rows, projectId: 'proj', family: 'factor', metric: 'validation_mean_ic', onApply: (trial) => applied.push(trial), applyReason: null })
  const button = cols.find((c) => c.id === 'apply')!.render(rows[3]) as ReactElement<{ onClick: () => void; disabled: boolean; children: string }>
  assert.equal(button.props.children, 'Apply these parameters')
  assert.equal(button.props.disabled, false)
  button.props.onClick()
  assert.deepEqual(applied, [{ session: 'session-a', run: 'run-3' }])
  // The open dialog names the trial and previews it.
  const html = actionsOn(<ProjectTuning project={project(session())} go={() => {}} initial={{ apply: rows[3].trial, trials: { data: trials(rows) } }} />)
  assert.match(html, /<dialog class="adialog" aria-label="Save as new study and run">[\s\S]*<h2>Save as new study and run<\/h2>/)
  assert.match(html, /<dt>Trial<\/dt><dd><span class="mono" translate="no" data-trial-session="session-a">run-3<\/span><\/dd>/)
  assert.match(html, /value="proj-variant"/)
  assert.equal(count(html, /<button type="button" class="abtn tn-apply" data-surface="tuning-apply" title="Creates a new Project from this trial: preview, then confirm\.">Apply these parameters<\/button>/g), 6)
  // The preview carries the exact trial reference, no changes and no working Session.
  assert.deepEqual(variantParams('ohlcv-factor-quality', 'proj-variant', undefined, 'session-a', rows[3].trial), { study: 'ohlcv-factor-quality', newProject: 'proj-variant', trial: { session: 'session-a', run: 'run-3' } })
  const sent: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ ok: true, data: { actionId: 'factor.variant' } }) })
  await previewStudyVariant(b, 'proj', variantParams('ohlcv-factor-quality', 'proj-variant', undefined, null, rows[3].trial))
  // The first preview leaves the cross-Project acknowledgement to the researcher.
  assert.deepEqual(sent, [{ actionId: 'factor.variant', project: 'proj', params: { study: 'ohlcv-factor-quality', newProject: 'proj-variant', trial: { session: 'session-a', run: 'run-3' } } }])
})

test('Portfolio rows have no Apply and show net figures with Sortino', () => {
  const rows = portfolioRows()
  assert.ok(rows.every(isPortfolioTrial))
  assert.ok(rows.every((r) => !isFactorTrial(r, 'portfolio')))
  // A failed Portfolio trial without figures is still a Portfolio row by its objective.
  assert.ok(isPortfolioTrial({ ...rows[0], validationNet: undefined, curveKind: undefined }))
  assert.ok(isFactorTrial(factorRows()[4], 'factor'))
  const html = view(session({}, 'portfolio'), { trials: { data: trials(rows) } })
  assert.doesNotMatch(html, /Apply these parameters|>Action</)
  assert.match(html, />Sharpe<span[^>]*><\/span><\/button>[\s\S]*?>Sortino</)
  assert.match(tableRow(html, 'run-2'), /<span class="run-figure">1\.2000<\/span><\/td><td class="r num"><span class="run-figure" data-sign="positive">\+7\.00%<\/span><\/td><td class="r num"><span class="run-figure">1\.400<\/span><\/td><td class="r num"><span class="run-figure">−3\.00%<\/span><\/td><td class="r num"><span class="run-figure">1\.800<\/span><\/td><\/tr>/)
  assert.deepEqual(tableRuns(html), ['run-2', 'run-1', 'run-0'])
})

test('read-only: Apply and Restart are disabled with the reason as their title; with actions on Restart opens session.start', (t) => {
  withWindow(t)
  const html = renderToStaticMarkup(<ProjectTuning project={project(session())} go={() => {}} initial={{ trials: { data: trials() } }} />)
  assert.match(html, /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" disabled="" title="Read-only session: actions are off\.">Restart<\/button>/)
  assert.equal(count(html, /<button type="button" class="abtn tn-apply" data-surface="tuning-apply" disabled="" title="Read-only session: actions are off\.">Apply these parameters<\/button>/g), 6)
  assert.doesNotMatch(html, /<dialog[^>]*>[^<]/)
  const on = actionsOn(<ProjectTuning project={project(session())} go={() => {}} initial={{ restart: true, trials: { data: trials() } }} />)
  assert.match(on, /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" title="Start a new Session for this Study: preview, then confirm\.">Restart<\/button>/)
  assert.match(on, /<dialog class="adialog" aria-label="Confirm Start session"><form class="adialog-body"[\s\S]*<h2[^>]*>Start session<\/h2>[\s\S]*ohlcv-factor-quality/)
  assert.match(inChinese(() => renderToStaticMarkup(<ProjectTuning project={project(session())} go={() => {}} initial={{ trials: { data: trials() } }} />)), /title="只读会话：操作已关闭。">重新发起<\/button>[\s\S]*>应用此参数<\/button>/)
})

// ------------------------------------------------------------------- fallback

test('when session-trials fails the backend reason shows and the table falls back to the decision matrix', () => {
  const html = view(session(), { trials: { error: 'Invalid trial reference' } })
  assert.equal(count(html, /<p class="small muted" role="alert">Core could not list the trials of this Session: <span class="mono">Invalid trial reference<\/span><\/p>/g), 2)
  assert.match(html, /<caption class="sr">Trials ranked by the Session objective<\/caption>/)
  assert.equal(count(html, /<tr class="is-open is-picked"/g), 3)
  assert.doesNotMatch(html, /Apply these parameters/)
  // The status card still counts from the Project snapshot.
  assert.match(html, /6\/6 attempts finished · 1 failed/)
  assert.match(view(session({ decisionMatrix: null }), { trials: { error: 'boom' } }), /No decision matrix rows for this Session\./)
  // While the read is pending the table and chart wait.
  const pending = view(session())
  assert.match(pending, /Curves compared<\/h2><\/header><div class="tn-curves-body"><p class="small muted" role="status">Loading…<\/p>/)
  assert.doesNotMatch(pending, /<table class="tbl lib-tbl tn-table">/)
})

// ------------------------------------------------------------------- curves

test('curves overlay every published trial curve: baseline dashed, picks marked, the hovered line on top', () => {
  const rows = factorRows()
  const label = (r: SessionTrialRow) => (r.sequence ? `#${r.sequence}` : 'Baseline')
  const { mode, lines } = trialLines(rows, label)
  assert.equal(mode, 'growth')
  assert.deepEqual(lines.map((l) => l.run), ['run-0', 'run-1', 'run-2', 'run-3', 'run-5'])
  assert.deepEqual(lines[3].points.map((p) => p.y), [1, 1.05, 1.18])
  const svg = renderToStaticMarkup(<TrialCurveChart mode="growth" lines={lines} width={600} height={280} focus="run-2" onFocus={() => {}} marked={['run-0', 'run-3']} />)
  assert.match(svg, /<svg class="tn-curves has-focus"[^>]*aria-label="Curves of 5 Session trials"/)
  assert.equal(count(svg, /<path class="tn-line/g), 5)
  assert.match(svg, /<path class="tn-line is-baseline is-marked"/)
  assert.match(svg, /<path class="tn-line is-marked"/)
  // The hovered line is drawn last and read out.
  assert.match(svg, /data-run="run-2"><path class="tn-line is-focus"[^]*<\/g><text class="tn-readout"[^>]*>#2 · 1\.1400<\/text>/)
  assert.match(svg, />2024-01-01<\/text><text[^>]*>2024-12-31<\/text><\/svg>$/)
  // No legend: the card has the chart and the data table only.
  const card = renderToStaticMarkup(<TrialCurvesCard rows={rows} labelOf={label} marked={[]} />)
  assert.match(card, /<h2 id="tn-curves">Curves compared<\/h2><span class="small muted">5 of 6 trials drawn<\/span>/)
  assert.doesNotMatch(card, /legend/)
  assert.equal(count(card, /<tr data-run=/g), 5)
  assert.match(card, /<tr data-run="run-3"><th scope="row">#3<\/th><td class="mono">3<\/td><td class="mono">1\.1800<\/td><\/tr>/)
  // Rank IC by horizon: validation points only, one line per trial, horizons on the x axis.
  const ic = rows.slice(0, 2).map((r, i) => ({ ...r, curveKind: 'rank-ic-by-horizon' as const, points: [1, 5, 10].flatMap((h) => [{ horizon: h, split: 'validation', meanRankIc: 0.01 * h + i / 100 }, { horizon: h, split: 'train', meanRankIc: 0.5 }]) }))
  const icLines = trialLines(ic, label)
  assert.equal(icLines.mode, 'rank-ic')
  assert.deepEqual(icLines.lines[1].points, [{ x: 1, y: 0.02 }, { x: 5, y: 0.060000000000000005 }, { x: 10, y: 0.11 }])
  const icSvg = renderToStaticMarkup(<TrialCurveChart mode="rank-ic" lines={icLines.lines} width={600} height={280} focus={null} onFocus={() => {}} marked={[]} />)
  assert.equal(count(icSvg, /<circle class="tn-dot"/g), 6)
  assert.match(icSvg, /text-anchor="middle">1<\/text><text[^>]*>5<\/text><text[^>]*>10<\/text><\/svg>$/)
  // Portfolio net growth draws the same way from `value` points.
  assert.equal(trialLines(portfolioRows(), label).mode, 'portfolio')
  assert.match(inChinese(() => renderToStaticMarkup(<TrialCurvesCard rows={rows} labelOf={label} marked={[]} />)), /各组合曲线对比<\/h2><span class="small muted">已绘制 5\/6 组<\/span>/)
})

test('a growth curve kind with no drawable line, or points without a readable time, says no curve instead of failing', () => {
  const label = (r: SessionTrialRow) => (r.sequence ? `#${r.sequence}` : 'Baseline')
  const undrawable = factorRows().map((r, i) => ({ ...r, points: [
    // One readable point per trial is not a line; the rest have a missing, empty or unreadable time.
    ...(i % 2 ? [{ timestamp: '2024-01-01T00:00:00', split: 'train', value: 1 }] : []),
    { split: 'validation', value: 1.1 }, { timestamp: '', split: 'validation', value: 1.2 }, { timestamp: 'not a time', split: 'validation', value: 1.3 },
  ] as SessionTrialRow['points'] }))
  const { mode, lines } = trialLines(undrawable, label)
  assert.equal(mode, 'growth')
  assert.deepEqual(lines, [])
  const card = renderToStaticMarkup(<TrialCurvesCard rows={undrawable} labelOf={label} marked={[]} />)
  assert.match(card, /<div class="tn-curves-body"><p class="small muted">No trial of this Session publishes a curve\.<\/p><\/div><\/section>$/)
  assert.doesNotMatch(card, /trials drawn|<svg|Data table/)
  assert.equal(renderToStaticMarkup(<TrialCurveChart mode="growth" lines={[]} width={600} height={280} focus={null} onFocus={() => {}} marked={[]} />), '')
  // The page around it renders too.
  const html = view(session(), { trials: { data: trials(undrawable) } })
  assert.match(html, /No trial of this Session publishes a curve\./)
  // A row whose unreadable points are dropped keeps its readable ones.
  const mixed = factorRows().slice(0, 1).map((r) => ({ ...r, points: [...growth(1.2), { timestamp: 'nope', split: 'validation', value: 9 }] as SessionTrialRow['points'] }))
  assert.deepEqual(trialLines(mixed, label).lines[0].points.map((p) => p.y), [1, 1.05, 1.2])
})

test('a route to a Project that turns out not to exist pins the first card once every Project has loaded', () => {
  // Nothing chosen: the first card shown is pinned.
  assert.equal(pinnedProject(null, 'desk', false), 'desk')
  // Still loading, or a known Project: the choice stands.
  assert.equal(pinnedProject('gone', 'desk', false), 'gone')
  assert.equal(pinnedProject('momentum', 'momentum', false), 'momentum')
  // Loaded and unknown: fall back to the first card, which then stays.
  assert.equal(pinnedProject('gone', 'desk', true), 'desk')
  assert.equal(pinnedProject('desk', 'desk', false), 'desk')
  // No card to pin keeps the choice.
  assert.equal(pinnedProject('gone', '', true), 'gone')
  const source = readFileSync(join(pkg, 'src/library/Tuning.tsx'), 'utf8')
  assert.match(source, /const unknown = chosen !== null && loading === 0 && !everything\.some\(\(o\) => o\.id === chosen\)/)
  assert.match(source, /const next = pinnedProject\(chosen, selected, unknown\)/)
})

// ------------------------------------------------------------------- attempts, matrix and figures (unchanged behaviour)

test('attempts list every Experiment in sequence after the baseline, copied from Core', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(attempts.map((a) => a.runId), ['run-0', 'run-1', 'run-2', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(attempts.map((a) => a.decision), ['BASELINE', 'REVERT', 'KEEP', 'KEEP', 'CRASH', 'REVERT'])
  assert.deepEqual(attempts.map((a) => a.value), [0.01, 0.008, 0.014, 0.018, null, 0.012])
  assert.deepEqual(attempts.map((a) => a.leaderValue), [null, 0.01, 0.01, 0.014, 0.018, 0.018])
  assert.deepEqual(attempts.filter((a) => a.leader).map((a) => a.runId), ['run-3'])
  // Only the capped decision matrix rows reach the fallback table.
  assert.deepEqual(attempts.filter((a) => a.inMatrix).map((a) => a.runId), ['run-0', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(decisionCounts(attempts), { BASELINE: 1, KEEP: 2, REVERT: 2, CRASH: 1, OTHER: 0 })
  assert.equal(drawable(attempts[4]), false)
})

test('older payloads without Experiments fall back to the matrix rows, and unknown verdicts stay visible in both languages', () => {
  const s = session({ experiments: [] })
  s.decisionMatrix!.trials![3] = trial('run-5', 5, 'PENDING', 0.012)
  const attempts = attemptsOf(s)
  assert.deepEqual(attempts.map((a) => a.runId), ['run-0', 'run-3', 'run-4', 'run-5'])
  assert.deepEqual(decisionCounts(attempts), { BASELINE: 1, KEEP: 1, REVERT: 0, CRASH: 1, OTHER: 1 })
  const html = renderToStaticMarkup(<MatrixLegend attempts={attempts} picks={[]} />)
  assert.match(html, /data-decision="OTHER"><svg[\s\S]*?<span>Other verdict<\/span>/)
  // The bucket name is not a Core word and has its own Chinese label.
  const chinese = inChinese(() => renderToStaticMarkup(<MatrixLegend attempts={attempts} picks={[]} />))
  assert.match(chinese, /data-decision="OTHER"><svg[\s\S]*?<span>其他判决<\/span>/)
  assert.doesNotMatch(chinese, /OTHER</)
})

test('picks start at baseline, leader and latest finished attempt; a pick past the limit names the attempt it released', () => {
  const attempts = attemptsOf(session())
  assert.deepEqual(defaultPicks(attempts), ['run-0', 'run-3', 'run-5'])
  assert.deepEqual(togglePick(['run-0', 'run-3'], 'run-3'), { picks: ['run-0'], released: null })
  assert.deepEqual(togglePick(['run-0'], 'run-2'), { picks: ['run-0', 'run-2'], released: null })
  const full = ['run-0', 'run-1', 'run-2', 'run-3']
  assert.equal(full.length, MAX_PICKS)
  assert.deepEqual(togglePick(full, 'run-5'), { picks: ['run-1', 'run-2', 'run-3', 'run-5'], released: 'run-0' })
  // A crashed pick is shown as picked but has no curve.
  assert.deepEqual(curveAttempts(attempts, ['run-4', 'run-3', 'run-0']).map((a) => a.runId), ['run-0', 'run-3'])
})

test('the matrix announces an attempt it released past the pick limit', () => {
  const attempts = attemptsOf(session())
  const quiet = renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={['run-1', 'run-2', 'run-3', 'run-5']} metric="validation_mean_ic" onToggle={() => {}} released={null} />)
  // The live region is always present, so the next change is read out.
  assert.match(quiet, /<p class="sr-only" role="status" aria-live="polite"><\/p>/)
  const html = renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={['run-1', 'run-2', 'run-3', 'run-5']} metric="validation_mean_ic" onToggle={() => {}} released="run-0" />)
  assert.match(html, /<p class="sr-only" role="status" aria-live="polite">Baseline unpicked: at most 4 attempts can be picked\.<\/p>/)
  const chinese = inChinese(() => renderToStaticMarkup(<AttemptMatrix attempts={attempts} picks={[]} metric="validation_mean_ic" onToggle={() => {}} released="run-1" />))
  assert.match(chinese, /role="status" aria-live="polite">已取消选择尝试 1：最多可选 4 次尝试。<\/p>/)
  assert.match(view(session()), /<p class="sr-only" role="status" aria-live="polite"><\/p>/)
})

test('the matrix shows decision glyph, word, objective value and leader per cell, plus counts and the trial spend', () => {
  const html = view(session())
  assert.equal(count(html, /<button type="button" class="tn-cell /g), 6)
  assert.deepEqual(pressed(html), ['run-0', 'run-3', 'run-5'])
  assert.match(html, /class="tn-cell is-keep is-leader is-picked" data-run="run-3"/)
  assert.match(html, /data-run="run-3"[^>]*>.*?<span class="tn-cell-value mono">0\.0180<\/span><span class="tn-cell-lead">leader<\/span>/)
  assert.match(html, /class="tn-cell is-crash" data-run="run-4"[^>]*aria-label="Attempt 4, CRASH, Run failed, validation_mean_ic —"/)
  assert.match(html, /data-run="run-0"[^>]*aria-label="Baseline, Run succeeded, validation_mean_ic 0\.0100"/)
  // Before the trial list arrives, attempts outside Core's capped matrix say so.
  assert.match(html, /data-run="run-1"[^>]*aria-label="Attempt 1, REVERT, validation_mean_ic 0\.0080, not listed in the ranked table"/)
  assert.equal(count(html, /not listed in the ranked table/g), 4)
  // Once the trial list names every attempt, no cell does.
  assert.doesNotMatch(view(session(), { trials: { data: trials() } }), /not listed in the ranked table/)
  for (const [d, n] of [['BASELINE', 1], ['KEEP', 2], ['REVERT', 2], ['CRASH', 1]] as const) assert.match(html, new RegExp(`data-decision="${d}"><svg[\\s\\S]*?data-count="${n}"`))
  assert.doesNotMatch(html, /data-decision="OTHER"><svg/)
  assert.match(html, /Picked for the curves and table: 3 of at most 4<\/span>/)
  // The declared selection split is named in the run chart's help.
  assert.equal(count(html, /Values are in-sample on the validation split, the selection split Core declares for this Study\./g), 1)
  assert.doesNotMatch(html, HIDDEN)
  assert.doesNotMatch(html, /<form|<input/)
})

test('an undeclared selection split is never named, in either language', () => {
  for (const s of [session({ selectionIntegrity: { selectionSplit: 'unspecified', candidateTrials: 5 } }, 'generic'), session({ selectionIntegrity: undefined }, 'generic')]) {
    const html = view(s)
    assert.equal(count(html, /Core declares no selection split for this Study\./g), 1)
    assert.doesNotMatch(html, /in-sample|selection split[^.]*declares for|validation split/)
    const chinese = inChinese(() => view(s))
    assert.equal(count(chinese, /Core 未为此研究声明选择数据段。/g), 1)
    assert.doesNotMatch(chinese, /样本内|验证集/)
  }
  const declared = inChinese(() => view(session()))
  assert.equal(count(declared, /数值为 Core 为此研究声明的选择数据段（验证集）上的样本内结果。/g), 1)
  assert.doesNotMatch(declared, /validation 数据段/)
  assert.match(renderToStaticMarkup(<AttemptRunChart attempts={attemptsOf(session())} metric="primary_eligible_event_count" split={null} />), /Core declares no selection split for this Study\./)
})

test('picks held by the page outlive a remount; attempts no longer listed drop out and an empty pick set stays empty', () => {
  const html = view(session(), { picks: ['run-1', 'run-2', 'run-gone'], onPicks: () => {} })
  assert.deepEqual(pressed(html), ['run-1', 'run-2'])
  assert.match(html, /Picked for the curves and table: 2 of at most 4; 2 not listed in the ranked table<\/span>/)
  // With the trial list loaded, the picks are highlighted in the parameter table.
  const listed = view(session(), { picks: ['run-1', 'run-2', 'run-gone'], onPicks: () => {}, trials: { data: trials() } })
  assert.equal(count(listed, /<tr class="is-open is-picked"/g), 2)
  assert.match(listed, /Picked for the curves and table: 2 of at most 4<\/span>/)
  assert.deepEqual(pressed(view(session(), { picks: [], onPicks: () => {} })), [])
  // Until the user picks, the page shows the opening picks.
  assert.deepEqual(pressed(view(session(), { picks: undefined, onPicks: () => {} })), ['run-0', 'run-3', 'run-5'])
  assert.match(inChinese(() => view(session(), { picks: ['run-1'], onPicks: () => {} })), /已选入曲线和表格：1 个，最多 4 个；1 个不在排名表中/)
})

test('a Session whose decision matrix Core could not publish still shows its attempts and the trial spend', () => {
  const html = view(session({ decisionMatrix: null }))
  assert.doesNotMatch(html, /no recorded trials/)
  assert.equal(count(html, /<button type="button" class="tn-cell /g), 5)
  assert.match(html, /Session candidate attempts \(excluding baseline\): 5; family Run executions \(including baseline and repeats\): 9/)
  assert.match(html, /5 cells shown\./)
  assert.doesNotMatch(html, /id="tn-counters"/)
  const empty = view(session({ experiments: [], decisionMatrix: null }))
  assert.match(empty, /This Session has no recorded trials yet\./)
  assert.doesNotMatch(empty, /class="tn-details"/)
})

test('the trial spend line reads Core counts in order and stays one well-formed sentence', () => {
  const html = inChinese(() => renderToStaticMarkup(<><TrialSpend session={session()} shown={6} /><AttemptMatrix attempts={attemptsOf(session())} picks={[]} metric="validation_mean_ic" onToggle={() => {}} released={null} /></>))
  assert.match(html, /会话候选尝试（不含基线）：5；研究族运行次数（含基线及重复执行）：9/)
  for (const word of ['基线', '保留', '还原', '崩溃', '最佳']) assert.ok(html.includes(word), word)
  const none = renderToStaticMarkup(<TrialSpend session={{}} shown={0} />)
  assert.match(none, /<span>Core publishes no attempt count for this Session<\/span>/)
  assert.doesNotMatch(none, /\.\./)
  const noneZh = inChinese(() => renderToStaticMarkup(<TrialSpend session={{}} shown={0} />))
  assert.match(noneZh, /<span>Core 没有发布此会话的尝试次数<\/span>/)
  assert.doesNotMatch(noneZh, /。。/)
  const familyOnly = { selectionIntegrity: { researchFamily: { id: 'fam', uniqueSourceTrials: 6, totalExecutions: 9, trialCountAssumption: 'distinct-source', reproducible: true } } }
  assert.match(renderToStaticMarkup(<TrialSpend session={familyOnly} shown={0} />), /Core publishes no attempt count for this Session; family Run executions \(including baseline and repeats\): 9/)
  // A capped view says how many cells it shows; one attempt is singular.
  assert.match(renderToStaticMarkup(<TrialSpend session={session()} shown={4} />), /4 cells shown\./)
  assert.match(renderToStaticMarkup(<TrialSpend session={{ selectionIntegrity: { candidateTrials: 0 } }} shown={1} />), /excluding baseline\): 0/)
  // The complete matrix scope is authoritative; a partial Experiment list is not.
  const scoped = { decisionMatrix: { scope: { trialLimit: 3, totalCandidateTrials: 7, displayedCandidateTrials: 3, omittedCandidateTrials: 4 } }, experiments: [experiment(1, 'KEEP', 0.01, 0.01)] }
  assert.match(renderToStaticMarkup(<TrialSpend session={scoped} shown={8} />), /excluding baseline\): 7/)
  const listed = { experiments: [experiment(1, 'KEEP', 0.01, 0.01), experiment(2, 'REVERT', 0.01, 0.01), experiment(3, 'KEEP', 0.02, 0.01)] }
  assert.match(renderToStaticMarkup(<TrialSpend session={listed} shown={4} />), /Core publishes no attempt count/)
})

test('overlaid curves draw the full published curve of each pick, test only past the shared gate, and say what the level is', () => {
  const attempts = attemptsOf(session())
  const drawn = curveAttempts(attempts, ['run-5', 'run-0', 'run-3'])
  const pts = (seed: number, test: number): FactorCumulativePoint[] => [
    { timestamp: '2026-01-01', split: 'train', role: 'train', low: 1, middle: 1, high: 1, spread: 1 + seed },
    { timestamp: '2026-02-01', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.1 + seed },
    { timestamp: '2026-02-02', split: 'validation', role: 'selection', low: 1, middle: 1, high: 1, spread: 1.2 + seed },
    { timestamp: '2026-03-01', split: 'test', role: 'test', low: 1, middle: 1, high: 1, spread: test },
  ]
  const sealed = (seed: number) => ({ protocol: { testRole: 'sealed' }, summary: { validation: {} as never, testAudit: null }, points: pts(seed, 9876.5) })
  const comparison: Comparison = { status: 'comparable', runs: drawn.map((a) => ({ id: a.runId } as HistoryRun)), differences: [], runDifferences: [], metrics: [], factors: [sealed(0), sealed(0.01), sealed(0.02)], trialFamilies: null }
  const html = renderToStaticMarkup(<CurveFigure comparison={comparison} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(html, /data-letter="A"><strong class="mono">A<\/strong> Baseline \(grey\)/)
  assert.match(html, /data-letter="B"><strong class="mono">B<\/strong> Attempt 3, KEEP \(solid\)/)
  assert.match(html, /data-letter="C"><strong class="mono">C<\/strong> Attempt 5, REVERT \(dashed\)/)
  // Train and validation are drawn as published (three points each); the sealed test point never is.
  assert.equal(count(html, /<td>train, validation<\/td><td class="mono">3<\/td>/g), 3)
  assert.match(html, /<td class="mono">1\.2200<\/td>/)
  assert.doesNotMatch(html, HIDDEN)
  // The level is named for what it is: a growth multiple compounded from the first published bar, train included.
  assert.match(html, /Level at the last drawn point \(growth multiple compounded from the first published bar\)/)
  assert.match(html, /<caption class="small muted">Drawn curves: each level is a growth multiple compounded from the first published bar<\/caption>/)
  // The subtitle is a label: the spread, then the splits drawn; no sentence.
  assert.match(html, /<p>Long-short · train · validation<\/p>/)
  assert.doesNotMatch(html, /Cumulative [^<]*growth multiple, compounded/)
  // Core names the compared spread's groups: the subtitle says which spread instead of the generic long-short.
  const named: Comparison = { ...comparison, factors: comparison.factors!.map((f) => ({ ...f, groups: 3, long: 'Q3', short: 'Q1' })) }
  assert.match(renderToStaticMarkup(<CurveFigure comparison={named} drawn={drawn} projectId="proj" tr={en} />), /<p>Q3−Q1 · train · validation<\/p>/)
  // Runs that publish different groups, or only some of them, never take the first Run's groups: the generic label.
  const partitioned = (...names: ([string, string] | null)[]): Comparison => ({ ...comparison, factors: comparison.factors!.map((f, i) => (names[i] ? { ...f, groups: 5, long: names[i]![0], short: names[i]![1] } : f)) })
  for (const mixed of [partitioned(['Q3', 'Q1'], ['Q5', 'Q1'], ['Q5', 'Q1']), partitioned(['Q3', 'Q1'], ['Q3', 'Q1'], null)]) {
    const page = renderToStaticMarkup(<CurveFigure comparison={mixed} drawn={drawn} projectId="proj" tr={en} />)
    assert.match(page, /<p>Long-short · train · validation<\/p>/)
    assert.doesNotMatch(page, /Q3−Q1|Q5−Q1/)
  }
  assert.doesNotMatch(html, /split only|Last published level/)
  // Overlap is stated as conditional on the horizon, not as a fact of every Run.
  assert.match(html, /with a horizon above 1 bar the forward returns overlap, which can overstate compounded growth/)
  assert.doesNotMatch(html, /Gross of costs, overlapping forward returns/)
  assert.match(html, /href="[^"]*view=compare[^"]*"/)
  // An audited, visible-diagnostic test split passes the shared gate and is drawn with the rest.
  const visible = { protocol: { testRole: 'visible-diagnostic' }, summary: { validation: {} as never, testAudit: {} as never }, points: pts(0, 1.5) }
  const audited = renderToStaticMarkup(<CurveFigure comparison={{ ...comparison, factors: [visible, sealed(0.01), sealed(0.02)] }} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(audited, /<td>train, validation, test<\/td><td class="mono">4<\/td><td class="mono">1\.5000<\/td>/)
  assert.equal(count(audited, /<td>train, validation<\/td><td class="mono">3<\/td>/g), 2)
  assert.match(audited, /<p>Long-short · train · validation · test<\/p>/)
  // Split names are Chinese words inside Chinese text.
  const chinese = inChinese(() => renderToStaticMarkup(<CurveFigure comparison={comparison} drawn={drawn} projectId="proj" tr={zh} />))
  assert.equal(count(chinese, /<td>训练集、验证集<\/td>/g), 3)
  assert.match(chinese, /<p>多空 · 训练集 · 验证集<\/p>/)
  assert.doesNotMatch(chinese, /validation|train/)
  const refused = renderToStaticMarkup(<CurveFigure comparison={{ ...comparison, status: 'not-comparable', differences: [{ field: 'datasetId', reason: 'differs', values: [], runs: [1] }] }} drawn={drawn} projectId="proj" tr={en} />)
  assert.match(refused, /Core marks these Runs not comparable \(datasetId\)\./)
  assert.doesNotMatch(refused, /<svg/)
})

test('without per-attempt curves the comparison figure says so and keeps the run chart', () => {
  const s = session({}, 'portfolio')
  const attempts = attemptsOf(s)
  const html = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={defaultPicks(attempts)} family="portfolio" />)
  assert.match(html, /This lane publishes no per-attempt curve\./)
  const unknown = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={defaultPicks(attempts)} family={null} />)
  assert.match(unknown, /Core publishes no metric family for this Session\./)
  const few = renderToStaticMarkup(<OverlaidCurves projectId="proj" attempts={attempts} picks={['run-4', 'run-3']} family="factor" />)
  assert.match(few, /Pick two to four finished attempts/)
  const table = renderToStaticMarkup(<AttemptRunChart attempts={attempts} metric="validationMeanNetSharpe" split="validation" />)
  assert.match(table, /<tr data-run="run-4"><th scope="row">Attempt 4<\/th><td>CRASH<\/td><td class="mono">—<\/td><td class="mono">0\.0180<\/td><\/tr>/)
  assert.equal(count(table, /<tr data-run=/g), 6)
})

test('the run chart places Core values only: squares, a crash cross, the leader ring and one step line', () => {
  const attempts = attemptsOf(session())
  const svg = renderToStaticMarkup(<AttemptChart attempts={attempts} width={600} height={240} tr={en} />)
  assert.equal(count(svg, /<rect class="tn-pt /g), 5)
  assert.equal(count(svg, /<path class="tn-pt is-crash"/g), 1)
  assert.equal(count(svg, /<circle class="tn-pt-ring"/g), 1)
  const step = /<path class="tn-step" d="([^"]+)" data-series="leader"/.exec(svg)?.[1] ?? ''
  assert.equal(count(step, /M/g), 1)
  assert.equal(count(step, /H/g), 5)
  assert.match(svg, /aria-label="Objective value of 6 attempts in sequence order/)
  assert.match(renderToStaticMarkup(<AttemptChart attempts={attempts.map((a) => ({ ...a, value: null, leaderValue: null }))} width={600} height={240} tr={(e, z) => translate('en', e, z)} />), /No attempt has a published objective value yet\./)
})

test('every attempt cell keeps a visible keyboard focus ring, the leader included', () => {
  const css = readFileSync(join(pkg, 'src/library/tuning.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }))
  // A state rule that sets an outline replaces the focus ring whenever a cell in that state has focus.
  for (const r of rules.filter((r) => /\.tn-cell(?![\w-])/.test(r.selector) && !r.selector.includes(':focus-visible'))) assert.doesNotMatch(r.body, /outline/, r.selector)
  const body = (selector: string) => rules.find((r) => r.selector === selector)?.body ?? ''
  assert.match(body('.tn-cell:focus-visible'), /outline: var\(--focus-ring\)/)
  // The leader ring is a 2px shadow; on the leader the focus ring sits clear outside it, so both stay visible.
  assert.match(body('.tn-cell.is-leader'), /box-shadow: 0 0 0 2px var\(--signal-graphic\)/)
  assert.match(body('.tn-cell.is-leader.is-picked'), /box-shadow: 0 0 0 2px var\(--signal-graphic\), inset 0 -3px 0 var\(--text\)/)
  const offset = Number(/outline-offset: (\d+)px/.exec(body('.tn-cell.is-leader:focus-visible'))?.[1] ?? 0)
  assert.ok(offset >= 4, `leader focus ring offset ${offset}px must clear the 2px leader ring`)
})

test('the tuning page reuses the run history list pane, which collapses at narrow widths, and adds no phone rule of its own', () => {
  const css = readFileSync(join(pkg, 'src/library/tuning.css'), 'utf8')
  assert.doesNotMatch(css, /@media/)
  assert.match(readFileSync(join(pkg, 'src/library/runHistory.css'), 'utf8'), /@media \(max-width: 900px\) \{\s*\.run-split \{ grid-template-columns: minmax\(0, 1fr\); \}/)
  assert.match(page(), /<div class="run-split tn-split"><nav class="run-objects tn-objects"/)
})
