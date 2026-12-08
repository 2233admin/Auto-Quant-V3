import { comboboxes, inputAttrs } from './choiceMarkup'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, RunRow } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { syntheticWorkspace } from './libraryFixture'
import type { Idea } from '../src/actions/ideaApi'
import type { ActionsBootstrap, Job } from '../src/actions/types'
import { ActionRow } from '../src/components/workbench'
import { setLanguage } from '../src/i18n'
import { SessionRecovery } from '../src/pages/FactorEditorState'
import { FactorParamEditor } from '../src/pages/FactorParamEditor'
import { FactorTitle } from '../src/pages/FactorTitle'
import { factorValuesUrl, FactorValuesView, type FactorValuesPage } from '../src/pages/FactorValues'
import { FactorVariantDialog, TrialGateNotice, VariantTrialFacts, variantPrimary } from '../src/pages/FactorVariantDialog'
import {
  confirmDescribe, describeProblem, followVariant, frozenParams, horizonChoices, isModified, latestOnly, launchRestart, launchStudyVariant, openLaunchedVariant, paramProblem,
  previewDescribe, previewMatches, previewRestart, previewStudyVariant, quantileChoices, restartParams, reviewVariant, suggestVariantId, validVariantId, variantChanges, variantParams,
  type DraftRestart, type ParamValues, type VariantPreview,
} from '../src/pages/factorVariant'
import { TrialNote } from '../src/components/TrialCounter'
import { IdeaVerdict } from '../src/pages/IdeaVerdict'
import { changeLines, paneButtons, shortBlocked } from '../src/pages/IdeaWorkbench'
import { StudyParams, studyParamRows } from '../src/pages/StudyParams'
import { tearStudy } from './tearSheetFixture'

const SRC = resolve(process.cwd(), 'studio-app/src')
const en = (a: string) => a
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const b: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Test', catalog: '' }

const rank = { meanRankIc: 0.12, meanPearsonIc: 0.11, hacTStatistic: 2.5, hacNormalPValue: 0.01, rankHitRate: 0.6, rankIcir: 0.5, rankIcStandardDeviation: 0.2, observations: 30, minimumObservations: 20, sufficient: true }
function study(): FactorDiagnostics {
  return {
    run: { id: 'run-one', studyId: 'ohlcv-factor-quality' },
    dataset: { id: 'daily-us', version: '3', universe: ['A', 'B', 'C', 'D', 'E', 'F'], timeRange: { start: '2024-01-01T00:00:00Z', end: '2024-12-31T00:00:00Z' }, baseInterval: '1d' },
    factorOutcome: { kind: 'forward-return', label: 'forward close-to-close return', targetSemantics: 'close-t-to-close-t-plus-h-simple-return', scoreDirection: 'higher-factor-predicts-higher-outcome' },
    protocol: { primaryHorizon: 1, horizons: [5, 1, 20], testRole: 'sealed', selectionSplit: 'validation', testEntersSelection: false, semantics: {}, splits: { method: 'dataset-fixed-chronological-60-20-20', candidateDependent: false, targetCrossesBoundary: false, splits: { train: { start: '2024-01-01', end: '2024-07-31', rows: 150, role: 'train' }, validation: { start: '2024-08-01', end: '2024-10-31', rows: 60, role: 'selection' }, test: { start: '2099-11-01', end: '2099-12-31', rows: 60, role: 'test' } }, horizons: {} } },
    summary: { validation: rank },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D'] },
    factorQualification: { available: true, diagnosis: { stage: 'decision-signal-positive', explanation: 'Development diagnosis.' }, claim: { claim: 'decision-signal', outcome: 'forward-return' } },
    quantileEvidence: { status: 'available' },
    quantilePath: { cumulative: { horizon: 1, totalRows: 2, points: [
      { timestamp: '2024-01-01', split: 'train', high: 1, middle: 1, low: 1, spread: 1 },
      { timestamp: '2024-08-01', split: 'validation', high: 1.2, middle: 1.1, low: 0.9, spread: 1.3 },
    ] } },
    spreadSummary: { status: 'available', basis: 'Gross per-bar spread.', splits: [{ split: 'validation', totalReturn: 0.2, maximumDrawdown: -0.1, sharpePerBar: 0.5, hitRate: 0.6, meanPerBar: 0.01, observations: 30 }] },
    horizonProfile: [{ horizon: 1, train: rank, validation: rank }],
    tearSheet: tearStudy().tearSheet,
  } as unknown as FactorDiagnostics
}

type Call = { method: string; url: string; body: Record<string, unknown> | null }
/** Answer every action route from `reply`; record what the page sent. */
function serve(t: TestContext, reply: (call: Call) => unknown): Call[] {
  const calls: Call[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '' }, setTimeout, clearTimeout } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    return new Response(JSON.stringify({ ok: true, data: reply(call) }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  })
  return calls
}

const frozen = (): ParamValues => frozenParams(study())

test('frozen values come from the published Study; choices add Core reference horizons and keep the frozen group count', () => {
  assert.deepEqual(frozen(), { start: '2024-01-01', end: '2024-12-31', horizon: 1, quantiles: 5, assets: ['A', 'B', 'C', 'D'] })
  assert.deepEqual(horizonChoices(study()), [1, 3, 5, 10, 20, 30])
  assert.ok(quantileChoices(7).includes(7))
})

test('only the changed fields go into changes; prediction assets keep the dataset order; Reset is the frozen values', () => {
  const universe = study().dataset.universe
  const base = frozen()
  assert.deepEqual(variantChanges(base, { ...base, horizon: 5 }, universe), { horizon: 5 })
  assert.deepEqual(variantChanges(base, { ...base, end: '2024-06-30' }, universe), { window: { end: '2024-06-30' } })
  assert.deepEqual(variantChanges(base, { ...base, quantiles: 10, start: '2024-02-01' }, universe), { window: { start: '2024-02-01' }, quantiles: 10 })
  assert.deepEqual(variantChanges(base, { ...base, assets: ['D', 'C', 'B', 'A'] }, universe), {}, 'the same set in another order is no change')
  assert.deepEqual(variantChanges(base, { ...base, assets: ['F', 'A', 'D'] }, universe), { predictionAssets: ['A', 'D', 'F'] })
  // Reset sets the edited draft back to null, which is the frozen values: nothing is modified.
  assert.deepEqual(variantChanges(base, base, universe), {})
  assert.equal(isModified({}), false)
  assert.equal(isModified({ horizon: 5 }), true)
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /const values = edited \?\? frozenValues/)
  assert.match(page, /onClick=\{\(\) => setEdited\(null\)\}>\{uiText\('Reset'\)\}/)
  assert.equal(paramProblem({ ...base, end: '2023-01-01' }), 'Enter both window dates as YYYY-MM-DD, start before end.')
  assert.equal(paramProblem({ ...base, assets: [] }), 'Select at least one prediction asset.')
  assert.equal(paramProblem(base), null)
})

test('a modified grid turns the primary into Save as new study and run; unmodified keeps Save / Run analysis', () => {
  setLanguage('en')
  const called: string[] = []
  const base = { runLabel: 'Run analysis', reason: null, variantReason: null, saveReason: 'No unsaved changes.', onRun: () => called.push('run'), onVariant: () => called.push('variant'), onSave: () => called.push('save') }
  const plain = paneButtons({ ...base, modified: false })
  assert.equal(plain.primary.label, 'Run analysis')
  assert.deepEqual(plain.secondary.map(x => x.label), ['Save'])
  plain.primary.onClick?.()
  const modified = paneButtons({ ...base, modified: true })
  assert.equal(modified.primary.label, 'Save as new study and run')
  assert.deepEqual(modified.secondary.map(x => x.label), ['Save'])
  modified.primary.onClick?.()
  assert.deepEqual(called, ['run', 'variant'])
  const blocked = paneButtons({ ...base, modified: true, variantReason: 'Save the candidate before creating a new study.' })
  assert.equal(blocked.primary.disabled, true)
  assert.equal(blocked.primary.disabledReason, 'Save the candidate before creating a new study.')
  const waiting = paneButtons({ ...base, modified: false, reason: 'Edit the candidate before spending another trial.' })
  assert.deepEqual([waiting.primary.label, waiting.primary.disabled, waiting.primary.showReason], ['Run analysis', true, false])
  const html = renderToStaticMarkup(<ActionRow {...modified} />)
  assert.match(html, /<button\b[^>]*class="[^"]*\bui-button--primary\b[^"]*"[^>]*>Save as new study and run</)
})

test('the variant preview sends only the changed fields with the generated id, and confirm sends the previewed params back', async t => {
  const preview = { actionId: 'factor.variant', project: 'momentum', newProject: 'momentum-h5-q10', params: { echoed: true }, commandHash: 'hash-1', display: 'aq factor variant', requiresSecondConfirm: true }
  const calls = serve(t, call => call.url.endsWith('/preview') ? preview : { project: 'momentum-h5-q10', jobId: 'job-9', status: 'queued' })
  const changes = variantChanges(frozen(), { ...frozen(), horizon: 5, quantiles: 10 }, study().dataset.universe)
  const id = suggestVariantId('momentum', changes)
  assert.equal(id, 'momentum-h5-q10')
  assert.equal(validVariantId(id, 'momentum'), true)
  assert.equal(validVariantId('momentum', 'momentum'), false)
  assert.equal(validVariantId('Bad_Id', 'momentum'), false)
  const got = await previewStudyVariant(b, 'momentum', variantParams('ohlcv-factor-quality', id, changes, 'session-1'))
  // The first preview never acknowledges the cross-Project gate on the researcher's behalf.
  assert.deepEqual(calls[0], { method: 'POST', url: '/api/v1/actions/preview', body: {
    actionId: 'factor.variant', project: 'momentum',
    params: { study: 'ohlcv-factor-quality', newProject: 'momentum-h5-q10', changes: { horizon: 5, quantiles: 10 }, session: 'session-1' },
  } })
  assert.deepEqual(variantParams('s', 'n', {}, null), { study: 's', newProject: 'n', changes: {} }, 'no session key without an active Session')
  assert.deepEqual(variantParams('s', 'n', undefined, null, null, true), { study: 's', newProject: 'n', confirmTrial: true }, 'only an acknowledged gate sends confirmTrial')
  const launched = await launchStudyVariant(b, got as VariantPreview)
  assert.deepEqual(calls[1].body, { actionId: 'factor.variant', project: 'momentum', params: { echoed: true }, confirm: true, commandHash: 'hash-1', secondConfirm: true })
  assert.deepEqual(launched, { project: 'momentum-h5-q10', jobId: 'job-9', status: 'queued' })
})

test('a launched variant is followed until its target Project exists, then the page can open it', async t => {
  const calls = serve(t, () => ({ jobId: 'job-9', actionId: 'factor.variant', status: 'running' }))
  const seen: string[] = []
  const job = await followVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, { onJob: j => seen.push(j.status), exists: async id => id === 'momentum-h5' })
  assert.equal(job.status, 'running')
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['GET /api/v1/jobs/job-9', 'GET /api/v1/jobs/job-9'])
  assert.deepEqual(seen, ['running', 'running'])
  const opened: string[] = []
  await openLaunchedVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, new AbortController().signal, href => opened.push(href), () => assert.fail('no failure'), async () => true)
  assert.deepEqual(opened, ['/?view=factor&id=momentum-h5&idea=1'])
  // Both pages open the new Project only through the abortable follow.
  for (const file of ['pages/IdeaWorkbench.tsx', 'library/Tuning.tsx']) {
    const page = readFileSync(resolve(SRC, file), 'utf8')
    assert.match(page, /useEffect\(\(\) => \(\) => following\.current\?\.abort\(\), \[\]\)/, file)
    assert.match(page, /await openLaunchedVariant\(b, launched, controller\.signal, /, file)
    assert.doesNotMatch(page, /followVariant\(/, file)
  }
})

test('leaving the page aborts the follow: polling stops and the new Project is never opened', async t => {
  let status = 'running'
  const calls = serve(t, () => ({ jobId: 'job-9', actionId: 'factor.variant', status, result: { error: { message: 'intake refused' } }, stderrTail: '', stdoutTail: '' }))
  const leave = new AbortController()
  const seen: string[] = []
  const followed = followVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, { signal: leave.signal, onJob: j => { seen.push(j.status); leave.abort() }, exists: async () => false })
  await assert.rejects(followed, (e: Error) => e.name === 'AbortError')
  assert.deepEqual(seen, ['running'])
  assert.equal(calls.length, 1, 'no poll after the abort')
  // Aborted mid-follow, or before the job answered: neither open nor fail runs.
  const outcomes: string[] = []
  const away = new AbortController()
  const pending = openLaunchedVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, away.signal, () => outcomes.push('open'), m => outcomes.push(`fail ${m}`), async () => { away.abort(); return true })
  await pending
  const gone = new AbortController()
  gone.abort()
  await openLaunchedVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, gone.signal, () => outcomes.push('open'), m => outcomes.push(`fail ${m}`))
  assert.deepEqual(outcomes, [])
  // A failed job reports its reason instead of opening anything.
  status = 'failed'
  const before = calls.length
  await openLaunchedVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, new AbortController().signal, () => outcomes.push('open'), m => outcomes.push(`fail ${m}`))
  assert.deepEqual(outcomes, ['fail intake refused'])
  assert.equal(calls.length - before, 1)
})

test('the confirm dialog shows an editable generated id, the changed lines and one short frozen-Study line', () => {
  setLanguage('en')
  const s = study()
  const rows = studyParamRows(s, null, en)
  const changes = { horizon: 5, predictionAssets: ['A', 'B'] }
  const lines = changeLines(rows, frozen(), changes)
  assert.deepEqual(lines.map(l => [l.label, l.from, l.to]), [
    [rows.find(r => r.id === 'horizon')!.label, '1-bar', '5-bar'],
    [rows.find(r => r.id === 'universe')!.label, 'A, B, C, D', 'A, B'],
  ])
  const html = renderToStaticMarkup(<FactorVariantDialog b={b} projectId="momentum" study="ohlcv-factor-quality" session={null} changes={changes} lines={lines} onClose={() => {}} onLaunched={() => {}} />)
  assert.match(html, /<label class="afield">New Project id<input class="fe-input mono"[^>]*value="momentum-h5-n2"/)
  assert.equal(html.split('The frozen Study is not changed; a new Project gets these settings.').length - 1, 1)
  assert.match(html, /1-bar<\/span> → <span class="mono" translate="no">5-bar/)
  // The note lives in the dialog only: no other page source carries it.
  const pages = readdirSync(resolve(SRC, 'pages')).filter(f => /\.tsx?$/.test(f) && f !== 'FactorVariantDialog.tsx')
  for (const file of pages) assert.ok(!readFileSync(resolve(SRC, 'pages', file), 'utf8').includes('The frozen Study is not changed'), file)
})

// ------------------------------------------------------------------- factor.variant trial gate and stale previews

/** Answer each request from `reply` with its own HTTP status; record the bodies sent. */
function respond(t: TestContext, reply: (body: Record<string, unknown>, n: number) => { status: number; data?: unknown; error?: Record<string, unknown> }) {
  const sent: Record<string, unknown>[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = (async (_: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    sent.push(body)
    const { status, data, error } = reply(body, sent.length)
    return new Response(JSON.stringify(error ? { ok: false, error } : { ok: true, data }), { status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  })
  return sent
}
// Core's message as autoquant/trial_gate.py words it.
const GATE = 'Family tf-0123456789abcdef already has 3 trials from Projects momentum, reversal; this command would spend counted trial 4 of 20 per 30 days against the same question from another Project. Repeating a question across Projects is the selection-bias risk; rerun with --confirm-trial only after deciding it is worth another try.'
const trialFacts = { familyId: 'tf-0123456789abcdef', otherProjects: ['momentum', 'reversal'], otherProjectTrials: 3, nextTrial: 4, notice: 'starting a Session opens a trial family; the baseline Run counts as one source trial unless an identical successful one is reused', confirmTrial: true }
const variantPreview = (newProject: string, trial: Record<string, unknown> | undefined = trialFacts) => ({
  actionId: 'factor.variant', project: 'momentum', newProject, params: { study: 's', newProject }, commandHash: `hash-${newProject}`, display: `project.intake ${newProject}; session.start ${newProject}`,
  writes: 'Creates a new Factor Project and starts its baseline Session.', requiresSecondConfirm: true, trial,
}) as unknown as VariantPreview

test('the first variant preview omits confirmTrial; Core’s cross-Project refusal comes back as a gate, then confirmTrial is sent', async t => {
  const sent = respond(t, body => (body.params as { confirmTrial?: boolean }).confirmTrial
    ? { status: 200, data: variantPreview('momentum-h5') }
    : { status: 409, error: { code: 'trial-gate.confirmation-required', message: GATE } })
  const first = await reviewVariant(b, 'momentum', variantParams('s', 'momentum-h5', { horizon: 5 }, null))
  assert.deepEqual(first, { kind: 'gate', message: GATE }, 'the backend message is kept verbatim')
  assert.equal('confirmTrial' in (sent[0].params as object), false)
  const second = await reviewVariant(b, 'momentum', variantParams('s', 'momentum-h5', { horizon: 5 }, null, null, true))
  assert.equal(second.kind, 'preview')
  assert.equal((sent[1].params as { confirmTrial?: boolean }).confirmTrial, true)
  // The dialog previews the generated id without the acknowledgement and acknowledges only through the gate's checkbox.
  const dialog = readFileSync(resolve(SRC, 'pages/FactorVariantDialog.tsx'), 'utf8')
  assert.match(dialog, /useEffect\(\(\) => \{ void review\(id, false\); return \(\) => requests\.cancel\(\) \}, \[\]\)/)
  assert.match(dialog, /if \(acknowledged\) void review\(id, true\)/)
  // The gate notice and the preview's trial facts come before the pinned second confirmation.
  assert.match(dialog, /\{gate && <TrialGateNotice [\s\S]*\{shown\.trial && <VariantTrialFacts trial=\{shown\.trial\} \/>\}[\s\S]*<div className="adialog-pinned">/)
})

test('other trial-gate refusals keep their backend reason and never become an acknowledgement', async t => {
  respond(t, body => ({ status: 409, error: body.project === 'budget'
    ? { code: 'trial-gate.budget-exhausted', message: 'Trial family tf-1 already spent 20 of 20 counted trials in the last 30 days (planned 1); the desk policy (default) refuses more' }
    : { code: 'trial-gate.family-declaration-required', message: 'Study s may repeat trial family tf-2. State the caller-owned answer first' } }))
  await assert.rejects(reviewVariant(b, 'budget', variantParams('s', 'n', undefined, null)), /already spent 20 of 20 counted trials/)
  // A declaration refusal is the declaration flow, not an error and not an acknowledgement.
  assert.deepEqual(await reviewVariant(b, 'declare', variantParams('s', 'n', undefined, null, null, true)), { kind: 'declare', families: [] })
})

test('the gate notice shows Core’s message as written with its own acknowledgement; trial facts come before the second confirmation', () => {
  setLanguage('en')
  const notice = renderToStaticMarkup(<TrialGateNotice gate={{ message: GATE, acknowledged: false }} onAcknowledge={() => {}} />)
  assert.match(notice, /^<div class="trial atrial idea-trial" role="alert" data-gate="confirmation-required"><p class="trial-head">/)
  assert.ok(notice.includes(`<p class="trial-head">${GATE}</p>`), notice)
  assert.match(notice, /<label[^>]*><input\b[^>]*aria-checked="false"[^>]*\/>I have read this and still want to spend the trial\.<\/label>/)
  // Until acknowledged, nothing can be previewed or confirmed.
  const base = { busy: false, idReason: null, preview: null, id: 'momentum-h5', second: false, onReview: () => {}, onConfirm: () => {} }
  const blocked = variantPrimary({ ...base, gate: { message: GATE, acknowledged: false } })
  assert.deepEqual([blocked.label, blocked.disabled, blocked.disabledReason], ['Preview again', true, 'Acknowledge the repeated trial before previewing again.'])
  assert.equal(variantPrimary({ ...base, gate: { message: GATE, acknowledged: true } }).disabled, undefined)
  // Facts read as published; an absent field is a dash, never zero.
  const facts = renderToStaticMarkup(<VariantTrialFacts trial={trialFacts} />)
  assert.equal(facts, renderToStaticMarkup(<TrialNote head="Counted trial in the target family: 4"><dl className="akv">
    <dt>Trial family</dt><dd><span className="mono" translate="no">tf-0123456789abcdef</span></dd>
    <dt>Trials from other Projects</dt><dd><span className="mono">3</span><> · <span className="mono" translate="no">momentum, reversal</span></></dd>
  </dl><p className="small">{trialFacts.notice}</p></TrialNote>))
  const sparse = renderToStaticMarkup(<VariantTrialFacts trial={{ familyId: null }} />)
  assert.match(sparse, /Counted trial in the target family: —<\/p><dl class="akv"><dt>Trial family<\/dt><dd><span class="mono" translate="no">—<\/span><\/dd><dt>Trials from other Projects<\/dt><dd><span class="mono">—<\/span><\/dd><\/dl><\/div>$/)
  // The session.start dialog renders its trial block through the same component.
  const workbench = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(workbench, /\{preview\.trial && <TrialNote head=/)
  assert.doesNotMatch(workbench, /className="trial atrial/)
  // In Chinese both server sentences of the dialog and the gate message are translated.
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<><VariantTrialFacts trial={trialFacts} /><TrialGateNotice gate={{ message: GATE, acknowledged: true }} onAcknowledge={() => {}} /></>)
    assert.match(zh, /目标试验族中的计数试验序号：4/)
    assert.match(zh, /<p class="small">启动会话会开启一个试验族；基线运行计为一次源码试验，除非复用相同且成功的基线运行<\/p>/)
    assert.match(zh, /试验族 tf-0123456789abcdef 已有来自项目 momentum, reversal 的 3 次试验；此操作将针对另一个项目已问过的同一问题，花费每 30 天 20 次中的第 4 次计数试验。/)
    assert.doesNotMatch(zh.replace(/<[^>]+>/g, ''), /[A-Za-z]{4,} [a-z]{3,}/, 'no English sentence remains')
  } finally { setLanguage('en') }
})

test('every Core sentence the variant dialog shows has a Chinese entry', () => {
  const catalog = JSON.parse(readFileSync(resolve(SRC, 'locales/zh-CN.json'), 'utf8')) as Record<string, string>
  const core = (file: string) => readFileSync(resolve(process.cwd(), 'autoquant', file), 'utf8')
  // A parenthesised run of adjacent Python string literals, joined the way Python joins them.
  const constant = (source: string, name: string) => [...(new RegExp(`^${name} = \\(([\\s\\S]*?)^\\)`, 'm').exec(source)?.[1] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]).join('')
  const actions = core('studio_actions.py')
  const variant = core('studio_variant.py')
  const sentences = [
    constant(actions, 'START_NOTICE'),
    constant(actions, 'START_WRITES'),
    /writes = "(Creates a new Factor Project[^"]*)"/.exec(variant)?.[1] ?? '',
    // The intake-only preview and the catalogue entry of the action.
    /writes = "(Creates the strict Factor Project[^"]*)"/.exec(variant)?.[1] ?? '',
    /"writes": "(Creates a new Factor Project[^"]*)"/.exec(variant)?.[1] ?? '',
  ]
  for (const sentence of sentences) {
    assert.ok(sentence.length > 20, 'the Core sentence was found')
    assert.ok(catalog[sentence], sentence)
  }
  assert.match(variant, /display, writes = f"session\.start \{new\}", START_WRITES\s+else:\s+display = .+\s+writes = "Creates a new Factor Project/)
  assert.match(variant, /if trial is None:\s+display = .+\s+writes = "Creates the strict Factor Project/)
  assert.match(variant, /"notice": START_NOTICE,/)
  // The gate message is Core's f-string; the catalogue holds it as a template with the same fixed words.
  const gate = /f"Family \{family\} already has \{state\['otherProjectTrials'\]\} trials from Projects \{projects\}; "\s+f"this command would spend counted trial \{state\['nextTrial'\]\} of "\s+f"\{state\['budget'\]\['maxCountedTrialsPerFamily'\]\} per \{state\['budget'\]\['windowDays'\]\} days "\s+"against the same question from another Project\. Repeating a question across Projects is the "\s+"selection-bias risk; rerun with --confirm-trial only after deciding it is worth another try\."/
  assert.match(core('trial_gate.py'), gate)
  assert.ok(catalog['Family {0} already has {1} trials from Projects {2}; this command would spend counted trial {3} of {4} per {5} days against the same question from another Project. Repeating a question across Projects is the selection-bias risk; rerun with --confirm-trial only after deciding it is worth another try.'])
})

test('only the newest preview counts, an edit clears it, and Confirm needs a preview of the id in the field', async t => {
  // Two previews in flight: the first is aborted when the second starts, so its late answer is dropped.
  const pending: { body: Record<string, unknown>; resolve: () => void }[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = ((_: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    const newProject = (body.params as { newProject: string }).newProject
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    pending.push({ body, resolve: () => resolve(Response.json({ ok: true, data: variantPreview(newProject) })) })
  })) as typeof fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  })
  const requests = latestOnly()
  const kept: string[] = []
  const review = async (id: string) => {
    const request = requests.begin()
    try { const answer = await reviewVariant(b, 'momentum', variantParams('s', id, undefined, null), request.signal); if (request.current() && answer.kind === 'preview') kept.push(answer.preview.newProject) }
    catch { if (request.current()) kept.push('error') }
  }
  const first = review('momentum-old')
  const second = review('momentum-new')
  pending[1].resolve(); pending[0].resolve()
  await Promise.all([first, second])
  assert.deepEqual(kept, ['momentum-new'])
  // Cancelling (an edit of the id or the parameters) drops the answer still on its way.
  const third = review('momentum-third')
  requests.cancel()
  pending[2].resolve()
  await third
  assert.deepEqual(kept, ['momentum-new'])
  // A preview built for another id never enables Confirm.
  const preview = variantPreview('momentum-old')
  assert.equal(previewMatches(preview, 'momentum-old'), true)
  assert.equal(previewMatches(preview, 'momentum-new'), false)
  assert.equal(previewMatches(null, 'momentum-old'), false)
  const base = { busy: false, idReason: null, gate: null, preview, second: true, onReview: () => {}, onConfirm: () => {} }
  assert.equal(variantPrimary({ ...base, id: 'momentum-new' }).label, 'Preview again')
  assert.deepEqual([variantPrimary({ ...base, id: 'momentum-old' }).label, variantPrimary({ ...base, id: 'momentum-old' }).disabled], ['Confirm and run', undefined])
  assert.equal(variantPrimary({ ...base, id: 'momentum-old', second: false }).disabled, true)
  // The dialog clears the preview on every id or parameter change and confirms only a matching preview.
  const dialog = readFileSync(resolve(SRC, 'pages/FactorVariantDialog.tsx'), 'utf8')
  assert.match(dialog, /onChange=\{e => \{ setId\(e\.target\.value\); reset\(\) \}\}/)
  assert.match(dialog, /if \(shownInputs\.current !== inputs\) \{ shownInputs\.current = inputs; reset\(\) \}/)
  assert.match(dialog, /if \(!preview \|\| !previewMatches\(preview, id\) \|\| !second \|\| busy\) return/)
})

test('a generated variant id avoids every Workspace Project id', () => {
  assert.equal(suggestVariantId('momentum', { horizon: 5 }, ['momentum', 'other']), 'momentum-h5')
  assert.equal(suggestVariantId('momentum', { horizon: 5 }, ['momentum-h5']), 'momentum-h5-2')
  assert.equal(suggestVariantId('momentum', { horizon: 5 }, ['momentum-h5', 'momentum-h5-2']), 'momentum-h5-3')
  const long = 'a'.repeat(60)
  const taken = [suggestVariantId(long, { quantiles: 10 })]
  const next = suggestVariantId(long, { quantiles: 10 }, taken)
  assert.equal(taken[0], `${long}-q10`)
  assert.equal(next, `${'a'.repeat(58)}-q10-2`, 'the source id is shortened, not the tags')
  assert.ok(next.length <= 64 && validVariantId(next, long), next)
  for (const file of ['pages/IdeaWorkbench.tsx', 'library/Tuning.tsx']) assert.match(readFileSync(resolve(SRC, file), 'utf8'), /<FactorVariantDialog [^\n]*taken=\{projectIds\}/, file)
})

test('the parameter editor labels every control, marks changed rows, keeps direction read-only and gives the groups reason', () => {
  setLanguage('en')
  const s = study()
  const rows = studyParamRows(s, null, en)
  const editor = (groupsReason: string | null, value = { ...frozen(), horizon: 5 }) => renderToStaticMarkup(<FactorParamEditor rows={rows} frozen={frozen()} value={value} onChange={() => {}}
    horizons={horizonChoices(s)} quantiles={quantileChoices(5)} universe={s.dataset.universe} groupsReason={groupsReason} />)
  const html = editor(null)
  assert.deepEqual([...html.matchAll(/data-param="([^"]+)"/g)].map(m => m[1]), ['window', 'horizon', 'groups', 'direction', 'universe'])
  assert.deepEqual([...html.matchAll(/data-param="([^"]+)" data-changed="true"/g)].map(m => m[1]), ['horizon'])
  for (const [label, date] of [['start', '2024-01-01'], ['end', '2024-12-31']]) {
    const { type, value } = inputAttrs(html, `Analysis window ${label}`)
    assert.deepEqual([type, value], ['date', date])
  }
  const choices = comboboxes(html)
  assert.equal(choices.length, 2)
  for (const box of choices) {
    const id = box.attr('id')
    assert.ok(id, 'choice trigger has a label target')
    assert.match(html, new RegExp(`<label[^>]* for="${escape(id)}"`))
  }
  const direction = html.slice(html.indexOf('data-param="direction"'), html.indexOf('data-param="universe"'))
  assert.doesNotMatch(direction, /<input|role="combobox"/)
  assert.match(direction, /class="pe-static" role="note"/)
  assert.equal(choices[0].text, '5-bar')
  assert.match(html, />4 of 6 assets</)
  const temporal = editor('Groups are unused for single-asset temporal Studies.', frozen())
  const groups = comboboxes(temporal)[1]
  assert.equal(groups.attr('disabled'), '')
  assert.equal(groups.attr('title'), 'Groups are unused for single-asset temporal Studies.')
  const describedBy = groups.attr('aria-describedby')
  assert.ok(describedBy)
  assert.match(temporal, new RegExp(`<span id="${escape(describedBy)}" class="sr-only">Groups are unused for single-asset temporal Studies.</span>`))
  assert.doesNotMatch(temporal, /data-changed/)
  // The panel shows the editor in place of the five read-only rows, keeps the folded rest, and drops the frozen lock.
  const panel = renderToStaticMarkup(<StudyParams compact study={s} editor={<p>EDITOR</p>} />)
  const [grid, more] = panel.split('<details class="sp-more">')
  assert.match(grid, /<p>EDITOR<\/p>/)
  assert.doesNotMatch(grid, /data-param=|wb-lock/)
  assert.match(more, /data-param="dataset"/)
})

test('a stale Session with unsaved source restarts with that draft; confirm sends the draft, not the hash echo', async t => {
  const draft = restartParams('ohlcv-factor-quality', 'session-old', { sha256: 'base-sha' }, 'SOURCE TEXT', true)
  assert.deepEqual(draft, { study: 'ohlcv-factor-quality', restartFrom: 'session-old', baseSha256: 'base-sha', source: 'SOURCE TEXT' })
  assert.deepEqual(restartParams('ohlcv-factor-quality', 'session-old', { sha256: 'base-sha' }, 'SOURCE TEXT', false), { study: 'ohlcv-factor-quality' })
  const echo = { study: 'ohlcv-factor-quality', restartFrom: 'session-old', baseSha256: 'base-sha', sourceSha256: 'draft-sha', sourceBytes: 11 }
  const calls = serve(t, call => call.url.endsWith('/preview') ? { actionId: 'session.start', project: 'p', params: echo, commandHash: 'hash-2', requiresSecondConfirm: true } : { jobId: 'job-3' })
  const preview = await previewRestart(b, 'p', draft)
  assert.deepEqual(calls[0].body, { actionId: 'session.start', project: 'p', params: draft })
  await launchRestart(b, preview, draft as DraftRestart, true)
  assert.deepEqual(calls[1].body, { actionId: 'session.start', project: 'p', params: draft, confirm: true, commandHash: 'hash-2', secondConfirm: true })
  // Save and Run name the fix; the field stays editable while stale.
  setLanguage('en')
  assert.equal(shortBlocked('Blocked: Session s1 is stale (Installed Harness differs from the Session baseline)'), 'Restart the session to save or run.')
  assert.equal(shortBlocked('The Session is inactive.'), 'The Session is inactive.')
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /const editorReadOnly = !b \|\| \(!doc\?\.editable && !stale\) \|\| !!busyReason/)
  assert.match(page, /restartParams\(STUDY, sessionId, doc, source, stale && dirty\)/)
  assert.match(page, /const carried = carry\.current && sessionId && sessionId !== carry\.current\.from \? carry\.current\.source : null/)
  const recovery = renderToStaticMarkup(<SessionRecovery reason="Blocked: Session s1 is stale (Harness differs)" actions command="aq" onRestart={() => {}} carriesDraft />)
  assert.match(recovery, /title="Carries your unsaved source to the new Session."[^>]*>Restart session</)
  assert.doesNotMatch(renderToStaticMarkup(<SessionRecovery reason="Blocked: Session s1 is stale (Harness differs)" actions command="aq" onRestart={() => {}} />), /Carries your unsaved source/)
})

test('rename and describe preview and confirm project.describe; the title shows pencils only with actions', async t => {
  const calls = serve(t, call => call.url.endsWith('/preview')
    ? { actionId: 'project.describe', project: 'p', params: { name: 'New name', description: 'One line.' }, commandHash: 'hash-3' }
    : { actionId: 'project.describe', project: 'p', name: 'New name', description: 'One line.' })
  const preview = await previewDescribe(b, 'p', { name: '  New name ', description: 'One line. ' })
  assert.deepEqual(calls[0], { method: 'POST', url: '/api/v1/actions/preview', body: { actionId: 'project.describe', project: 'p', params: { name: 'New name', description: 'One line.' } } })
  const saved = await confirmDescribe(b, preview)
  assert.deepEqual(calls[1].body, { actionId: 'project.describe', project: 'p', params: { name: 'New name', description: 'One line.' }, confirm: true, commandHash: 'hash-3' })
  assert.equal(saved.name, 'New name')
  assert.equal(describeProblem({ name: ' ', description: '' }), 'Name: 1 to 120 characters on one line.')
  assert.equal(describeProblem({ name: 'a\nb', description: '' }), 'Name: 1 to 120 characters on one line.')
  assert.equal(describeProblem({ name: 'ok', description: 'x'.repeat(501) }), 'Description: at most 500 characters on one line.')
  assert.equal(describeProblem({ name: 'ok', description: '' }), null)
  setLanguage('en')
  const title = (bootstrap: ActionsBootstrap | null, busy = false, description = 'Does momentum rank returns?') => renderToStaticMarkup(
    <ActionsProvider workspace={{ ...syntheticWorkspace([]), actions: bootstrap ?? undefined }} routeKey="factor" go={() => {}} refresh={() => {}}>
      <FactorTitle project={{ id: 'p', name: 'Momentum', description }} busy={busy} />
    </ActionsProvider>)
  const on = title(b)
  assert.match(on, /<h1\b[^>]*>(?:<span\b[^>]*>)?Momentum</)
  assert.match(on, /<button\b[^>]*aria-label="Rename"/)
  assert.match(on, />Does momentum rank returns\?</)
  assert.match(on, /<button\b[^>]*aria-label="Edit description"/)
  assert.doesNotMatch(title(null), /aria-label="(?:Rename|Edit description)"/)
  assert.match(title(b, true), /aria-label="Rename" title="Wait for the current action to finish." aria-disabled="true"/)
  assert.match(title(null, false, ''), />No description</)
  const source = readFileSync(resolve(SRC, 'pages/FactorTitle.tsx'), 'utf8')
  assert.match(source, /if \(event\.key === 'Enter'\) \{ event\.preventDefault\(\); void submit\(\) \}/)
  assert.match(source, /if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); cancel\(\) \}/)
})

const valuesPage = (over: Partial<FactorValuesPage> = {}): FactorValuesPage => ({
  kind: 'autoquant-factor-values', projectId: 'p', runId: 'run-one', status: 'published', timestamp: '2024-10-31T00:00:00Z', split: 'validation',
  rows: Array.from({ length: 20 }, (_, i) => ({ timestamp: '2024-10-31T00:00:00Z', asset: `A${String(i + 1).padStart(2, '0')}`, factor: i === 0 ? 0.5 : -1.25 })),
  total: 45, offset: 0, limit: 20, ...over,
})

test('latest factor values: a published page is a time, asset, value table with a pager; not-published is one muted line', () => {
  setLanguage('en')
  assert.equal(factorValuesUrl('p', 'run-one', 20), '/api/v1/factor-values?project=p&run=run-one&offset=20&limit=20')
  const html = renderToStaticMarkup(<FactorValuesView data={valuesPage()} />)
  assert.match(html, /<section class="idea-values" data-measure="values" aria-label="Latest factor values">/)
  assert.match(html, /<thead><tr><th scope="col">Time<\/th><th scope="col">Asset<\/th><th scope="col" class="r">Factor value<\/th><\/tr><\/thead>/)
  assert.equal((html.match(/<tr><td class="mono">/g) ?? []).length, 20)
  assert.match(html, /<td class="mono">2024-10-31<\/td><th scope="row" translate="no">A01<\/th><td class="r">0\.5000<\/td>/)
  assert.match(html, />Total 45</)
  assert.match(html, />1–20 of 45</)
  assert.match(html, /aria-label="Previous page" aria-describedby="[^"]+" disabled=""/)
  assert.doesNotMatch(html, /aria-label="Next page" aria-describedby="[^"]+" disabled=""/)
  const single = renderToStaticMarkup(<FactorValuesView data={valuesPage({ total: 3, rows: valuesPage().rows.slice(0, 3) })} />)
  assert.match(single, />Total 3</)
  assert.doesNotMatch(single, /Previous page|Next page/, 'one page needs no pager')
  const none = renderToStaticMarkup(<FactorValuesView data={valuesPage({ status: 'not-published', rows: [], total: 0, timestamp: null, split: null })} />)
  assert.match(none, /<p class="small muted">Not published by this Run<\/p>/)
  assert.doesNotMatch(none, /<table|Total/)
})

const project = { id: 'idea', name: 'Idea', sessions: [], runs: [] } as unknown as ProjectSnapshot
const run = { id: 'run-one', studyId: 'ohlcv-factor-quality', status: 'succeeded' } as RunRow
const idea = { hypothesis: 'Does this ranking help?', hypothesisSha256: 'digest', verdictPolicy: 'factor-idea-development-v1', bindings: [], evidence: { runId: 'run-one', selectionAdjustment: { passes: true } } } as unknown as Idea
const verdict = (s: FactorDiagnostics, sections?: ReactNode) => renderToStaticMarkup(<IdeaVerdict project={project} idea={idea} study={s} run={run} job={null as Job | null} busy="" sections={sections} />)

test('the result pane reads selector, actions, status, hero, core metrics, latest values, group returns, then the diagnostics', () => {
  setLanguage('en')
  const html = verdict(study(), <p>FULL REPORT</p>)
  const markers = ['class="idea-run-selector"', 'class="idea-action-chips"', 'class="idea-status"', 'wb-verdict', 'data-measure="hero"', 'class="idea-core-metrics"', 'data-measure="values"', 'data-measure="groups"', 'data-measure="sections"']
  const positions = markers.map(m => html.indexOf(m))
  positions.forEach((n, i) => assert.ok(n >= 0 && (!i || n > positions[i - 1]), markers[i]))
  assert.doesNotMatch(html, /result-pair/)
  const groups = /<section class="idea-groups" data-measure="groups" aria-label="Group returns">([\s\S]*?)<\/section>/.exec(html)
  assert.ok(groups)
  assert.match(groups[1], /class="tear-derived"/)
  assert.match(groups[1], /Validation · 1-bar primary horizon/)
  assert.match(html, />AI optimise</)
  // Without a published group statistics block, the table is absent and the order otherwise holds.
  const temporal = study()
  temporal.predictionUniverse.evaluationMode = 'single-asset-temporal'
  temporal.tearSheet = { schemaVersion: 2, status: 'protocol-unavailable', reason: 'cross-sectional-population-required' } as FactorDiagnostics['tearSheet']
  const single = verdict(temporal)
  assert.doesNotMatch(single, /data-measure="groups"/)
  assert.match(single, /Rank IC by horizon and split/, 'a single-asset hero stays IC by horizon')
  assert.ok(single.indexOf('class="idea-core-metrics"') < single.indexOf('data-measure="values"'))
  // Bare figure labels are hidden on this page; a caption that carries an export link stays.
  const css = readFileSync(resolve(SRC, 'pages/ideas.css'), 'utf8')
  assert.match(css, /\.idea-answer \.figure-label, \.idea-answer \.figure-caption:not\(:has\(\.figure-export\)\) \{ display: none; \}/)
})
