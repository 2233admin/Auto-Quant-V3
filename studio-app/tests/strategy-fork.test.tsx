import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot, StrategyLineage } from '../src/api'
import { ActionHttpError } from '../src/actions/client'
import { ConvertStrategyDialog, ForkReview, mandateFrom } from '../src/actions/ConvertStrategyDialog'
import { FORK_ID, forkJobStale, forkTarget, launchFork, loadForkTarget, previewFork, type ForkPreview } from '../src/actions/forkApi'
import { formDefaults } from '../src/actions/strategyMandate'
import type { ActionsBootstrap } from '../src/actions/types'
import { setLanguage } from '../src/i18n'
import { forkOption, SourceChoice } from '../src/pages/strategy/ChangeParameters'
import { forkSeed } from '../src/pages/strategy/deskMandate'
import { StrategyOrigin } from '../src/pages/strategy/StrategyOrigin'

const STUDY = 'ohlcv-portfolio-quality'
const S1 = 'session-20261201T000000000000Z-aaaaaaaaaaaa'
const S2 = 'session-20261202T000000000000Z-bbbbbbbbbbbb'
const R1 = 'run-20261201T010000000000Z-111111111111'
const NO_KEEP = 'The Portfolio Session has no kept candidate'
const bootstrap: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Token', catalog: '/api/v1/actions' }

const deskPolicy = { grossLimit: .8, maxAbsWeight: .25, assetMaxAbsWeights: { AAPL: .2 }, annualizedVolatilityCeiling: .12, baseCostBps: 7.5, noTradeOneWay: .02, referenceNav: 5e5, decisionSchedule: { kind: 'every-bars', bars: 5, anchor: 'session-start' } }
const deskMandate = { question: 'Does the costed long-only book keep the signal?', direction: 'long', positionRoles: { AAPL: 'long-only', SPY: 'context-only' }, benchmarkPolicy: { kind: 'asset', symbol: 'SPY' }, portfolioPolicy: deskPolicy } as unknown as NonNullable<StrategyLineage['mandate']>
const parentDesk = { projectId: 'parent-desk', studyId: STUDY, sessionId: S1, leaderRunId: R1, resultHash: 'd'.repeat(64), sourceHash: 'e'.repeat(64), lineageHash: '9'.repeat(64) }

function inChinese<T>(run: () => T): T {
  setLanguage('zh')
  try { return run() } finally { setLanguage('en') }
}

const target = (over: Record<string, unknown> = {}) => ({ project: 'desk', activeJob: null, sessions: [{ session: S1, available: true, blockedBy: null }], available: true, blockedBy: null, ...over })
const catalog = (...targets: unknown[]) => ({ actions: [{ id: 'experiment.evaluate', targets: [{ project: 'desk', sessions: [] }] }, { id: FORK_ID, label: 'Fork strategy from Portfolio leader', requiresSecondConfirm: true, targets }] })

/** The mandate the fork form sends when the owner keeps every prefilled value. */
function sentMandate() {
  const seed = forkSeed(deskMandate, 'desk-2')
  assert.ok(seed)
  const form = formDefaults(seed.defaults, seed.assets)
  return mandateFrom(seed.defaults.question, seed.defaults.positionRoles, form.benchmark, form.benchmarkAsset, form.policy, true, form.extras)
}

const forkPreview = (hash: string, mandate = sentMandate()): ForkPreview => ({
  actionId: FORK_ID, project: 'desk', params: { session: S1, newProject: 'desk-2', mandate },
  argv: ['python', '-m', 'autoquant', 'project', 'fork-desk', '/ws', 'desk', 'desk-2', '--session', S1, '--mandate', '/ws/m.json', '--expected-fingerprint', 'f'.repeat(64), '--json'],
  display: `python -m autoquant project fork-desk /ws desk desk-2 --session ${S1}`, commandHash: hash,
  writes: 'Creates a new desk from the verified Portfolio Session leader.', requiresSecondConfirm: true, timeoutSeconds: 300,
  trial: { inheritedSourceTrials: 4, notice: 'The child continues 4 counted trials. Forking runs no trial.' },
  mandate, mandateSha256: 'c'.repeat(64), parentDesk: { ...parentDesk, projectId: 'desk' },
  fork: { newProject: 'desk-2', sourceProjectId: 'source', sourceRunId: 'run-anchor', fingerprint: 'f'.repeat(64) },
})

type Call = { method: string; url: string; body: unknown; token: string | null }
type Reply = { status?: number; body: unknown }
const ok = (data: unknown, status = 200): Reply => ({ status, body: { ok: true, data } })
const refuse = (status: number, code: string, message: string, issues: unknown[] = []): Reply => ({ status, body: { ok: false, error: { code, message, issues } } })

/** Studio's action routes answered in memory, in order; every request is recorded with its method, JSON body and token. */
async function withServer<T>(answer: (call: Call, index: number) => Reply, run: () => Promise<T>): Promise<{ value: T; calls: Call[] }> {
  const calls: Call[] = []
  const previous = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null, token: headers['X-Token'] ?? null }
    calls.push(call)
    const reply = answer(call, calls.length - 1)
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try { return { value: await run(), calls } } finally {
    globalThis.fetch = previous
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else delete (globalThis as { window?: unknown }).window
  }
}
const noWait = async () => {}
/** The radio input for one source with the label text after it; React orders its attributes its own way. */
function radio(markup: string, value: 'fork' | 'build') {
  const found = new RegExp(`<input type="radio"[^>]* name="change-parameters-source"[^>]* value="${value}"[^>]*/> ([^<]*)`).exec(markup)
  assert.ok(found, value)
  return { tag: found[0], checked: found[0].includes('checked=""'), disabled: found[0].includes('disabled=""'), label: found[1] }
}

test('the fork source is offered only when the catalog lists strategy.fork for this desk, by default when it can run, else disabled with the server reason', async () => {
  setLanguage('en')
  const seed = forkSeed(deskMandate, 'desk-2')
  // Not listed: no choice, Change parameters stays the source Factor route alone.
  assert.equal(forkTarget({ actions: [{ id: 'experiment.evaluate', targets: [] }] }, 'desk'), null)
  assert.equal(forkTarget(catalog({ ...target(), project: 'other-desk' }), 'desk'), null)
  assert.equal(forkOption(null, seed), null)
  // Listed and available: enabled, chosen, with the only available Session.
  const listed = forkTarget(catalog(target()), 'desk')
  assert.deepEqual(listed, target())
  const enabled = forkOption(listed, seed)
  assert.deepEqual({ enabled: enabled?.enabled, reason: enabled?.reason }, { enabled: true, reason: null })
  const ready = { state: 'ready', conversion: {} } as never
  const shown = renderToStaticMarkup(<SourceChoice option={enabled!} build={ready} kind="fork" session={S1} onKind={() => {}} onSession={() => {}} />)
  assert.match(shown, /<legend>Code source<\/legend>/)
  assert.deepEqual({ ...radio(shown, 'fork'), tag: '' }, { tag: '', checked: true, disabled: false, label: 'This strategy&#x27;s current code' })
  assert.deepEqual({ ...radio(shown, 'build'), tag: '' }, { tag: '', checked: false, disabled: false, label: 'The source factor&#x27;s code' })
  assert.ok(shown.includes(S1))
  assert.doesNotMatch(shown, /disabled|data-reason/)
  // Listed but blocked: the option stays visible, disabled, with Core's own reason; the build option is then the choice.
  const blocked = forkOption(forkTarget(catalog(target({ available: false, blockedBy: NO_KEEP, sessions: [{ session: S1, available: false, blockedBy: NO_KEEP }] })), 'desk'), seed)
  assert.deepEqual({ enabled: blocked?.enabled, reason: blocked?.reason }, { enabled: false, reason: NO_KEEP })
  const disabled = renderToStaticMarkup(<SourceChoice option={blocked!} build={ready} kind="build" session="" onKind={() => {}} onSession={() => {}} />)
  assert.deepEqual([radio(disabled, 'fork').disabled, radio(disabled, 'fork').checked], [true, false])
  assert.match(disabled, /<p class="small muted" data-reason="fork">The Portfolio Session has no kept candidate<\/p>/)
  assert.deepEqual([radio(disabled, 'build').disabled, radio(disabled, 'build').checked], [false, true])
  const zh = inChinese(() => renderToStaticMarkup(<SourceChoice option={blocked!} build={ready} kind="build" session="" onKind={() => {}} onSession={() => {}} />))
  assert.match(zh, /<legend>代码来源<\/legend>/)
  assert.match(zh, /本策略当前代码/)
  assert.match(zh, /源因子代码/)
  assert.match(zh, /data-reason="fork">该组合会话没有保留的候选</)
  // A desk mandate the form cannot start from disables the fork with the page's existing reason.
  const noSeed = forkOption(listed, forkSeed({ ...deskMandate, portfolioPolicy: null }, 'desk-2'))
  assert.deepEqual({ enabled: noSeed?.enabled, reason: noSeed?.reason }, { enabled: false, reason: 'This strategy does not publish its mandate.' })
  // A refused source Factor route disables the build option with its reason.
  const refused = renderToStaticMarkup(<SourceChoice option={enabled!} build={{ state: 'blocked', reason: 'The source candidate changed after its latest Factor Run.' }} kind="fork" session={S1} onKind={() => {}} onSession={() => {}} />)
  assert.equal(radio(refused, 'build').disabled, true)
  assert.match(refused, /data-reason="build">The source candidate changed after its latest Factor Run\.</)
  // One available Session is named; with several, a Session select where blocked ones stay disabled with their reason.
  const one = forkOption(forkTarget(catalog(target({ sessions: [{ session: S1, available: true, blockedBy: null }, { session: S2, available: false, blockedBy: NO_KEEP }] })), 'desk'), seed)
  const named = renderToStaticMarkup(<SourceChoice option={one!} build={ready} kind="fork" session={S1} onKind={() => {}} onSession={() => {}} />)
  assert.match(named, new RegExp(`<p class="small mono" translate="no">${S1}</p>`))
  assert.doesNotMatch(named, /<select/)
  const S3 = 'session-20261203T000000000000Z-cccccccccccc'
  const three = forkOption(forkTarget(catalog(target({ sessions: [{ session: S1, available: true, blockedBy: null }, { session: S2, available: false, blockedBy: NO_KEEP }, { session: S3, available: true, blockedBy: null }] })), 'desk'), seed)
  const select = renderToStaticMarkup(<SourceChoice option={three!} build={ready} kind="fork" session={S3} onKind={() => {}} onSession={() => {}} />)
  assert.match(select, new RegExp(`<option value="${S1}">${S1}</option><option value="${S2}" disabled="" title="${NO_KEEP}">${S2}</option><option value="${S3}" selected="">${S3}</option>`))
  // The catalog is read for this desk with the action token; a catalog that cannot be read lists no fork.
  const read = await withServer(() => ok(catalog(target())), () => loadForkTarget(bootstrap, 'desk'))
  assert.deepEqual(read.calls.map(c => [c.method, c.url, c.token]), [['GET', '/api/v1/actions?project=desk', 't']])
  assert.deepEqual(read.value, target())
  const failed = await withServer(() => refuse(500, 'studio.internal', 'boom'), () => loadForkTarget(bootstrap, 'desk'))
  assert.equal(failed.value, null)
})

test('the fork form starts from this desk’s own mandate and previews strategy.fork on this desk', () => {
  setLanguage('en')
  const seed = forkSeed(deskMandate, 'desk-2')
  assert.ok(seed)
  assert.deepEqual(seed.assets, ['AAPL', 'SPY'])
  assert.equal(seed.defaults.question, deskMandate.question)
  assert.equal(seed.defaults.callerConfirmed, false)
  const sent = sentMandate()
  assert.deepEqual(sent.positionRoles, deskMandate.positionRoles)
  assert.deepEqual(sent.benchmarkPolicy, { kind: 'asset', symbol: 'SPY' })
  assert.deepEqual(sent.portfolioPolicy, deskPolicy)
  assert.equal(forkSeed({ ...deskMandate, positionRoles: { AAPL: 'sideways' } } as never, 'desk-2'), null)
  assert.equal(forkSeed({ ...deskMandate, benchmarkPolicy: null }, 'desk-2'), null)
  assert.equal(forkSeed({ ...deskMandate, question: undefined }, 'desk-2')?.defaults.question, '', 'an unpublished question is left for the owner')
  const dialog = renderToStaticMarkup(<ConvertStrategyDialog bootstrap={bootstrap} projectId="desk" fork={{ session: S1, seed, rlLaneSufficient: true }} choice={<p data-choice="" />}
    title="Change parameters: new strategy" onClose={() => {}} onDone={() => {}} />)
  assert.match(dialog, /<p data-choice="">/)
  // The source Factor's facts describe a different seed; the fork form does not show them.
  assert.doesNotMatch(dialog, /Source Factor Run|Market data|RL lane/)
  assert.match(dialog, /value="desk-2"/)
  assert.match(dialog, /value="7\.5"/)
  assert.match(dialog, /Does the costed long-only book keep the signal\?/)
  assert.match(dialog, /disabled="">Preview command/)
})

test('fork preview, confirm and second confirm send Core’s contract bodies, follow the job and open the new desk', async () => {
  setLanguage('en')
  const mandate = sentMandate()
  const launched: string[] = []
  let polls = 0
  const { value, calls } = await withServer((call) => {
    if (call.url === '/api/v1/actions/preview') return ok(forkPreview('h1', mandate))
    if (call.url === '/api/v1/actions') return ok({ jobId: 'job-1', status: 'queued', commandHash: 'h1', project: 'desk-2' }, 202)
    polls += 1
    return ok({ jobId: 'job-1', status: polls === 1 ? 'running' : 'succeeded', result: { ok: true, data: { projectId: 'desk-2' } } })
  }, async () => {
    const preview = await previewFork(bootstrap, 'desk', { session: S1, newProject: 'desk-2', mandate })
    return launchFork(bootstrap, preview, (jobId) => launched.push(jobId), noWait)
  })
  assert.deepEqual(calls.map(c => [c.method, c.url, c.token]), [
    ['POST', '/api/v1/actions/preview', 't'], ['POST', '/api/v1/actions', 't'], ['GET', '/api/v1/jobs/job-1', 't'], ['GET', '/api/v1/jobs/job-1', 't'],
  ])
  assert.deepEqual(calls[0].body, { actionId: 'strategy.fork', project: 'desk', params: { session: S1, newProject: 'desk-2', mandate } })
  // Launch sends exactly the params Core echoed, its unchanged command hash and both confirmations.
  assert.deepEqual(calls[1].body, { actionId: 'strategy.fork', project: 'desk', params: { session: S1, newProject: 'desk-2', mandate }, confirm: true, commandHash: 'h1', secondConfirm: true })
  assert.deepEqual(launched, ['job-1'])
  assert.deepEqual(value, { state: 'done', jobId: 'job-1', project: 'desk-2' })
  // The confirm step shows the parent desk and Factor identifiers and the inherited count, and starts unconfirmed.
  const review = renderToStaticMarkup(<ForkReview preview={forkPreview('h1', mandate)} second={false} onSecond={() => {}} />)
  for (const [label, id] of [['Parent strategy', 'desk'], ['Session', S1], ['Leader Run', R1], ['Candidate source hash', 'e'.repeat(64)], ['Result hash', 'd'.repeat(64)], ['Lineage hash', '9'.repeat(64)],
    ['Source Factor Project', 'source'], ['Source Factor Run', 'run-anchor'], ['New research desk id', 'desk-2'], ['Fork fingerprint', 'f'.repeat(64)], ['Mandate SHA-256', 'c'.repeat(64)], ['Command hash', 'h1']]) {
    assert.ok(review.includes(`<dt>${label}</dt><dd class="mono" translate="no">${id}</dd>`), label)
  }
  assert.match(review, /<dt>Inherited counted trials<\/dt><dd data-inherited="true">4<\/dd>/)
  assert.match(review, /The child continues 4 counted trials\. Forking runs no trial\./)
  assert.match(review, /<input type="checkbox"\/> I confirm creating the research desk/)
  const zh = inChinese(() => renderToStaticMarkup(<ForkReview preview={forkPreview('h1', mandate)} second onSecond={() => {}} />))
  for (const label of ['父策略', '最佳候选运行', '结果哈希', '谱系哈希', '分叉指纹', '授权 SHA-256', '继承的计数试验']) assert.ok(zh.includes(`<dt>${label}</dt>`), label)
  assert.match(zh, /<input type="checkbox" checked=""\/>/)
})

test('a stale fork preview, at launch or in the worker, is previewed again with the same params for a fresh confirmation', async () => {
  const mandate = sentMandate()
  const first = forkPreview('h1', mandate)
  const previewBody = { actionId: 'strategy.fork', project: 'desk', params: first.params }
  // 409 studio.stale-preview at launch: no job, the same params previewed again.
  const launched: string[] = []
  const atLaunch = await withServer((call) => call.url === '/api/v1/actions'
    ? refuse(409, 'studio.stale-preview', 'Fork inputs changed; preview again')
    : ok(forkPreview('h2', mandate)), () => launchFork(bootstrap, first, (jobId) => launched.push(jobId), noWait))
  assert.deepEqual(atLaunch.calls.map(c => c.url), ['/api/v1/actions', '/api/v1/actions/preview'])
  assert.deepEqual(atLaunch.calls[1].body, previewBody)
  assert.equal(atLaunch.value.state, 'stale')
  assert.equal(atLaunch.value.state === 'stale' && atLaunch.value.preview.commandHash, 'h2')
  assert.deepEqual(launched, [])
  // The worker's fork.stale-preview refusal: the job failed, nothing was created, preview again.
  const refusal = { ok: false, error: { code: 'validation.failed', message: 'x', issues: [{ path: 'fork', code: 'fork.stale-preview', message: 'Confirmed parent, mandate, market data or ancestry changed; preview again' }] } }
  assert.equal(forkJobStale({ result: refusal }), true)
  assert.equal(forkJobStale({ result: { ok: false, error: { code: 'validation.failed', issues: [{ code: 'fork.no-leader' }] } } }), false)
  const inWorker = await withServer((call) => call.url === '/api/v1/actions' ? ok({ jobId: 'job-2', status: 'queued', commandHash: 'h1', project: 'desk-2' }, 202)
    : call.method === 'GET' ? ok({ jobId: 'job-2', status: 'failed', stderrTail: 'refused', result: refusal })
    : ok(forkPreview('h3', mandate)), () => launchFork(bootstrap, first, (jobId) => launched.push(jobId), noWait))
  assert.deepEqual(inWorker.calls.map(c => c.url), ['/api/v1/actions', '/api/v1/jobs/job-2', '/api/v1/actions/preview'])
  assert.deepEqual(inWorker.calls[2].body, previewBody)
  assert.equal(inWorker.value.state === 'stale' && inWorker.value.preview.commandHash, 'h3')
  assert.deepEqual(launched, ['job-2'])
  // Any other refusal is Core's answer, shown as such: no second preview.
  const noLeader = await withServer(() => refuse(409, 'studio.blocked', 'No verified Portfolio Session leader', [{ path: 'session', code: 'fork.no-leader', message: 'No verified Portfolio Session leader' }]),
    () => launchFork(bootstrap, first, undefined, noWait).then(() => null, (e: unknown) => e))
  assert.ok(noLeader.value instanceof ActionHttpError && noLeader.value.kind === 'blocked')
  assert.deepEqual(noLeader.calls.map(c => c.url), ['/api/v1/actions'])
  const failed = await withServer((call) => call.method === 'GET' ? ok({ jobId: 'job-3', status: 'failed', stderrTail: 'conversion.target-exists', result: null }) : ok({ jobId: 'job-3', project: 'desk-2' }, 202),
    () => launchFork(bootstrap, first, undefined, noWait).then(() => null, (e: unknown) => e))
  assert.ok(failed.value instanceof Error && failed.value.message === 'conversion.target-exists')
})

test('a forked desk links its parent strategy on the Strategy origin; a desk built from a Factor has no parent', () => {
  setLanguage('en')
  const lineage = { valid: true, sourceProjectId: 'source', sourceRunId: 'run-anchor', sourceHash: 'b'.repeat(64), inheritedSourceTrials: 4, sourceRunCount: 9, mandate: deskMandate, rlLaneSufficient: true } as StrategyLineage
  const project = (l: StrategyLineage) => ({ id: 'desk-2', name: 'Desk 2', studies: [], runs: [], sessions: [], library: { factors: [], strategies: [{ state: 'Defined', studyId: null, updatedAt: null, points: [], lineage: l }] } }) as unknown as ProjectSnapshot
  const forked = renderToStaticMarkup(<StrategyOrigin project={project({ ...lineage, parentDesk })} />)
  assert.match(forked, new RegExp(`<dt>Parent strategy</dt><dd><a href="[^"]*parent-desk" translate="no">parent-desk</a> · <span class="mono" translate="no">${R1}</span></dd>`))
  // The original Factor still identifies the source.
  assert.match(forked, /<dt>Source Factor Project<\/dt><dd><a href="[^"]*source" translate="no">source<\/a>/)
  assert.doesNotMatch(renderToStaticMarkup(<StrategyOrigin project={project(lineage)} />), /Parent strategy/)
  assert.match(inChinese(() => renderToStaticMarkup(<StrategyOrigin project={project({ ...lineage, parentDesk })} />)), /<dt>父策略<\/dt>/)
})
