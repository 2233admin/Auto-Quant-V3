import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { combobox } from './choiceMarkup'
import type { FactorDiagnostics, ProjectSnapshot, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { setLanguage } from '../src/i18n'
import { confirmVariant, lockedFacts, previewVariant, VariantAction, variantDraft, VariantForm, variantQuestion } from '../src/pages/FactorEditor'
import type { StagedTable } from '../src/pages/ideaEditor'

const b = { enabled: true, token: 'test', tokenHeader: 'X-Test', catalog: '' }
const project = { id: 'original' } as ProjectSnapshot
const workspace = { projects: [], actions: b } as unknown as WorkspaceSummary
const question = 'Does  昨日强度 predict next-week returns?'
const binding = { runId: 'selected', hypothesis: question, hypothesisSha256: 'q', verdictPolicy: 'v', trialHypothesis: 'Never use this candidate note' }
const idea = { hypothesis: 'The current Project question', bindings: [{ ...binding, runId: 'latest', hypothesis: 'Another Run question' }, binding] }
const span = { start: '2022-03-02', end: '2024-06-28' }
const assets = ['F', 'D', 'C', 'A', 'E'], universe = ['A', 'B', 'C', 'D', 'E', 'F']
const digest = '53'.repeat(32)
const section = { coverage: span, matchedAssets: assets, changesInWindow: 0, observedCellsRemoved: 3 }
const table: StagedTable = { name: 'Caller archive', path: 'staging/cross-section-tables/moved.json', sha256: digest, hasListingDates: true,
  source: { name: 'Caller', retrievedAt: '2025-02-03' },
  universes: { index: { ...section, matchedAssetCount: 5 } }, groups: { industry: section }, status: { suspended: section }, exclusions: { suspended: 3, 'one-price-bar': 4 }, coverage: span }
const decoy = { ...table, sha256: 'd'.repeat(64), path: 'staging/cross-section-tables/factor-cross-section.json' }
const frozen = {
  run: { id: 'selected', studyId: 'factor-quality' }, dataset: { id: 'bars', version: 'rev4', universe, baseInterval: '1d', timeRange: span },
  protocol: { primaryHorizon: 5, horizons: [5, 20], periodsPerYear: 244.5, testRole: 'sealed', splits: { splits: { train: span, validation: span } } }, summary: {},
  predictionUniverse: { predictionAssets: assets }, tearSheet: { quantiles: 5 }, factorOutcome: { scoreDirection: 'higher-factor-predicts-higher-outcome' },
  crossSection: { status: 'available', declared: { method: 'declared-cross-section-v1', table: { path: 'strategies/factor-cross-section.json', sha256: digest },
    universe: { name: 'index', coverage: 'partial', membership: 'constant-in-window' }, exclude: ['newly-listed', 'one-price-bar', 'suspended'], min_listed_days: 90, winsorize_tail_bps: 250, neutralize: { groups: 'industry' } } },
} as unknown as FactorDiagnostics
const pkg = { id: 'bars', version: 'rev4', schemaVersion: 4, frequency: '1d', assets: universe.map(symbol => ({ symbol })) }
const inputs = { id: 'variant-2', source: 'staging/source.json', question: variantQuestion('selected', idea).text, assets }

function setupWindow(t: TestContext) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '' }, setTimeout, clearTimeout } })
  t.after(() => { if (prev) Object.defineProperty(globalThis, 'window', prev); else Reflect.deleteProperty(globalThis, 'window'); setLanguage('en') })
}

test('36: the result action has no SSR provider dependency; the form shows the selected Run question and exact initial selection', t => {
  setupWindow(t)
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw new Error('render must not submit') })
  for (const lang of ['en', 'zh'] as const) {
    setLanguage(lang)
    const title = lang === 'en' ? 'New idea with these parameters' : '用这些参数新建想法'
    const action = renderToStaticMarkup(<VariantAction project={project} study={frozen} />)
    assert.ok(action.includes(title)); assert.match(action, /<button[^>]*disabled/)
    const original = variantQuestion(frozen.run.id, idea)
    assert.deepEqual(original, { text: question, bound: true })
    assert.deepEqual(variantQuestion('no-receipt', idea), { text: idea.hypothesis, bound: false })
    const form = renderToStaticMarkup(<ActionsProvider workspace={workspace} routeKey="factor" refresh={() => {}} go={() => {}}>
      <VariantForm project={project} study={frozen} b={b} question={original} sources={[inputs.source]} close={() => {}} />
    </ActionsProvider>)
    assert.ok(form.includes(question)); assert.doesNotMatch(form, /Another Run question|Never use this candidate note/)
    assert.ok(form.includes('2022-03-02 → 2024-06-28')); assert.ok(form.includes('244.5'))
    const selected = [...form.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map(([html]) => ({ value: /value="([^"]+)"/.exec(html)?.[1], checked: /\bchecked=""/.test(html) }))
    assert.deepEqual(selected.filter(r => r.checked).map(r => r.value), universe.filter(a => assets.includes(a)))
    assert.equal(combobox(form).text, lang === 'en' ? 'Select a complete package' : '选择完整数据包')
    assert.match(form, /<input[^>]*maxLength="64"[^>]*value=""/i)
    assert.ok(form.includes(lang === 'en' ? 'trial-family budget' : '试验族')); assert.ok(form.includes(lang === 'en' ? 'not prove identical source bytes' : '字节'))
    const facts = lockedFacts({ ...frozen, crossSection: undefined })
    const fact = (label: string) => facts.find(row => row.label === label)?.value
    assert.equal(fact(lang === 'en' ? 'Exclusions' : '剔除规则'), lang === 'en' ? 'Not declared' : '未声明')
    assert.equal(fact(lang === 'en' ? 'Evaluation step' : '评估步长'), lang === 'en' ? 'Every bar' : '每根 K 线')
    assert.equal(fact(lang === 'en' ? 'Outcome length' : '收益区间'), lang === 'en' ? '5 bars, overlapping' : '5 根 K 线，相互重叠')
  }
  assert.equal(calls.mock.callCount(), 0)
})

test('forecast asset checkboxes are named by their asset codes in either language', t => {
  setupWindow(t)
  for (const lang of ['en', 'zh'] as const) {
    setLanguage(lang)
    const html = renderToStaticMarkup(<ActionsProvider workspace={workspace} routeKey="factor" refresh={() => {}} go={() => {}}>
      <VariantForm project={project} study={frozen} b={b} question={{ text: question, bound: true }} sources={[inputs.source]} close={() => {}} />
    </ActionsProvider>)
    const names = [...html.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map(([input]) => /aria-label="([^"]+)"/.exec(input)?.[1])
    assert.deepEqual(names, universe)
  }
})

test('36: digest-only discovery restores the declaration; only the final Core preview can be confirmed, and intake can be retried', async t => {
  setupWindow(t); setLanguage('en')
  const requests: { url: string; body: Record<string, unknown> }[] = []
  let fails = true, fingerprint = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body ?? '{}')); requests.push({ url, body })
    const ok = (data: unknown) => Response.json({ ok: true, data })
    if (url === '/api/v1/actions/preview' && body.actionId === 'project.create') return ok({ actionId: body.actionId })
    if (url === '/api/v1/actions/preview') return ok({ ...body, commandHash: `core-fingerprint-${++fingerprint}`, display: 'aq project intake …', requiresSecondConfirm: true,
      table: body.params.crossSection?.table ? table : null, crossSectionPreview: { tables: [decoy, table] }, package: pkg })
    if (url === '/api/v1/actions') return ok({ jobId: 'job-42' })
    if (url === '/api/v1/jobs/job-42') return ok(fails ? { status: 'failed', stderrTail: 'disk full' } : { status: 'succeeded' })
    throw new Error(`Unexpected fixture request: ${url}`)
  })
  const bare = variantDraft(frozen, []).value
  const discovered = await previewVariant(b, frozen, inputs, bare, 244.5, true)
  const discoveredBody = requests[0].body
  const base = { source: inputs.source, options: {}, name: 'variant-2', question, predictionAssets: ['F', 'D', 'C', 'A', 'E'], horizon: 5, quantiles: 5, periodsPerYear: 244.5, window: span }
  assert.deepEqual(discoveredBody, { actionId: 'project.intake', project: 'variant-2', params: base })
  const seed = variantDraft(frozen, discovered.crossSectionPreview!.tables)
  assert.equal(seed.missingTable, false); assert.equal(seed.value.barsPerYear, '244.5')
  const actualInputs = { ...inputs, question: question + ' (variant)' }
  const edited = { ...seed.value, horizon: 3, end: '2024-06-27' }
  const params = { ...base, horizon: 3, question: actualInputs.question, window: { ...span, end: '2024-06-27' }, crossSection: { table: table.path, universe: 'index', universeCoverage: 'partial', allowStaticUniverse: true, exclude: ['newly-listed', 'one-price-bar', 'suspended'], minListedDays: 90, winsorizeTailBps: 250, neutralizeGroups: 'industry' } }
  const preview = await previewVariant(b, frozen, actualInputs, edited, 244.5, false, digest)
  assert.deepEqual(requests[2].body, { actionId: 'project.intake', project: 'variant-2', params })
  assert.deepEqual(requests[3].body, { actionId: 'project.create', project: 'variant-2', params: { id: 'variant-2', name: 'variant-2', description: actualInputs.question, template: 'ohlcv-factor-lab' } })
  assert.ok(requests.every(r => r.url === '/api/v1/actions/preview'))
  await assert.rejects(confirmVariant(b, preview), /disk full/)
  fails = false
  const retry = await previewVariant(b, frozen, actualInputs, edited, 244.5, false, digest)
  assert.notEqual(retry.commandHash, preview.commandHash)
  assert.match(await confirmVariant(b, retry), /variant-2.*idea=1/)
  const writes = requests.filter(r => r.url === '/api/v1/actions').map(r => r.body)
  assert.deepEqual(writes, [preview, retry].map(p => ({ actionId: 'project.intake', project: 'variant-2', params, commandHash: p.commandHash, confirm: true, secondConfirm: true })))
  assert.ok(!requests.some(r => r.body.project === project.id))
})

test('missing table keeps OHLCV-only choices, and staged identity/target changes cannot yield a confirmable preview', async t => {
  setupWindow(t); setLanguage('en')
  const seed = variantDraft(frozen, [decoy]); assert.equal(seed.missingTable, true)
  assert.equal(seed.value.groups, ''); assert.equal(seed.value.universe, ''); assert.equal(seed.value.table, '')
  let current = pkg, reported: typeof table | null = null, collision = false
  const bodies: { actionId: string; params: { crossSection?: unknown } }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/actions/preview')
    const body = JSON.parse(String(init.body)); bodies.push(body)
    if (collision && body.actionId === 'project.create') return Response.json({ ok: false, error: { code: 'studio.project-exists', message: 'Choose a new id' } }, { status: 409 })
    return Response.json({ ok: true, data: { ...body, package: current, table: reported } })
  })
  await previewVariant(b, frozen, inputs, seed.value, 244.5, false)
  assert.deepEqual(bodies[0].params.crossSection, { exclude: ['one-price-bar'], winsorizeTailBps: 250 })
  assert.equal(seed.value.start, span.start); assert.equal(seed.value.end, span.end); assert.equal(seed.value.quantiles, 5)
  const original = variantDraft(frozen, [table]).value
  reported = decoy
  await assert.rejects(previewVariant(b, frozen, inputs, original, 244.5, false, digest), /digest changed/)
  reported = null
  for (const incompatible of [{ ...pkg, version: 'older' }, { ...pkg, id: 'renamed' }, { ...pkg, assets: pkg.assets.slice(1) }]) {
    current = incompatible
    await assert.rejects(previewVariant(b, frozen, inputs, seed.value, 244.5, false), /same dataset id, version and assets/)
  }
  current = pkg; collision = true
  await assert.rejects(previewVariant(b, frozen, inputs, seed.value, 244.5, false), /Choose a new id/)
})
