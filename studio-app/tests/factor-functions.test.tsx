import { combobox, inputAttrs } from './choiceMarkup'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SessionSnapshot, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { FactorLibrary } from '../src/library/FactorLibrary'
import { publishesTrades, selectStrategies, strategyColumns, StrategyLibrary, tradesText } from '../src/library/StrategyLibrary'
import { syntheticFactors, syntheticStrategies, syntheticWorkspace } from './libraryFixture'
import { launchPreviewed } from '../src/actions/candidateApi'
import type { ActionsBootstrap, CatalogSession, Preview } from '../src/actions/types'
import type { CatalogLoad } from '../src/actions/useCatalog'
import { setLanguage } from '../src/i18n'
import { editorRunReason, pickSession, type Load } from '../src/pages/FactorEditor'
import { SessionRecovery } from '../src/pages/FactorEditorState'
import { FamilyDeclaration } from '../src/actions/FamilyDeclaration'
import type { ParameterSupport } from '../src/actions/ideaApi'
import { datasetOptions, datasetGroups, datasetSuffix, presetDataset } from '../src/pages/datasetGroups'
import { capabilityReason, FactorParamEditor } from '../src/pages/FactorParamEditor'
import { getRunSources, hasCodeTab, RunParametersDialog, RunSourcesView } from '../src/pages/RunParametersDialog'
import { DeclarationSteps, variantPrimary } from '../src/pages/FactorVariantDialog'
import {
  confirmVariantIntake, horizonChoices, intakeOnlyParams, previewRestart, quantileChoices, restartParams, reviewVariant, reviewVariantIntake, TARGET_STUDY, variantParams,
  type VariantPreview,
} from '../src/pages/factorVariant'
import { boundRunReason, candidateDiffersFromLeader, startBlocked } from '../src/pages/IdeaWorkbench'
import type { FactorDiagnostics } from '../src/api'
import { IcOverTime } from '../src/pages/FactorCharts'
import { publishesPearsonPath, samplePoints } from '../src/pages/factorMath'
import { FactorTearSheet, pearsonByHorizon } from '../src/pages/FactorTearSheet'
import { tearStudy } from './tearSheetFixture'
import { RunHistoryView, RunObjectList, runObjects } from '../src/library/RunHistory'
import { publishesTurnover, turnoverOf } from '../src/library/runColumns'
import type { HistoryRun } from '../src/library/runHistoryApi'

const SRC = resolve(process.cwd(), 'studio-app/src')
const b: ActionsBootstrap = { enabled: true, token: 't', tokenHeader: 'X-Test', catalog: '' }
const STUDY = 'ohlcv-factor-quality'

type Call = { method: string; url: string; body: Record<string, unknown> | null }
/** Answer every request from `reply` with its HTTP status; record what the page sent. */
function serve(t: TestContext, reply: (call: Call, n: number) => { status?: number; data?: unknown; error?: Record<string, unknown>; raw?: Response }): Call[] {
  const calls: Call[] = []
  const previousFetch = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null }
    calls.push(call)
    const { status = 200, data, error, raw } = reply(call, calls.length)
    if (raw) return raw
    return new Response(JSON.stringify(error ? { ok: false, error } : { ok: true, data }), { status, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  })
  return calls
}

// ------------------------------------------------------------------ 1. stale restart with a carried draft (WP2a)

test('the candidate differs from the leader only when the snapshot hashes the file the editor loaded', () => {
  const session = (candidate: SessionSnapshot['candidate'], leader = 'leader-hash'): SessionSnapshot =>
    ({ id: 's2', session: { id: 's2', status: 'active', studyId: STUDY, leader: { runId: 'run-1', sourceHash: leader } }, candidate }) as SessionSnapshot
  const carried = { sourceHash: 'draft-hash', sourceHashes: { 'factors/candidate.py': 'file-sha' }, differsFromLeader: true }
  assert.equal(candidateDiffersFromLeader(session(carried), 'file-sha'), true)
  assert.equal(candidateDiffersFromLeader(session({ ...carried, sourceHash: 'leader-hash' }), 'file-sha'), false)
  // The snapshot describes another file (the page saved since), or omits a hash: the page cannot tell.
  assert.equal(candidateDiffersFromLeader(session(carried), 'other-sha'), null)
  assert.equal(candidateDiffersFromLeader(session(null), 'file-sha'), null)
  assert.equal(candidateDiffersFromLeader(session({ sourceHashes: carried.sourceHashes }), 'file-sha'), null)
  assert.equal(candidateDiffersFromLeader(session(carried, ''), 'file-sha'), null)
  assert.equal(candidateDiffersFromLeader(undefined, 'file-sha'), null)
  assert.equal(candidateDiffersFromLeader(session(carried), null), null)
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /boundRunReason\(\{ doc, source, hasRun: !!latest, sessionId, note, savedForTrial, differs: candidateDiffersFromLeader\(session, doc\?\.sha256\) \}\)/)
})

test('the strategy Code tab: after a restart the fresh Session is picked and its carried candidate can run', () => {
  setLanguage('en')
  const stale: CatalogSession = { session: 'session-old', available: false, blockedBy: 'Blocked: Session session-old is stale (Installed Harness differs from the Session baseline)' }
  const fresh: CatalogSession = { session: 'session-new', available: true, blockedBy: null }
  const picked = pickSession([stale, fresh], true)
  assert.equal(picked?.session, 'session-new')
  const ready: Load = { state: 'ready', doc: { source: 'DRAFT', sha256: 'sha', editable: true } as Extract<Load, { state: 'ready' }>['doc'] }
  const base = { mode: 'on' as const, catalog: { state: 'ready' as const }, activeJob: null, staleReason: null, picked, dirty: false, load: ready, conflict: false, hypProblem: null, phase: 'idle' as const }
  assert.deepEqual(editorRunReason(base), { reason: null, retry: false }, 'Core marks the carried draft available: no cosmetic edit')
  // A plain restart (no draft) holds the leader's source: Core blocks it until the field is edited.
  const same: CatalogSession = { session: 'session-new', available: false, blockedBy: 'Blocked: Session session-new candidate does not differ from the leader' }
  assert.equal(editorRunReason({ ...base, picked: same }).reason, same.blockedBy)
  assert.equal(editorRunReason({ ...base, picked: same, dirty: true }).reason, null, 'Run saves the edit first')
  assert.equal(editorRunReason({ ...base, staleReason: stale.blockedBy }).reason, 'Restart the session to save or run.')
  assert.deepEqual(editorRunReason({ ...base, catalog: { state: 'error', title: 'Could not load.', detail: 'HTTP 500' } }), { reason: 'Could not load. HTTP 500', retry: true })
})

test('after a draft restart the carried candidate differs from the leader, so Run analysis needs only a note', () => {
  setLanguage('en')
  // The new Session's editor shows the carried draft as saved; the page-local "saved for trial" flag was reset on load.
  const carried = { source: 'DRAFT', editable: true, blockedReason: undefined }
  const base = { doc: carried, source: 'DRAFT', hasRun: true, sessionId: 'session-new', note: 'Carry the 20-bar lookback', savedForTrial: false }
  assert.equal(boundRunReason({ ...base, differs: true }), null, 'no cosmetic edit is needed')
  assert.equal(boundRunReason({ ...base, differs: true, note: 'short' }), 'Describe this next trial in at least 8 characters.')
  // The saved candidate is the leader's source: another trial needs an edit.
  assert.equal(boundRunReason({ ...base, differs: false }), 'Edit the candidate before spending another trial.')
  assert.equal(boundRunReason({ ...base, differs: false, source: 'EDITED' }), null, 'an unsaved edit is saved before the trial')
  // Without a snapshot that describes this file, the page falls back to its own save flag.
  assert.equal(boundRunReason({ ...base, differs: null }), 'Edit the candidate before spending another trial.')
  assert.equal(boundRunReason({ ...base, differs: null, savedForTrial: true }), null)
})

// ------------------------------------------------------------------ 2. family declaration inside the variant dialog (WP2b)

// Core's refusal as autoquant/studio_variant.py variant_trial raises it before the target exists.
const DECLARE_REFUSAL = {
  code: 'trial-gate.family-declaration-required',
  message: 'This Study may repeat trial family tf-aaaaaaaaaaaaaaaa. First preview the same factor.variant with params.intakeOnly:true. …',
  context: { scope: 'global', trialGate: { familyId: 'tf-bbbbbbbbbbbbbbbb', declarationRequired: true, possibleRelatedFamilies: [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Do losers of the past week beat winners?' }] } },
}

test('a variant whose target needs a family declaration enters the declaration flow instead of failing', async t => {
  serve(t, () => ({ status: 409, error: DECLARE_REFUSAL }))
  const answer = await reviewVariant(b, 'momentum', variantParams(STUDY, 'momentum-h5', { horizon: 5 }, null))
  assert.deepEqual(answer, { kind: 'declare', families: [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Do losers of the past week beat winners?' }] })
})

test('the declaration recovery previews intake only, confirms it with the second confirmation, then previews the counted baseline again', async t => {
  const families = [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Do losers of the past week beat winners?' }]
  const intake = { actionId: 'factor.variant', project: 'momentum', newProject: 'momentum-h5', params: { study: STUDY, newProject: 'momentum-h5', changes: { horizon: 5 }, intakeOnly: true },
    commandHash: 'hash-intake', display: 'project.intake momentum-h5', writes: 'Creates the strict Factor Project with the selected factor files. No Session or trial.', requiresSecondConfirm: true, trial: null }
  let targetExists = false
  const calls = serve(t, call => {
    if (call.url === '/api/v1/actions/preview') {
      const params = call.body?.params as Record<string, unknown>
      // Before the target exists the intake-only preview is offered; afterwards Core refuses it with the same code.
      if (params.intakeOnly) return targetExists ? { status: 409, error: DECLARE_REFUSAL } : { data: intake }
      return { status: 409, error: DECLARE_REFUSAL }
    }
    if (call.url === '/api/v1/actions') return { data: { project: 'momentum-h5', jobId: 'job-intake', status: 'queued' } }
    return { data: { jobId: 'job-intake', actionId: 'factor.variant', status: 'succeeded' } }
  })
  const params = variantParams(STUDY, 'momentum-h5', { horizon: 5 }, null, null, true)
  const first = await reviewVariantIntake(b, 'momentum', params)
  assert.equal(first.kind, 'intake')
  // Same inputs plus intakeOnly; the gate acknowledgement is never carried into the intake-only preview.
  assert.deepEqual(calls[0].body, { actionId: 'factor.variant', project: 'momentum', params: { study: STUDY, newProject: 'momentum-h5', changes: { horizon: 5 }, intakeOnly: true } })
  assert.deepEqual(intakeOnlyParams(params), { study: STUDY, newProject: 'momentum-h5', changes: { horizon: 5 }, intakeOnly: true })
  const job = await confirmVariantIntake(b, (first as Extract<typeof first, { kind: 'intake' }>).preview)
  assert.equal(job.status, 'succeeded')
  assert.deepEqual(calls[1].body, { actionId: 'factor.variant', project: 'momentum', params: intake.params, confirm: true, commandHash: 'hash-intake', secondConfirm: true })
  assert.deepEqual(calls.slice(2).map(c => `${c.method} ${c.url}`), ['GET /api/v1/jobs/job-intake'])
  targetExists = true
  assert.deepEqual(await reviewVariantIntake(b, 'momentum', params), { kind: 'declare', families }, 'the target exists: declare on it next')
  // The dialog declares on the new Project's Study, never preselects an answer, and previews the counted baseline again after it.
  const dialog = readFileSync(resolve(SRC, 'pages/FactorVariantDialog.tsx'), 'utf8')
  assert.match(dialog, /<FamilyDeclaration bootstrap=\{b\} projectId=\{id\} studyId=\{TARGET_STUDY\} families=\{declaring\.families\} onDeclared=\{\(\) => void review\(id, false\)\} \/>/)
  assert.match(dialog, /const intake = await reviewVariantIntake\(b, projectId, params, request\.signal\)/)
  assert.match(dialog, /else if \(relatedFamilies\(e\)\) declare = true/)
  assert.equal(TARGET_STUDY, 'ohlcv-factor-quality')
  assert.match(readFileSync(resolve(process.cwd(), 'autoquant/templates.py'), 'utf8'), /^OHLCV_STUDY_ID = "ohlcv-factor-quality"$/m)
})

test('a failed intake job keeps the dialog in the intake step with the job reason', async t => {
  serve(t, call => call.url === '/api/v1/actions'
    ? { data: { project: 'momentum-h5', jobId: 'job-x' } }
    : { data: { jobId: 'job-x', actionId: 'factor.variant', status: 'failed', result: { error: { message: 'Staged package changed' } } } })
  await assert.rejects(confirmVariantIntake(b, { actionId: 'factor.variant', project: 'momentum', params: {}, commandHash: 'h' } as unknown as VariantPreview), /Staged package changed/)
})

test('the declaration steps show the intake command and its consequence; the footer creates only after the acknowledgement', () => {
  setLanguage('en')
  const families = [{ familyId: 'tf-aaaaaaaaaaaaaaaa', question: 'Q?' }]
  const intake = { actionId: 'factor.variant', project: 'momentum', newProject: 'momentum-h5', params: { newProject: 'momentum-h5' }, commandHash: 'hash-intake', display: 'project.intake momentum-h5', writes: 'Creates the strict Factor Project with the selected factor files. No Session or trial.' } as unknown as VariantPreview
  const steps = renderToStaticMarkup(<DeclarationSteps declaring={{ families, intake }} second={false} onSecond={() => {}} />)
  assert.match(steps, /<li aria-current="step">Create the Project<\/li><li>Declare the trial family<\/li>/)
  assert.match(steps, /tf-aaaaaaaaaaaaaaaa/)
  assert.match(steps, /<pre class="cmd mono" translate="no">project\.intake momentum-h5<\/pre>/)
  assert.match(steps, /Creates the strict Factor Project with the selected factor files\. No Session or trial\./)
  assert.match(steps, /<input\b[^>]*aria-checked="false"[^>]*\/>I understand this creates the Project with its factor files, without a Session or a trial\./)
  const declare = renderToStaticMarkup(<DeclarationSteps declaring={{ families, intake: null }} second={false} onSecond={() => {}} />)
  assert.match(declare, /<li>Create the Project<\/li><li aria-current="step">Declare the trial family<\/li>/)
  assert.doesNotMatch(declare, /<pre|checkbox/)
  // No family is preselected in the declaration the dialog shows next.
  const question = renderToStaticMarkup(<FamilyDeclaration bootstrap={b} projectId="momentum-h5" studyId={STUDY} families={families} onDeclared={() => {}} />)
  assert.doesNotMatch(question, /checked/)

  const base = { busy: false, idReason: null, gate: null, preview: null, id: 'momentum-h5', second: false, onReview: () => {}, onConfirm: () => {}, onCreate: () => {} }
  const waiting = variantPrimary({ ...base, declaring: { families, intake }, intakeSecond: false })
  assert.deepEqual([waiting.label, waiting.disabled, waiting.disabledReason], ['Create the Project', true, 'Acknowledge creating the Project before confirming.'])
  const ready = variantPrimary({ ...base, declaring: { families, intake }, intakeSecond: true })
  assert.deepEqual([ready.label, ready.disabled], ['Create the Project', undefined])
  assert.equal(variantPrimary({ ...base, id: 'other-id', declaring: { families, intake }, intakeSecond: true }).label, 'Preview again', 'an intake preview of another id is never confirmed')
  const declaring = variantPrimary({ ...base, declaring: { families, intake: null } })
  assert.deepEqual([declaring.label, declaring.disabled, declaring.disabledReason], ['Confirm and run', true, 'Record the trial family declaration first.'])
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<DeclarationSteps declaring={{ families, intake }} second={false} onSecond={() => {}} />)
    assert.doesNotMatch(zh.replace(/<pre[\s\S]*?<\/pre>|<span class="mono"[^>]*>[^<]*<\/span>|<p class="mono small">[^<]*<\/p>/g, '').replace(/<[^>]+>/g, ' '), /[A-Za-z]{4,} [a-z]{3,}/, 'every label is translated')
  } finally { setLanguage('en') }
})

// ------------------------------------------------------------------ 6. horizons Core accepts for a variant (WP5)

test('the variant offers 3, 20 and 30 bars beside the reference horizons; groups stay at what Core accepts', () => {
  const study = (horizons: number[], primary: number) => ({ protocol: { horizons, primaryHorizon: primary } }) as unknown as Parameters<typeof horizonChoices>[0]
  assert.deepEqual(horizonChoices(study([1], 1)), [1, 3, 5, 10, 20, 30])
  assert.deepEqual(horizonChoices(study([45, 90], 45)), [1, 3, 5, 10, 20, 30, 45], 'a declared horizon beyond 60 bars is not offered')
  assert.deepEqual(quantileChoices(null), [3, 5, 10], 'Core refuses 20 groups')
})

// ------------------------------------------------------------------ 4. per-capability parameter support and dataset groups (WP1)

const editorRows = [
  { id: 'window', label: 'Analysis window', help: 'h', frozen: '', value: '' },
  { id: 'horizon', label: 'Forward horizon', help: 'h', frozen: '', value: '' },
  { id: 'groups', label: 'Groups', help: 'h', frozen: '', value: '' },
  { id: 'universe', label: 'Prediction assets', help: 'h', frozen: '', value: '' },
] as unknown as Parameters<typeof FactorParamEditor>[0]['rows']
const editorValues = { start: '2024-01-01', end: '2024-12-31', horizon: 5, quantiles: 5, assets: ['A', 'B', 'C', 'D'] }
const paramEditor = (support?: ParameterSupport | null, groupsReason: string | null = null) => renderToStaticMarkup(<FactorParamEditor rows={editorRows} frozen={editorValues} value={editorValues}
  onChange={() => {}} horizons={[1, 5]} quantiles={[3, 5, 10]} universe={['A', 'B', 'C', 'D']} groupsReason={groupsReason} support={support} />)
const row = (html: string, id: string) => html.split(`data-param="${id}"`)[1]?.split('data-param="')[0] ?? ''

test('an unsupported capability disables its row with Core’s reason; absent support keeps every row editable', () => {
  setLanguage('en')
  const support: ParameterSupport = {
    windowSupported: { supported: false, reason: 'intake.window-unsupported' },
    crossSectionSupported: { supported: false, reason: 'study.cross-section-daily' },
    horizonSupported: { supported: true, reason: null },
    groupsSupported: { supported: false, reason: 'study.quantile-population' },
  }
  const html = paramEditor(support)
  const window = row(html, 'window')
  for (const bound of ['start', 'end']) {
    const input = inputAttrs(window, `Analysis window ${bound}`)
    assert.deepEqual([input.type, input.disabled], ['date', ''])
  }
  assert.match(window, /data-reason="intake.window-unsupported">A date window applies only to daily date-only packages\.</)
  assert.doesNotMatch(row(html, 'horizon'), /disabled|data-reason/)
  assert.equal(combobox(row(html, 'groups')).attr('disabled'), '')
  assert.match(row(html, 'groups'), /data-reason="study.quantile-population">Groups need a cross-sectional prediction population\.</)
  // Every disabled control names its reason element.
  for (const [, ref] of html.matchAll(/aria-describedby="([^"]+)"/g)) assert.match(html, new RegExp(`id="${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  // An unknown code is shown as published.
  assert.match(paramEditor({ horizonSupported: { supported: false, reason: 'horizon.future-code' } }), /data-reason="horizon.future-code">horizon.future-code</)
  // Absent or null support: today's editor, unchanged.
  const plain = paramEditor(undefined)
  assert.equal(paramEditor(null), plain)
  assert.equal(paramEditor({ windowSupported: { supported: true, reason: null } }), plain)
  assert.doesNotMatch(plain, /disabled|data-reason/)
  // The legacy temporal groups reason is kept when the server publishes no support.
  const reason = 'Groups are unused for single-asset temporal Studies.'
  const groups = combobox(row(paramEditor(undefined, reason), 'groups'))
  assert.deepEqual([groups.attr('disabled'), groups.attr('title')], ['', reason])
  setLanguage('zh')
  try {
    for (const code of ['intake.window-unsupported', 'study.cross-section-daily', 'study.cross-section-universe', 'intake.cross-section-mode', 'study.quantile-population', 'horizon.insufficient-history']) {
      assert.doesNotMatch(capabilityReason({ supported: false, reason: code })!.text, /[A-Za-z]{3,}/, code)
    }
  } finally { setLanguage('en') }
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /disabled=\{!!busyReason\} support=\{idea\?\.parameterSupport\} \/>/)
})

test('staged datasets are grouped by asset class and base interval; intraday packages stay selectable', () => {
  setLanguage('en')
  const pkg = (id: string, frequency: string, assetClass?: string) => ({ path: `data/${id}`, id, sha256: 's', assets: ['A'], provider: 'p', adjustment: 'raw', frequency, ...(assetClass ? { assetClass } : {}) })
  const listed = [pkg('us-daily', '1d', 'equity'), pkg('btc-hourly', '1h', 'crypto'), pkg('us-daily-2', '1d', 'equity'), pkg('spy-hourly', '1h')]
  assert.deepEqual(datasetGroups(listed).map(g => [g.label, g.datasets.map(d => d.id)]), [
    ['Equity · 1d', ['us-daily', 'us-daily-2']], ['Crypto · 1h', ['btc-hourly']], ['1h', ['spy-hourly']],
  ])
  const hourly = datasetOptions(listed).find(option => option.value === 'data/btc-hourly')
  assert.equal(hourly?.label, 'btc-hourly · p')
  assert.equal(hourly?.group, 'Crypto · 1h')
  // The declared market fields: `mixed` reads as Mixed, and the option names the package's venue and market calendar.
  const venue = { ...pkg('binance-perp', '1h', 'crypto'), venue: 'binance', market: { clock: 'continuous', calendar: '24x7', timezone: 'UTC' } }
  const mixed = { ...pkg('basket', '1d', 'mixed'), venue: null, market: { calendar: 'XNYS' } }
  assert.deepEqual(datasetGroups([venue, mixed]).map(g => g.label), ['Crypto · 1h', 'Mixed · 1d'])
  assert.deepEqual(datasetOptions([venue, mixed]).map(({ value, label, group }) => [value, label, group]), [
    ['data/binance-perp', 'binance-perp · p · binance · 24x7', 'Crypto · 1h'], ['data/basket', 'basket · p · XNYS', 'Mixed · 1d'],
  ])
  setLanguage('zh')
  try { assert.deepEqual(datasetGroups([venue, mixed]).map(g => g.label), ['加密资产 · 1h', '多类别 · 1d']) } finally { setLanguage('en') }
  // Without the newer fields every package still lists, grouped by its interval.
  assert.deepEqual(datasetGroups([pkg('a', '1d'), pkg('b', '1d')]).map(g => g.label), ['1d'])
  // The New factor dialog hands its choice to the new Project's page, which preselects it only when listed.
  assert.equal(datasetSuffix('data/btc hourly'), '&dataset=data%2Fbtc%20hourly')
  assert.equal(datasetSuffix(''), '')
  assert.equal(presetDataset('?view=factor&id=x&idea=1&dataset=data%2Fbtc-hourly', listed), 'data/btc-hourly')
  assert.equal(presetDataset('?view=factor&id=x&idea=1&dataset=data%2Fgone', listed), '')
  const dialog = readFileSync(resolve(SRC, 'pages/NewIdeaDialog.tsx'), 'utf8')
  assert.match(dialog, /go\(`\$\{routeHref\(\{ view: 'factor', id \}\)\}&idea=1\$\{datasetSuffix\(dataset\)\}`\)/)
  assert.doesNotMatch(dialog, /staged daily/)
})

// ------------------------------------------------------------------ 5. the Run's frozen code in the parameters drawer (WP4)

/** The first element under `node` whose props satisfy `match`. */
function findElement(node: unknown, match: (props: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const hit = findElement(child, match); if (hit) return hit } return null }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const props = (node as { props: Record<string, unknown> }).props
  return match(props) ? props : findElement(props.children, match)
}

test('run-sources: a server without the route hides the Code tab; Core’s refusals and files are kept as published', async t => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const files = [
    { path: 'factors/candidate.py', sha256: 'a'.repeat(64), size: 12, text: 'def f(): ...' },
    { path: 'factors/big.py', sha256: 'b'.repeat(64), size: 300000, text: null, withheld: 'too-large' },
  ]
  const answers: Response[] = [
    new Response('Not found\n', { status: 404, headers: { 'Content-Type': 'text/plain' } }),
    json(404, { schemaVersion: 1, ok: false, error: { code: 'run-sources.not-found', message: 'Unknown Run', issues: [] } }),
    json(409, { schemaVersion: 1, ok: false, error: { code: 'run-sources.tampered', message: 'Frozen Run evidence did not verify', issues: [] } }),
    json(200, { schemaVersion: 1, kind: 'autoquant-run-sources', project: 'momentum', run: 'run-1', files }),
    json(200, { ok: true, data: { projectId: 'momentum', runId: 'run-1', files: [] } }),
    json(200, { schemaVersion: 1 }),
  ]
  const calls = serve(t, (_, n) => ({ raw: answers[n - 1] }))
  assert.deepEqual(await getRunSources('momentum', 'run-1'), { state: 'absent' })
  assert.equal(calls[0].url, '/api/v1/run-sources?project=momentum&run=run-1')
  assert.equal(calls[0].method, 'GET')
  assert.deepEqual(await getRunSources('momentum', 'gone'), { state: 'error', code: 'run-sources.not-found', message: 'Unknown Run' })
  assert.deepEqual(await getRunSources('momentum', 'run-1'), { state: 'error', code: 'run-sources.tampered', message: 'Frozen Run evidence did not verify' })
  assert.deepEqual(await getRunSources('momentum', 'run-1'), { state: 'ready', sources: { project: 'momentum', run: 'run-1', files } })
  assert.deepEqual(await getRunSources('momentum', 'run-1'), { state: 'ready', sources: { project: 'momentum', run: 'run-1', files: [] } })
  assert.equal((await getRunSources('momentum', 'run-1')).state, 'error')
  assert.equal(hasCodeTab(null), false)
  assert.equal(hasCodeTab({ state: 'loading' }), false)
  assert.equal(hasCodeTab({ state: 'absent' }), false)
  assert.equal(hasCodeTab({ state: 'error', code: 'run-sources.tampered', message: 'x' }), true)
  assert.equal(hasCodeTab({ state: 'ready', sources: { project: 'p', run: 'r', files: [] } }), true)
})

test('the Code tab shows the frozen files read-only; Load into editor hands over the candidate text and nothing else', () => {
  setLanguage('en')
  const files = [
    { path: 'factors/candidate.py', sha256: 'a'.repeat(64), size: 12, text: 'def f(): ...' },
    { path: 'factors/helpers.py', sha256: 'c'.repeat(64), size: 4, text: 'x=1\n' },
    { path: 'factors/big.py', sha256: 'b'.repeat(64), size: 300000, text: null, withheld: 'too-large' },
  ]
  const ready = { state: 'ready' as const, sources: { project: 'momentum', run: 'run-1', files } }
  const loaded: string[] = []
  const html = renderToStaticMarkup(<RunSourcesView load={ready} onLoad={text => loaded.push(text)} />)
  assert.equal(html.split('Load into editor').length - 1, 1, 'only the candidate file can be loaded')
  assert.match(html, /<pre class="cmd mono" translate="no" tabindex="0">def f\(\): \.\.\.<\/pre>/)
  assert.match(html, /<pre class="cmd mono" translate="no" tabindex="0">x=1\n<\/pre>/)
  assert.match(html, /data-withheld="too-large">Withheld: larger than 256 KiB\.</)
  assert.doesNotMatch(html, /<textarea|<input/, 'read-only')
  const button = findElement(RunSourcesView({ load: ready, onLoad: text => loaded.push(text) }), p => Array.isArray(p.secondary))
  ;(button!.secondary as { onClick: () => void }[])[0].onClick()
  assert.deepEqual(loaded, ['def f(): ...'])
  const blocked = renderToStaticMarkup(<RunSourcesView load={ready} onLoad={() => {}} loadReason="An analysis is running. Wait for it to finish." />)
  assert.match(blocked, /aria-disabled="true"[^>]*>Load into editor</)
  assert.match(blocked, /An analysis is running\. Wait for it to finish\./)
  assert.match(renderToStaticMarkup(<RunSourcesView load={{ state: 'error', code: 'run-sources.tampered', message: 'Frozen Run evidence did not verify' }} />),
    /role="alert" data-code="run-sources.tampered"><span class="mono" translate="no">run-sources.tampered<\/span> Frozen Run evidence did not verify</)
  assert.equal(renderToStaticMarkup(<RunSourcesView load={{ state: 'absent' }} />), '')
  // Loading puts the text in the field only: no save, no check, no preview.
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  const body = /const loadSource = \(text: string\) => \{([\s\S]*?)\n  \}/.exec(page)?.[1] ?? ''
  assert.match(body, /setDraft\(text\)/)
  assert.doesNotMatch(body, /save|prepare|preview|launch|Candidate\(/i)
  assert.match(page, /onLoadSource=\{idea\.bound \? loadSource : undefined\} loadSourceReason=\{loadSourceReason && uiText\(loadSourceReason\)\}/)
  assert.match(readFileSync(resolve(SRC, 'pages/IdeaVerdict.tsx'), 'utf8'), /projectId=\{project\.id\} runId=\{run\?\.id \?\? null\} onLoad=\{onLoadSource\} loadReason=\{loadSourceReason\}/)
  // Before the route answered (and on servers without it) the drawer is today's parameters list.
  const dialog = renderToStaticMarkup(<RunParametersDialog open onClose={() => {}} title="Study parameters" facts={[{ label: 'Assets', value: 'A, B' }]} projectId="momentum" runId="run-1" />)
  assert.doesNotMatch(dialog, /role="tablist"/)
  assert.match(dialog, /Assets/)
})

// ------------------------------------------------------------------ 7. strategy library market facet and trades; 8. archive in the list layout

/** Server-render `node` inside the actions provider with a minimal window and a stored factor layout. */
function renderLibrary(workspace: WorkspaceSummary, node: React.ReactNode, layout: 'list' | 'cards' = 'list') {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' }, addEventListener() {}, removeEventListener() {} } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key === 'aq-studio-factor-layout' ? layout : null, setItem() {} } })
  try { return renderToStaticMarkup(<ActionsProvider workspace={workspace} routeKey="library" go={() => {}} refresh={() => {}}>{node}</ActionsProvider>) }
  finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}
const request = (assetClass: string) => ({ assets: [{ symbol: 'X', assetClass, venue: 'V' }] })

/** Read the choices in a named group, retaining their visible counts and pressed states. */
function groupChoices(html: string, label: string) {
  const tag = (html.match(/<div\b[^>]*>/g) ?? []).find(t => t.includes(' role="group"') && t.includes(` aria-label="${label}"`))
  assert.ok(tag, `expected group named ${label}`)
  const group = html.slice(html.indexOf(tag) + tag.length).split('</div>', 1)[0]
  return [...group.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, body]) => {
    assert.match(attrs, / type="button"/)
    assert.doesNotMatch(attrs, / disabled(?:[\s=]|$)/)
    return [body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), attrs.match(/ aria-pressed="(true|false)"/)?.[1]]
  })
}

test('the strategy library facets by the bound request’s asset class with counts and shows published trades', () => {
  setLanguage('en')
  const rows = syntheticStrategies(4)
  const s = (i: number) => rows[i].library!.strategy!
  s(0).request = request('crypto'); s(0).trades = 61
  s(1).request = request('crypto'); s(1).trades = 0
  s(2).request = request('equity')
  s(3).request = null
  const all = selectStrategies(rows, { query: '', status: 'All', assetClass: 'All' })
  assert.deepEqual(all.classOptions, ['All', 'equity', 'crypto', ':undeclared'])
  assert.deepEqual(all.classCounts, { All: 4, equity: 1, crypto: 2, ':undeclared': 1 })
  const crypto = selectStrategies(rows, { query: '', status: 'All', assetClass: 'crypto' })
  assert.deepEqual(crypto.shown.map(p => p.id), [rows[0].id, rows[1].id])
  assert.equal(crypto.statusCounts.All, 2, 'status counts follow the selected class')
  assert.equal(selectStrategies(rows, { query: '', status: 'All', assetClass: 'forex' }).assetClass, 'All', 'a class that is no tab does not filter')
  assert.deepEqual(rows.map(tradesText), ['61', '0', '—', '—'])
  assert.deepEqual(strategyColumns(true).map(c => c.label), ['Name', 'Status', 'Net return', 'Net Sharpe', 'Max drawdown', 'Validation trades', 'Growth curve', 'Last updated'])
  const workspace = syntheticWorkspace(rows)
  const html = renderLibrary(workspace, <StrategyLibrary workspace={workspace} go={() => {}} />)
  assert.deepEqual(groupChoices(html, 'Asset class filter'), [['All 4', 'true'], ['Equity 1', 'false'], ['Crypto 2', 'false'], ['Undeclared 1', 'false']])
  assert.match(html, /Validation trades/)
  const cells = (html.match(/<tr class="library-row"[\s\S]*?<\/tr>/g) ?? []).map(r => [...r.matchAll(/<td class="library-num">([^<]*)<\/td>/g)].map(m => m[1])[2])
  assert.deepEqual([...cells].sort(), ['0', '61', '—', '—'])
  setLanguage('zh')
  try { assert.match(renderLibrary(workspace, <StrategyLibrary workspace={workspace} go={() => {}} />), /加密资产<span>2<\/span>[\s\S]*验证期交易次数/) } finally { setLanguage('en') }
})

test('without published requests or trades the strategy library is unchanged: no class tabs, no trades column', () => {
  setLanguage('en')
  const rows = syntheticStrategies(3)
  assert.equal(publishesTrades(rows), false)
  assert.deepEqual(selectStrategies(rows, { query: '', status: 'All', assetClass: 'All' }).classOptions, [])
  const workspace = syntheticWorkspace(rows)
  const html = renderLibrary(workspace, <StrategyLibrary workspace={workspace} go={() => {}} />)
  assert.doesNotMatch(html, /Asset class filter|Validation trades/)
  assert.equal((html.match(/<td class="library-num">/g) ?? []).length, 6, 'two numbers per row, as before')
})

test('the factor list layout archives a row the same way as its card; Restore stays reachable', () => {
  setLanguage('en')
  const rows = syntheticFactors(2)
  const workspace = { ...syntheticWorkspace(rows), archivedProjects: [{ id: 'timing', name: 'BTC timing', kind: 'factor', archivedAt: null }] }
  const catalog = { state: 'ready' as const, archivable: new Map([[rows[0].id, true], [rows[1].id, false]]), restorable: new Map([['timing', true]]) }
  const list = renderLibrary(workspace, <FactorLibrary workspace={workspace} go={() => {}} initial={{ catalog, showArchived: true }} />, 'list')
  assert.match(list, /data-layout="list"/)
  const actions = [...list.matchAll(/<td class="library-row-action">([\s\S]*?)<\/td>/g)].map(m => m[1])
  assert.equal(actions.length, 2)
  const free = actions.find(a => a.includes(`Archive ${rows[0].name}`))!
  assert.match(free, /<button(?![^>]*disabled)[^>]*aria-label="Archive [^"]+"[^>]*title="Archive"[^>]*>/)
  const busy = actions.find(a => a.includes(`Archive ${rows[1].name}`))!
  assert.match(busy, /aria-disabled="true" aria-describedby="([^"]+)"[\s\S]*<span id="\1" class="sr-only">This Project has a running job\.<\/span>/)
  assert.match(list, /aria-label="Restore BTC timing"/)
  // The card layout keeps its own button: both layouts offer the same archive.
  const cards = renderLibrary(workspace, <FactorLibrary workspace={workspace} go={() => {}} initial={{ catalog }} />, 'cards')
  for (const layout of [cards, list]) assert.equal((layout.match(/<button[^>]*aria-label="Archive [^"]+"/g) ?? []).length, 2)
})

// ------------------------------------------------------------------ 3. first Run failed with no Session

test('a failed first Run without a Session never sends the researcher to the CLI', () => {
  setLanguage('en')
  const reason = boundRunReason({ doc: null, source: '', hasRun: true, sessionId: null, note: '', savedForTrial: false, differs: null })
  assert.ok(reason, 'Run stays blocked until a Session exists')
  assert.doesNotMatch(reason, /CLI|command line/i)
  assert.equal(reason, 'There is no active Session for this retained Run.')
})

test('without a Session the recovery line offers Start session, gated by the catalogue', () => {
  setLanguage('en')
  const ready = (studies: { study: string; available: boolean; blockedBy: string | null }[] | undefined): CatalogLoad => ({
    state: 'ready', action: {} as Extract<CatalogLoad, { state: 'ready' }>['action'], target: { project: 'p', activeJob: null, sessions: [] },
    start: studies ? { project: 'p', activeJob: null, sessions: [], studies } : null,
  })
  assert.equal(startBlocked(ready([{ study: STUDY, available: true, blockedBy: null }]), STUDY), null)
  assert.equal(startBlocked(ready([{ study: STUDY, available: false, blockedBy: 'Blocked: job job-1 is already running in this Project.' }]), STUDY), 'Blocked: job job-1 is already running in this Project.')
  assert.equal(startBlocked(ready([{ study: STUDY, available: false, blockedBy: null }]), STUDY), 'Blocked: this Study cannot start a Session.')
  assert.equal(startBlocked(ready(undefined), STUDY), 'Blocked: the server does not offer Start session for this Study.')
  assert.equal(startBlocked({ state: 'loading' }, STUDY), 'Checking what can run…')
  // A catalogue that failed to load leaves the decision to the preview, which returns Core's refusal.
  assert.equal(startBlocked({ state: 'error', title: 'x', detail: 'y' }, STUDY), null)

  const reason = 'Canonical candidate is read-only after retained Runs; start a Session to edit.'
  const open = renderToStaticMarkup(<SessionRecovery reason={reason} actions command="aq" onRestart={() => {}} fresh />)
  assert.match(open, /<button\b(?![^>]*(?:disabled|aria-disabled))[^>]*>Start session<\/button>/)
  assert.doesNotMatch(open, /Restart session|CLI/)
  const blocked = renderToStaticMarkup(<SessionRecovery reason={reason} actions command="aq" onRestart={() => {}} fresh blocked="Blocked: the server does not offer Start session for this Study." />)
  assert.match(blocked, /aria-disabled="true"[^>]*>Start session</)
  assert.match(blocked, /class="wb-actions-reason"[^>]*>Blocked: the server does not offer Start session for this Study\.</)
  setLanguage('zh')
  try { assert.match(renderToStaticMarkup(<SessionRecovery reason={reason} actions command="aq" onRestart={() => {}} fresh />), />开始会话</) } finally { setLanguage('en') }
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /fresh=\{!sessionId\} blocked=\{b \? startBlocked\(catalog, STUDY\) : null\}/)
})

test('Start session without a Session previews session.start for the Study and confirms with the second acknowledgement', async t => {
  const calls = serve(t, call => ({ data: call.url.endsWith('/preview')
    ? { actionId: 'session.start', project: 'p', params: { study: STUDY }, commandHash: 'hash-s', requiresSecondConfirm: true, display: 'aq session start', writes: 'w', timeoutSeconds: 600 }
    : { jobId: 'job-s' } }))
  const inputs = restartParams(STUDY, null, null, 'DRAFT', false)
  assert.deepEqual(inputs, { study: STUDY }, 'no Session to restart from: nothing else is sent')
  assert.deepEqual(restartParams(STUDY, null, { sha256: 'x' }, 'DRAFT', true), { study: STUDY }, 'a draft is carried only from a stale Session')
  const preview = await previewRestart(b, 'p', inputs)
  assert.deepEqual(calls[0], { method: 'POST', url: '/api/v1/actions/preview', body: { actionId: 'session.start', project: 'p', params: { study: STUDY } } })
  await launchPreviewed(b, preview as Preview, true)
  assert.deepEqual(calls[1].body, { actionId: 'session.start', project: 'p', params: { study: STUDY }, confirm: true, commandHash: 'hash-s', secondConfirm: true })
})

// Item 9 (WP8/WP9): published Pearson series and decay, no browser-derived mean, run-history tags and turnover.

const DAY = 864e5
const at = (i: number) => new Date(Date.UTC(2024, 0, 2) + i * 3 * DAY).toISOString()
/** A three-split IC path; `pearson` adds Core's `pearsonIcH1` beside `rankIcH1` on every point. */
function icStudy(pearson: boolean, testRole = 'visible-diagnostic'): FactorDiagnostics {
  const points = Array.from({ length: 30 }, (_, i) => ({ timestamp: at(i), split: i < 20 ? 'train' : i < 25 ? 'validation' : 'test', rankIcH1: (i % 7) / 100, ...(pearson ? { pearsonIcH1: -(i % 5) / 100 } : {}) }))
  const summary = { meanRankIc: 0.03, meanPearsonIc: pearson ? -0.02 : null }
  return {
    run: { id: 'run-ic' },
    protocol: { primaryHorizon: 1, horizons: [1], testRole, semantics: {}, splits: { splits: { train: { start: at(0), end: at(19) }, validation: { start: at(20), end: at(24) }, test: { start: at(25), end: at(29) } } } },
    summary: { validation: summary, testAudit: summary },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D'] },
    horizonProfile: [{ horizon: 1, train: summary, validation: summary, test: summary }],
    icPath: { points, sampledRows: 30, totalRows: 30, sampling: 'every-row' },
  } as unknown as FactorDiagnostics
}

test('IC over time offers the published Pearson series beside rank IC, and draws no browser-derived mean', () => {
  const both = renderToStaticMarkup(<IcOverTime study={icStudy(true)} />)
  assert.deepEqual(groupChoices(both, 'IC measure'), [['Rank IC', 'true'], ['Pearson IC', 'false']])
  assert.match(both, /Rank IC over time, 1-bar horizon/)
  // The Pearson series is Core's per-timestamp values in time order, nothing smoothed.
  assert.deepEqual(samplePoints(icStudy(true), 1, 'pearson').map(p => p.ic), Array.from({ length: 30 }, (_, i) => -(i % 5) / 100))
  const rankOnly = renderToStaticMarkup(<IcOverTime study={icStudy(false)} />)
  assert.equal(publishesPearsonPath(icStudy(false), [1]), false)
  assert.doesNotMatch(rankOnly, /IC measure|Pearson/, 'a path without pearsonIcH{h} keeps the rank-only chart')
  for (const html of [both, rankOnly]) assert.doesNotMatch(html, /[Tt]railing|[Rr]olling/, 'no trailing mean line, legend, column or note')
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<IcOverTime study={icStudy(true)} />)
    assert.deepEqual(groupChoices(zh, 'IC 口径'), [['秩 IC', 'true'], ['Pearson IC', 'false']])
  } finally { setLanguage('en') }
})

test('Pearson IC by horizon draws Core’s published means in horizon order, only for a visible split', () => {
  const profile = [
    { horizon: 5, train: { meanPearsonIc: 0.05 }, validation: { meanPearsonIc: 0.02 }, test: { meanPearsonIc: 0.555555 } },
    { horizon: 1, train: { meanPearsonIc: 0.04 }, validation: { meanPearsonIc: 0.01 }, test: { meanPearsonIc: 0.555555 } },
  ]
  assert.deepEqual(pearsonByHorizon({ horizonProfile: profile } as unknown as FactorDiagnostics, 'validation'), { labels: ['1', '5'], values: [0.01, 0.02] })
  assert.equal(pearsonByHorizon({ horizonProfile: [{ horizon: 1, validation: { meanRankIc: 0.1 } }] } as unknown as FactorDiagnostics, 'validation'), null, 'no meanPearsonIc: nothing to draw')
  assert.equal(pearsonByHorizon({} as FactorDiagnostics, 'validation'), null, 'no horizon profile at all')
  const study = { ...tearStudy(), horizonProfile: profile } as unknown as FactorDiagnostics
  const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.match(html, /Pearson IC by horizon/)
  assert.match(html, /0\.0100/)
  // The fixture's test split is sealed: its Pearson value never reaches the page.
  assert.doesNotMatch(html, /0\.5556|0\.555555/)
  assert.doesNotMatch(renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />), /Pearson IC by horizon/)
})

const historyRun = (id: string, extra: Partial<HistoryRun> = {}): HistoryRun => ({
  id, project: { id: 'desk', name: 'Momentum desk' }, studyId: 'study', subject: 'signal', objectKind: 'factor', lane: 'Factor', verdict: 'KEEP', status: 'succeeded',
  primaryMetric: 'validation_mean_ic', primaryValue: 0.1, startedAt: '2026-11-01T12:00:00Z', durationMs: 1200, sourceHash: `src-${id}`, datasetId: 'data', costModelId: null,
  assetClass: null, baseInterval: null, testAuditVisible: false, ...extra,
})

test('run object cards carry the market and base-interval tags their Runs record; none when no Run records them', () => {
  const rows = [
    historyRun('a', { assetClass: 'crypto', baseInterval: '1h', startedAt: '2026-11-03T00:00:00Z' }),
    historyRun('b', { assetClass: 'crypto', baseInterval: '1d', startedAt: '2026-11-02T00:00:00Z' }),
    historyRun('c', { project: { id: 'bare', name: 'Bare desk' } }),
  ]
  const objects = runObjects(rows, () => true)
  assert.deepEqual(objects.map(o => [o.id, o.assetClasses, o.intervals]), [['desk', ['crypto'], ['1h', '1d']], ['bare', [], []]])
  const list = renderToStaticMarkup(<RunObjectList objects={objects} total={3} selected="desk" onSelect={() => {}} kind="" onKind={() => {}} query="" onQuery={() => {}} />)
  assert.match(list, /<span class="run-object-tags"><span[^>]*data-tag="asset-class"[^>]*>Crypto<\/span><span[^>]*data-tag="interval"[^>]*title="Base interval 1h"[^>]*translate="no"[^>]*>1h<\/span><span[^>]*data-tag="interval"[^>]*title="Base interval 1d"[^>]*translate="no"[^>]*>1d<\/span><\/span><\/button>/)
  const bare = /title="Bare desk">([\s\S]*?)<\/button>/.exec(list)?.[1] ?? ''
  assert.ok(bare && !bare.includes('run-object-tags'), 'a Run that records neither field adds no tag row')
  setLanguage('zh')
  try { assert.match(renderToStaticMarkup(<RunObjectList objects={objects} total={3} selected="desk" onSelect={() => {}} kind="" onKind={() => {}} query="" onQuery={() => {}} />), /data-tag="asset-class"[^>]*>加密资产</) } finally { setLanguage('en') }
})

test('the Run table lists turnover per year only once a row publishes it; a row without one shows a dash', () => {
  const strategyRun = (id: string, extra: Partial<HistoryRun> = {}) => historyRun(id, { objectKind: 'strategy', lane: 'Portfolio', primaryMetric: 'validation_net_sharpe', ...extra })
  const older = [historyRun('f-1'), strategyRun('p-1')]
  assert.equal(publishesTurnover(older), false)
  const before = renderToStaticMarkup(<RunHistoryView history={{ rows: older, loading: false }} go={() => {}} initial={{ object: '' }} />)
  assert.doesNotMatch(before, /Turnover/, 'older Cores publish no turnover: no column')
  const published = [historyRun('f-1', { annualizedOneWayTurnover: null }), strategyRun('p-1', { annualizedOneWayTurnover: 12.34 })]
  assert.equal(publishesTurnover(published), true)
  assert.deepEqual(published.map(turnoverOf), [null, 12.34])
  const after = renderToStaticMarkup(<RunHistoryView history={{ rows: published, loading: false }} go={() => {}} initial={{ object: '', columns: ['turnover'] }} />)
  assert.match(after, /class="lib-sort">Turnover \/ yr/)
  assert.match(after, /<span class="run-figure mono">12\.3x<\/span>/)
  assert.match(after, /<span class="run-none">—<\/span>/)
  setLanguage('zh')
  try { assert.match(renderToStaticMarkup(<RunHistoryView history={{ rows: published, loading: false }} go={() => {}} initial={{ object: '', columns: ['turnover'] }} />), /class="lib-sort">年换手率/) } finally { setLanguage('en') }
})

test('a Factor Run with a frozen bars per year shows its turnover; a published zero stays zero, an absent one is a dash', () => {
  setLanguage('en')
  const rows = [historyRun('f-1', { annualizedOneWayTurnover: 8.44, startedAt: '2026-11-03T00:00:00Z' }), historyRun('f-2', { annualizedOneWayTurnover: 0, startedAt: '2026-11-02T00:00:00Z' }), historyRun('f-3')]
  assert.deepEqual(rows.map(turnoverOf), [8.44, 0, null])
  const html = renderToStaticMarkup(<RunHistoryView history={{ rows, loading: false }} go={() => {}} initial={{ object: '', columns: ['turnover'] }} />)
  assert.match(html, /class="lib-sort">Turnover \/ yr/)
  assert.deepEqual([...html.matchAll(/<span class="run-figure mono">([^<]*x)<\/span>/g)].map(m => m[1]), ['8.4x', '0.0x'], 'the Run without a turnover shows none')
})
