import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot, SessionSnapshot, SessionTrialRow, StrategyLineage, StrategyRoute, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { previewAction, START_ID } from '../src/actions/candidateApi'
import { ConvertStrategyDialog, mandateFrom } from '../src/actions/ConvertStrategyDialog'
import { StartSessionDialog } from '../src/actions/StartSessionDialog'
import { formDefaults } from '../src/actions/strategyMandate'
import type { ActionsBootstrap, CatalogSession } from '../src/actions/types'
import { setLanguage } from '../src/i18n'
import { ProjectTuning } from '../src/library/Tuning'
import { pickSession, staleReasonOf } from '../src/pages/FactorEditor'
import { SessionRecovery } from '../src/pages/FactorEditorState'
import { launchRestart } from '../src/pages/factorVariant'
import { ChangeParameters, loadDeskConversion } from '../src/pages/strategy/ChangeParameters'
import { deskConversion, nextDeskId } from '../src/pages/strategy/deskMandate'
import { StrategyPage } from '../src/pages/strategy/Strategy'
import { StrategyCode } from '../src/pages/strategy/StrategyCode'
import { StrategyOrigin } from '../src/pages/strategy/StrategyOrigin'
import { StrategyTuning } from '../src/pages/strategy/StrategyTuning'
import { StrategyVersions } from '../src/pages/strategy/StrategyVersions'

const SRC = resolve(process.cwd(), 'studio-app/src')
const STUDY = 'ohlcv-portfolio-quality'
const R0 = 'run-20261201T000000000000Z-000000000000'
const R1 = 'run-20261201T010000000000Z-111111111111'
const R2 = 'run-20261201T020000000000Z-222222222222'
const S1 = 'session-20261201T000000000000Z-aaaaaaaaaaaa'
// Test-split sentinel: it may never reach the markup.
const HIDDEN = /98765|87654/

const pointer = (runId: string, value: number) => ({ runId, value, metric: 'validation_net_sharpe', sourceHash: 'f'.repeat(64) })
const experiment = (sequence: number, verdict: string, runId: string, value: number, completedAt: string) => ({
  id: `exp-000${sequence}-${runId.slice(-12)}`, sequence, verdict, hypothesis: `Desk move ${sequence}.`, leaderValue: 1.1, candidateValue: value, improvement: null, runId, completedAt, path: '/x',
})
const run = (id: string, startedAt: string, value: number) => ({
  id, status: 'succeeded', studyId: STUDY, subject: { kind: 'factor', name: 'portfolio-factor' }, primaryMetric: 'validation_net_sharpe', primaryValue: value, startedAt, summary: '',
  history: { primaryMetric: 'validation_net_sharpe', primaryValue: value }, metrics: { testNetSharpe: 98765 },
})
const deskSession = {
  id: S1, studyId: STUDY, status: 'active',
  session: { id: S1, studyId: STUDY, status: 'active', createdAt: '2026-12-01T00:30:00+00:00', baseline: pointer(R0, 1.1), leader: pointer(R1, 1.3) },
  selectionIntegrity: { candidateTrials: 2, researchFamily: { uniqueSourceTrials: 4 } },
  experiments: [experiment(1, 'KEEP', R1, 1.3, '2026-12-01T01:05:00+00:00'), experiment(2, 'REVERT', R2, 1.2, '2026-12-01T02:05:00+00:00')],
} as unknown as SessionSnapshot
// The desk also carries its Factor Study; Strategy functions act on the Portfolio Study only.
const factorSession = { id: 'session-factor', studyId: 'ohlcv-factor-quality', status: 'active', session: { id: 'session-factor', studyId: 'ohlcv-factor-quality', status: 'active' } } as unknown as SessionSnapshot

function desk(sessions: SessionSnapshot[] = [deskSession, factorSession], studyId: string | null = STUDY): ProjectSnapshot {
  return {
    id: 'desk', name: 'Desk', description: 'Q',
    studies: [
      { id: STUDY, name: 'P', description: '', subjectKind: 'factor', primaryMetric: 'validation_net_sharpe', direction: 'maximize' },
      { id: 'ohlcv-factor-quality', name: 'F', description: '', subjectKind: 'factor', primaryMetric: 'validation_mean_ic', direction: 'maximize' },
    ],
    runs: [run(R0, '2026-12-01T00:00:00+00:00', 1.1), run(R1, '2026-12-01T01:00:00+00:00', 1.3), run(R2, '2026-12-01T02:00:00+00:00', 1.2)],
    sessions,
    portfolioExplorer: { run: { id: R1 }, parameterNeighborhood: { available: true, policy: { configurationCount: 9, baseConfigurationId: 'base' }, validation: { configurations: [{ id: 'raw-best', netSharpe: 98765 }] }, test: { configurations: [{ netSharpe: 87654 }] } } },
    library: { factors: [], strategies: [{ state: 'Backtested', studyId, updatedAt: null, points: [] }] },
  } as unknown as ProjectSnapshot
}

const OFF = { projects: [] } as unknown as WorkspaceSummary
const ON = { projects: [], actions: { enabled: true, token: 't', tokenHeader: 'X', catalog: '' } } as unknown as WorkspaceSummary
const bootstrap: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Token', catalog: '' }

function withWindow<T>(hash: string, render: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash, search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout } })
  try { return render() } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
}
const html = (workspace: WorkspaceSummary, node: ReactNode, hash = '') =>
  withWindow(hash, () => renderToStaticMarkup(<ActionsProvider workspace={workspace} routeKey="strategy" go={() => {}} refresh={() => {}}>{node}</ActionsProvider>))
function inChinese<T>(run: () => T): T {
  setLanguage('zh')
  try { return run() } finally { setLanguage('en') }
}
/** Studio's routes answered in memory; every request is recorded with its JSON body. */
async function withServer<T>(answer: (url: string, body: unknown) => unknown, run: () => Promise<T>): Promise<{ value: T; calls: { url: string; body: unknown }[] }> {
  const calls: { url: string; body: unknown }[] = []
  const previous = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, body })
    return new Response(JSON.stringify(answer(url, body)), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try { return { value: await run(), calls } } finally {
    globalThis.fetch = previous
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else delete (globalThis as { window?: unknown }).window
  }
}

// ------------------------------------------------------------------------------------------------ Code tab

test('the Strategy page has a Code tab that opens the Portfolio Study candidate editor, in both languages', () => {
  setLanguage('en')
  const page = html(OFF, <StrategyPage project={desk()} go={() => {}} />, '#tab-code')
  for (const word of ['Backtest', 'Code', 'Versions', 'Tuning', 'Analyses']) assert.ok(page.includes(`${word}</button>`), word)
  assert.match(page, /aria-selected="true"[^>]*class="wb-tab"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Code</)
  assert.match(page, /aria-label="Candidate editor"/)
  // The editor is bound to the Portfolio Study's Session, never the desk's Factor Study.
  assert.match(page, new RegExp(`<span class="mono" translate="no">${STUDY}</span>`))
  assert.ok(page.includes(S1))
  assert.doesNotMatch(page, /session-factor/)
  // Read-only without actions: the reason and the enable command, no live controls.
  assert.match(page, /Read-only\. Actions are off\./)
  assert.match(page, />Copy command<\/button>/)
  assert.doesNotMatch(page, />Run backtest<\/button>/)
  assert.match(inChinese(() => html(OFF, <StrategyPage project={desk()} go={() => {}} />, '#tab-code')), />代码<\/button>/)
})

test('with actions on, the Code tab names the counted evaluation Run backtest and keeps it blocked until the catalog answers', () => {
  setLanguage('en')
  const page = html(ON, <StrategyCode project={desk()} />)
  assert.match(page, /<button type="button" class="abtn abtn--primary" aria-disabled="true"[^>]*title="Checking what can run…">Run backtest<\/button>/)
  assert.match(page, /aria-label="Save" aria-disabled="true"/)
  assert.match(page, /aria-label="Check" aria-disabled="true"/)
  // The confirm dialog carries the page's name; the Factor parameter panel and its example hypothesis are absent.
  assert.match(page, /<dialog class="adialog" aria-label="Run backtest">/)
  assert.match(page, /<dialog class="adialog" aria-label="Restart session">/)
  assert.doesNotMatch(page, /Run analysis|sp-title|20-bar lookback/)
  assert.doesNotMatch(page, HIDDEN)
  assert.match(inChinese(() => html(ON, <StrategyCode project={desk()} />)), />运行回测<\/button>/)
})

test('a desk without a Portfolio Study shows the blocking reason instead of an editor', () => {
  const page = html(ON, <StrategyCode project={desk([], null)} />)
  assert.match(page, /This Project has no Portfolio Study\./)
  assert.doesNotMatch(page, /Candidate editor/)
  assert.match(inChinese(() => html(ON, <StrategyCode project={desk([], null)} />)), /此项目没有组合研究。/)
})

const STALE = `Blocked: Session ${S1} is stale; run aq session show ${S1} to see why (dataset hash changed)`
const catalogSession = (session: string, available: boolean, blockedBy: string | null = null) => ({ session, available, blockedBy }) as unknown as CatalogSession

test('a stale Portfolio Session is recovered, not a dead end: the reason, Restart, and the fresh Session preferred afterwards', () => {
  const stale = catalogSession(S1, false, STALE)
  const busy = catalogSession('session-fresh', false, 'Blocked: job j is already running in this Project.')
  const ready = catalogSession('session-ready', true)
  // Recovery prefers the fresh Session that a restart left beside the stale one; the Factor page keeps its first-listed pick.
  assert.equal(pickSession([stale, busy], true), busy)
  assert.equal(pickSession([stale, busy], false), stale)
  assert.equal(pickSession([stale, ready], false), ready)
  assert.equal(pickSession([stale], true), stale)
  assert.equal(pickSession([], true), null)
  // The stale reason comes from the catalog block or the candidate read, and only a stale block counts.
  assert.equal(staleReasonOf(stale, null), STALE)
  assert.equal(staleReasonOf(null, { editable: false, blockedReason: STALE }), STALE)
  assert.equal(staleReasonOf(busy, { editable: false, blockedReason: 'Blocked: the candidate is not editable.' }), null)
  assert.equal(staleReasonOf(ready, { editable: true }), null)
  const recovery = renderToStaticMarkup(<SessionRecovery reason={STALE} actions command="aq studio serve --allow-actions" onRestart={() => {}} carriesDraft />)
  assert.match(recovery, /Stale session: dataset hash changed/)
  assert.match(recovery, /title="Carries your unsaved source to the new Session\."[^>]*>Restart session</)
  // The editor wires recovery only where the page asks for it, blocks Save, Check and Run with one reason, and carries a dirty draft.
  const editor = readFileSync(resolve(SRC, 'pages/FactorEditor.tsx'), 'utf8')
  assert.match(editor, /const staleReason = recover && state\.mode === 'on' \? staleReasonOf\(picked, doc\) : null/)
  assert.match(editor, /: staleReason \? 'Restart the session to save or run\.'/)
  assert.match(editor, /= editorRunReason\(\{ mode: state\.mode, catalog, activeJob, staleReason, picked, dirty, load, conflict, hypProblem, phase \}\)/)
  assert.match(editor, /const saveReason = staleReason\s*\? 'Restart the session to save or run\.'/)
  assert.match(editor, /const checkReason = staleReason \? 'Restart the session to save or run\.'/)
  assert.match(editor, /draft=\{staleReason && dirty && doc && sessionId \? \{ restartFrom: sessionId, baseSha256: doc\.sha256, source: draft \} : undefined\}/)
  assert.match(readFileSync(resolve(SRC, 'pages/strategy/StrategyCode.tsx'), 'utf8'), /<SessionCandidateEditor project=\{project\} studyId=\{studyId\} recover /)
  assert.doesNotMatch(readFileSync(resolve(SRC, 'pages/FactorEditor.tsx'), 'utf8'), /<SessionCandidateEditor project=\{project\} studyId=\{study\.run\.studyId\} study=\{study\} recover/)
})

test('Restart with a draft previews the draft and confirms the original inputs, behind the second confirmation', async () => {
  const draft = { restartFrom: S1, baseSha256: 'a'.repeat(64), source: 'def compute_factor(panel):\n    return panel["close"]\n' }
  const inputs = { study: STUDY, ...draft }
  const { calls } = await withServer((url, body) => url === '/api/v1/actions/preview'
    ? { ok: true, data: { actionId: START_ID, project: 'desk', params: { study: STUDY, restartFrom: S1, baseSha256: draft.baseSha256, sourceSha256: 'b'.repeat(64), sourceBytes: 52 }, commandHash: 'h' } }
    : { ok: true, data: { jobId: 'job-1', echo: body } }, async () => {
    const preview = await previewAction(bootstrap, START_ID, 'desk', inputs)
    return launchRestart(bootstrap, preview, inputs, true)
  })
  assert.deepEqual(calls.map((c) => c.url), ['/api/v1/actions/preview', '/api/v1/actions'])
  assert.deepEqual(calls[0].body, { actionId: START_ID, project: 'desk', params: inputs })
  assert.deepEqual(calls[1].body, { actionId: START_ID, project: 'desk', params: inputs, confirm: true, commandHash: 'h', secondConfirm: true })
  // The dialog uses that path for a draft and the plain echo otherwise; Confirm is disabled until the preview and the tick.
  const dialog = readFileSync(resolve(SRC, 'actions/StartSessionDialog.tsx'), 'utf8')
  assert.match(dialog, /isDraftRestart\(inputs\) \? launchRestart\(bootstrap, ready, inputs, second\) : launchPreviewed\(bootstrap, ready, second\)/)
  const markup = withWindow('', () => renderToStaticMarkup(<StartSessionDialog project={desk()} bootstrap={bootstrap} studyId={STUDY} draft={draft} onClose={() => {}} onLaunched={() => {}} />))
  assert.match(markup, /Checking preconditions and building the command…/)
  assert.match(markup, /<button type="submit" class="abtn abtn--primary" disabled=""/)
})

// ------------------------------------------------------------------------------------------------ Versions

test('Versions lists the Portfolio Study code versions with validation values and Run links, beside the backtest history', () => {
  setLanguage('en')
  const page = html(OFF, <StrategyVersions project={desk()} go={() => {}} />)
  assert.match(page, /role="radio" aria-checked="true"[^>]*>Code versions</)
  assert.match(page, new RegExp(`Versions of Study ${STUDY}`))
  assert.match(page, />V1</)
  assert.match(page, />V2</)
  assert.match(page, /Desk move 2\./)
  // Each version opens its own Run, not the Factor page; other factor Studies are not listed on a desk.
  assert.ok(page.includes(`<a href="/?view=run&amp;project=desk&amp;id=${R1}">Show its evidence</a>`))
  assert.match(page, /\+1\.3000/)
  assert.doesNotMatch(page, /ohlcv-factor-quality|view=factor/)
  assert.doesNotMatch(page, HIDDEN)
  const history = html(OFF, <StrategyVersions project={desk()} go={() => {}} initial="backtests" />)
  assert.match(history, /role="radio" aria-checked="true"[^>]*>Backtests</)
  assert.doesNotMatch(history, /Versions of Study/)
  assert.match(inChinese(() => html(OFF, <StrategyVersions project={desk()} go={() => {}} />)), />代码版本<[\s\S]*>回测记录</)
  assert.match(html(OFF, <StrategyVersions project={desk([], null)} go={() => {}} />), /This Project has no Portfolio Study\./)
})

// ------------------------------------------------------------------------------------------------ Tuning

const portfolioRow = (n: number): SessionTrialRow => ({
  trial: { session: S1, run: `run-${n}` }, sequence: n, experimentId: n ? `exp-${n}` : null, role: n ? 'candidate' : 'baseline', verdict: n ? 'KEEP' : null,
  status: 'succeeded', sourceHash: `hash-${n}`, objective: { metric: 'validation_net_sharpe', direction: 'maximize' }, objectiveValue: 1 + n / 10,
  parameters: { window: { start: '2024-01-01T00:00:00', end: '2024-12-31T00:00:00' }, universe: ['AAPL', 'SPY'] }, hypothesis: n ? `Desk move ${n}.` : 'Fixed Session baseline',
  curveKind: 'portfolio-net-growth', points: [{ timestamp: '2024-08-01T00:00:00', split: 'validation', value: 1 }, { timestamp: '2024-12-31T00:00:00', split: 'validation', value: 1.1 }],
  validationNet: { totalReturn: 0.05, sharpe: 1.2 + n / 10, maximumDrawdown: -0.03, sortino: 1.8 },
}) as unknown as SessionTrialRow

test('Tuning shows the Portfolio Study Session attempts with Restart and keeps the raw neighborhood withheld', () => {
  setLanguage('en')
  const off = html(OFF, <StrategyTuning project={desk()} />)
  assert.match(off, /<h2 class="type-section" id="strategy-attempts">Session attempts<\/h2>/)
  assert.match(off, new RegExp(`<option value="${S1}" selected="">`))
  assert.doesNotMatch(off, /session-factor/)
  assert.match(off, /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" disabled="" title="Read-only session: actions are off\.">Restart<\/button>/)
  // The context blocks stay; no raw neighborhood table or test value reaches the page.
  assert.match(off, /9 predeclared configurations; base base\./)
  assert.match(off, /Selection-adjusted evidence/)
  assert.doesNotMatch(off, /raw-best|tn-neighborhood/)
  assert.doesNotMatch(off, HIDDEN)
  const on = html(ON, <StrategyTuning project={desk()} />)
  assert.match(on, /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" title="Start a new Session for this Study: preview, then confirm\.">Restart<\/button>/)
  assert.match(inChinese(() => html(OFF, <StrategyTuning project={desk()} />)), />会话尝试<\/h2>/)
})

test('a Portfolio Study without a Session offers Start session; its trials list parameters, hypotheses and figures but no Apply', () => {
  setLanguage('en')
  const none = html(OFF, <StrategyTuning project={desk([factorSession])} />)
  assert.match(none, /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" disabled=""[^>]*>Start session<\/button><span class="small muted">Read-only session: actions are off\.<\/span>/)
  assert.match(none, /No Session on this Study yet\./)
  assert.match(html(ON, <StrategyTuning project={desk([factorSession])} />), /<button type="button" class="abtn tn-restart" data-surface="tuning-start-session" title="[^"]*">Start session<\/button>/)
  const rows = [0, 1, 2].map(portfolioRow)
  const trials = html(ON, <ProjectTuning project={desk()} go={() => {}} study={STUDY} neighborhood={false}
    initial={{ trials: { data: { kind: 'autoquant-session-trials', projectId: 'desk', studyId: STUDY, sessionId: S1, trials: rows } } }} />)
  assert.match(trials, /Desk move 2\./)
  assert.match(trials, /Parameter combinations/)
  assert.match(trials, /Curves compared/)
  // factor.variant takes only a Factor Lab Study, so a Portfolio trial offers no Apply.
  assert.doesNotMatch(trials, /Apply these parameters/)
  assert.doesNotMatch(trials, /raw-best|tn-neighborhood/)
})

// ------------------------------------------------------------------------------------------------ Change parameters

const conversion = {
  sourceRunId: 'run-anchor', sourceHash: 'a'.repeat(64), inheritedSourceTrials: 2, sourceFamilies: [], assets: ['AAPL', 'SPY'], predictionAssets: ['AAPL', 'SPY'],
  datasetPackage: 'staging/pkg/dataset.json', observations: 180, rlLaneSufficient: false, suggestedProjectId: 'source-strategy', defaultsNotice: 'n',
  defaults: { schemaVersion: 1, kind: 'autoquant-strategy-mandate', question: 'Does it survive costs?', direction: 'long', positionRoles: { AAPL: 'long-only', SPY: 'long-only' },
    benchmarkPolicy: { kind: 'fixed-weights', weights: { AAPL: .5, SPY: .5 } }, callerConfirmed: false,
    portfolioPolicy: { grossLimit: 1, maxAbsWeight: .3, assetMaxAbsWeights: {}, annualizedVolatilityCeiling: .15, baseCostBps: 10, noTradeOneWay: .05, referenceNav: 1e6, decisionSchedule: { kind: 'every-bars', bars: 1, anchor: 'dataset-start' } } },
} as NonNullable<StrategyRoute['conversion']>
const deskPolicy = { grossLimit: .8, maxAbsWeight: .25, assetMaxAbsWeights: { AAPL: .2 }, annualizedVolatilityCeiling: .12, baseCostBps: 7.5, noTradeOneWay: .02, referenceNav: 5e5, decisionSchedule: { kind: 'every-bars', bars: 5, anchor: 'session-start' } }
const deskMandate = { direction: 'long', positionRoles: { AAPL: 'long-only', SPY: 'context-only' }, benchmarkPolicy: { kind: 'asset', symbol: 'SPY' }, portfolioPolicy: deskPolicy } as unknown as NonNullable<StrategyLineage['mandate']>
const lineage = {
  valid: true, sourceProjectId: 'source', sourceRunId: 'run-anchor', sourceHash: 'b'.repeat(64), sourceQualificationStage: 'decision-signal-positive',
  sourceSelectionAdjustment: { status: 'available', method: 'bonferroni-hac-v1', passes: true }, sourceRunCount: 9, inheritedSourceTrials: 2, sameMarketData: true, observations: 180,
  rlLaneSufficient: false, rlRequiredObservations: 240, callerProvidedFields: ['portfolioPolicy'], mandate: deskMandate,
  factorGate: { status: 'waiting-current-evidence', explanation: 'Portfolio research waits.' },
} as unknown as StrategyLineage

test('Change parameters is on the Strategy origin, needs actions and a published mandate, and says why when blocked', () => {
  setLanguage('en')
  const project = { ...desk(), library: { factors: [], strategies: [{ state: 'Backtested', studyId: STUDY, updatedAt: null, points: [], lineage }] } } as unknown as ProjectSnapshot
  const origin = html(ON, <StrategyOrigin project={project} />)
  assert.match(origin, /<button type="button" class="abtn" data-surface="change-parameters">Change parameters<\/button>/)
  assert.match(origin, /<dialog class="adialog" aria-label="Change parameters: new strategy">/)
  const off = html(OFF, <ChangeParameters projectId="desk" lineage={lineage} />)
  assert.match(off, /<button type="button" class="abtn" data-surface="change-parameters" disabled="">Change parameters<\/button>/)
  assert.match(off, /Read-only session: actions are off\./)
  for (const missing of [{ ...lineage, mandate: null }, { ...lineage, sourceProjectId: null }, { ...lineage, mandate: { ...deskMandate, portfolioPolicy: undefined } }] as unknown as StrategyLineage[]) {
    const blocked = html(ON, <ChangeParameters projectId="desk" lineage={missing} />)
    assert.match(blocked, /disabled="">Change parameters</)
    assert.match(blocked, /This strategy does not publish its mandate\./)
  }
  const zh = inChinese(() => html(ON, <ChangeParameters projectId="desk" lineage={{ ...lineage, mandate: null } as unknown as StrategyLineage} />))
  assert.match(zh, />修改参数<\/button>/)
  assert.match(zh, /此策略未发布其授权。/)
})

test('the new-strategy form starts from every published desk fact; the mandate it sends equals the desk mandate', () => {
  const next = deskConversion(conversion, deskMandate, 'desk-2')
  assert.equal(next.suggestedProjectId, 'desk-2')
  assert.equal(next.sourceRunId, 'run-anchor')
  assert.equal(next.defaults.callerConfirmed, false)
  // The question is not in the snapshot, so it stays the source route's default.
  assert.equal(next.defaults.question, 'Does it survive costs?')
  const form = formDefaults(next.defaults, next.assets)
  const sent = mandateFrom(next.defaults.question, next.defaults.positionRoles, form.benchmark, form.benchmarkAsset, form.policy, true, form.extras)
  assert.equal(sent.direction, 'long')
  assert.deepEqual(sent.positionRoles, deskMandate.positionRoles)
  assert.deepEqual(sent.benchmarkPolicy, { kind: 'asset', symbol: 'SPY' })
  assert.deepEqual(sent.portfolioPolicy, deskPolicy)
  // A fact the desk does not publish, or publishes malformed, keeps the source default rather than a guess.
  const partial = deskConversion(conversion, { positionRoles: { AAPL: 'sideways' }, benchmarkPolicy: { kind: 'asset' }, portfolioPolicy: { grossLimit: .9, maxAbsWeight: 'x', decisionSchedule: { kind: 'every-bars', bars: 1.5, anchor: 'dataset-start' } } } as unknown as NonNullable<StrategyLineage['mandate']>, 'desk-2')
  assert.deepEqual(partial.defaults.positionRoles, conversion.defaults.positionRoles)
  assert.deepEqual(partial.defaults.benchmarkPolicy, conversion.defaults.benchmarkPolicy)
  assert.deepEqual(partial.defaults.portfolioPolicy, { ...conversion.defaults.portfolioPolicy, grossLimit: .9 })
  assert.deepEqual(deskConversion(conversion, null, 'desk-2').defaults, conversion.defaults)
  // The dialog shows the prefilled values unconfirmed under this page's title, and cannot preview before the first confirmation.
  const dialog = renderToStaticMarkup(<ConvertStrategyDialog bootstrap={bootstrap} projectId="source" conversion={next} title="Change parameters: new strategy" onClose={() => {}} onDone={() => {}} />)
  assert.match(dialog, /<h2>Change parameters: new strategy<\/h2>/)
  assert.match(dialog, /value="desk-2"/)
  assert.match(dialog, /value="7\.5"/)
  assert.match(dialog, /value="500000"/)
  assert.doesNotMatch(dialog, /type="checkbox" checked=""/)
  assert.match(dialog, /disabled="">Preview command/)
})

test('the desk’s mandate question is on the Strategy origin and prefills Change parameters', () => {
  setLanguage('en')
  const question = 'Does the ranking hold after costs on hourly crypto?'
  const asked = { ...lineage, mandate: { ...deskMandate, question } } as unknown as StrategyLineage
  const project = { ...desk(), library: { factors: [], strategies: [{ state: 'Backtested', studyId: STUDY, updatedAt: null, points: [], lineage: asked }] } } as unknown as ProjectSnapshot
  assert.match(html(ON, <StrategyOrigin project={project} />), /<dt>Strategy question<\/dt><dd translate="no">Does the ranking hold after costs on hourly crypto\?<\/dd>/)
  assert.doesNotMatch(html(ON, <StrategyOrigin project={{ ...project, library: { factors: [], strategies: [{ ...project.library!.strategies[0], lineage }] } } as unknown as ProjectSnapshot} />), /Strategy question/)
  const next = deskConversion(conversion, asked.mandate, 'desk-2')
  assert.equal(next.defaults.question, question)
  assert.equal(deskConversion(conversion, { ...deskMandate, question: '  ' } as NonNullable<StrategyLineage['mandate']>, 'desk-2').defaults.question, 'Does it survive costs?', 'a blank question keeps the source default')
  const dialog = renderToStaticMarkup(<ConvertStrategyDialog bootstrap={bootstrap} projectId="source" conversion={next} title="Change parameters: new strategy" onClose={() => {}} onDone={() => {}} />)
  assert.match(dialog, /Does the ranking hold after costs on hourly crypto\?/)
  assert.match(inChinese(() => html(ON, <StrategyOrigin project={project} />)), /<dt>策略问题<\/dt>/)
})

test('Change parameters reads the source Factor route and prefills it, or shows the refusal Core published', async () => {
  const project = (route: unknown) => ({ projects: [{ id: 'source', runs: [], library: { factors: [{ buildStrategy: route }], strategies: [] } }] })
  const ready = await withServer(() => project({ mode: 'convert', reasonCode: 'convertible', reason: '', conversion }), () => loadDeskConversion('desk', lineage))
  assert.deepEqual(ready.calls.map((c) => c.url), ['/api/v1/project?id=source'])
  assert.equal(ready.value.state, 'ready')
  if (ready.value.state === 'ready') {
    assert.equal(ready.value.conversion.suggestedProjectId, 'desk-2')
    assert.deepEqual(ready.value.conversion.defaults.portfolioPolicy, deskPolicy)
  }
  const refused = await withServer(() => project({ mode: 'blocked', reasonCode: 'source-changed', reason: 'The source candidate changed after its latest Factor Run.' }), () => loadDeskConversion('desk', lineage))
  assert.deepEqual(refused.value, { state: 'blocked', reason: 'The source candidate changed after its latest Factor Run.' })
  const absent = await withServer(() => ({ projects: [] }), () => loadDeskConversion('desk', lineage))
  assert.deepEqual(absent.value, { state: 'blocked', reason: 'No verified Factor-to-Portfolio route is published for this Project.' })
})

test('the new desk id is next to this one and never an id already in use', () => {
  assert.equal(nextDeskId('desk'), 'desk-2')
  assert.equal(nextDeskId('desk-2'), 'desk-3')
  assert.equal(nextDeskId('desk', ['desk-2', 'desk-3']), 'desk-4')
  assert.equal(nextDeskId('source-strategy', ['source']), 'source-strategy-2')
  const long = `d${'x'.repeat(63)}`
  const id = nextDeskId(long)
  assert.ok(id.length <= 64 && id !== long && id.endsWith('-2'), id)
})
