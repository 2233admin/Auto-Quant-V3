import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, ProjectSnapshot, RunRow } from '../src/api'
import type { Idea } from '../src/actions/ideaApi'
import type { ActionsBootstrap, Job } from '../src/actions/types'
import { ActionRow } from '../src/components/workbench'
import { setLanguage } from '../src/i18n'
import { SessionRecovery } from '../src/pages/FactorEditorState'
import { FactorParamEditor } from '../src/pages/FactorParamEditor'
import { FactorTitle } from '../src/pages/FactorTitle'
import { factorValuesUrl, FactorValuesView, type FactorValuesPage } from '../src/pages/FactorValues'
import { FactorVariantDialog } from '../src/pages/FactorVariantDialog'
import {
  confirmDescribe, describeProblem, followVariant, frozenParams, horizonChoices, isModified, launchRestart, launchStudyVariant, paramProblem,
  previewDescribe, previewRestart, previewStudyVariant, quantileChoices, restartParams, suggestVariantId, validVariantId, variantChanges, variantParams,
  type DraftRestart, type ParamValues, type VariantPreview,
} from '../src/pages/factorVariant'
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
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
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
  assert.deepEqual(horizonChoices(study()), [1, 5, 10, 20])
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
  assert.match(html, /class="abtn abtn--primary"[^>]*>Save as new study and run</)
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
  assert.deepEqual(calls[0], { method: 'POST', url: '/api/v1/actions/preview', body: {
    actionId: 'factor.variant', project: 'momentum',
    params: { study: 'ohlcv-factor-quality', newProject: 'momentum-h5-q10', changes: { horizon: 5, quantiles: 10 }, session: 'session-1', confirmTrial: true },
  } })
  assert.deepEqual(variantParams('s', 'n', {}, null), { study: 's', newProject: 'n', changes: {}, confirmTrial: true }, 'no session key without an active Session')
  const launched = await launchStudyVariant(b, got as VariantPreview)
  assert.deepEqual(calls[1].body, { actionId: 'factor.variant', project: 'momentum', params: { echoed: true }, confirm: true, commandHash: 'hash-1', secondConfirm: true })
  assert.deepEqual(launched, { project: 'momentum-h5-q10', jobId: 'job-9', status: 'queued' })
})

test('a launched variant is followed until its target Project exists, then the page can open it', async t => {
  const calls = serve(t, () => ({ jobId: 'job-9', actionId: 'factor.variant', status: 'running' }))
  const seen: string[] = []
  const job = await followVariant(b, { project: 'momentum-h5', jobId: 'job-9' }, j => seen.push(j.status), async id => id === 'momentum-h5')
  assert.equal(job.status, 'running')
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), ['GET /api/v1/jobs/job-9', 'GET /api/v1/jobs/job-9'])
  assert.deepEqual(seen, ['running', 'running'])
  const page = readFileSync(resolve(SRC, 'pages/IdeaWorkbench.tsx'), 'utf8')
  assert.match(page, /go\(`\$\{routeHref\(\{ view: 'factor', id: launched\.project \}\)\}&idea=1`\)/)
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

test('the parameter editor labels every control, marks changed rows, keeps direction read-only and gives the groups reason', () => {
  setLanguage('en')
  const s = study()
  const rows = studyParamRows(s, null, en)
  const editor = (groupsReason: string | null, value = { ...frozen(), horizon: 5 }) => renderToStaticMarkup(<FactorParamEditor rows={rows} frozen={frozen()} value={value} onChange={() => {}}
    horizons={horizonChoices(s)} quantiles={quantileChoices(5)} universe={s.dataset.universe} groupsReason={groupsReason} />)
  const html = editor(null)
  assert.deepEqual([...html.matchAll(/data-param="([^"]+)"/g)].map(m => m[1]), ['window', 'horizon', 'groups', 'direction', 'universe'])
  assert.deepEqual([...html.matchAll(/data-param="([^"]+)" data-changed="true"/g)].map(m => m[1]), ['horizon'])
  assert.match(html, /<input type="date" aria-label="Analysis window start"[^>]*value="2024-01-01"/)
  assert.match(html, /<input type="date" aria-label="Analysis window end"[^>]*value="2024-12-31"/)
  // Each select has a <label for>; the direction row is a value, not a control.
  for (const [, id] of html.matchAll(/<select id="([^"]+)"/g)) assert.match(html, new RegExp(`<label class="pe-label" id="[^"]+" for="${escape(id)}">`))
  const direction = html.slice(html.indexOf('data-param="direction"'), html.indexOf('data-param="universe"'))
  assert.doesNotMatch(direction, /<input|<select/)
  assert.match(direction, /class="pe-static" role="note"/)
  assert.match(html, /<option value="5" selected="">5-bar<\/option>/)
  assert.match(html, />4 of 6 assets</)
  const temporal = editor('Groups are unused for single-asset temporal Studies.', frozen())
  assert.match(temporal, /<select id="[^"]+" disabled="" title="Groups are unused for single-asset temporal Studies." aria-describedby="([^"]+)"/)
  const describedBy = /aria-describedby="([^"]+)"/.exec(temporal)![1]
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
    <FactorTitle projectId="p" name="Momentum" description={description} backHref="/?view=factors" bootstrap={bootstrap} busy={busy} onSaved={() => {}} />)
  const on = title(b)
  assert.match(on, /<h1 translate="no">Momentum<\/h1><button type="button" class="ft-pencil" aria-label="Rename" title="Rename">/)
  assert.match(on, /<p title="Does momentum rank returns\?" translate="no">Does momentum rank returns\?<\/p><button type="button" class="ft-pencil" aria-label="Edit description"/)
  assert.doesNotMatch(title(null), /ft-pencil/)
  assert.match(title(b, true), /aria-label="Rename" title="Wait for the current action to finish." aria-disabled="true"/)
  assert.match(title(null, false, ''), /class="ft-empty">No description</)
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
