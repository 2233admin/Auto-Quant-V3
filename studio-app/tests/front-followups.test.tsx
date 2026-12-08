import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProjectSnapshot, SessionSnapshot, SessionTrialRow, SessionTrials, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { DataCheckResult, ManifestCheck, runDataCheck, type DataCheckState } from '../src/components/DataCheck'
import { setLanguage } from '../src/i18n'
import { archivedEntries, FactorLibrary, type FactorLibraryInitial, type Overrides } from '../src/library/FactorLibrary'
import { confirmProjectAction, previewProjectAction, RESTORE_ID, typedConfirmation, type ArchiveCatalog, type ProjectActionPreview } from '../src/library/projectArchive'
import { RunHistoryView } from '../src/library/RunHistory'
import { runColumns, runFigures } from '../src/library/runColumns'
import type { Comparison, HistoryRun } from '../src/library/runHistoryApi'
import { SessionView } from '../src/library/Tuning'
import { TrialCurvesCard } from '../src/library/TuningCurves'
import { protocolFactRows } from '../src/pages/compare/protocolFacts'
import { FactorPage } from '../src/pages/Factor'
import { IdeaWorkbench } from '../src/pages/IdeaWorkbench'
import { syntheticFactors, syntheticWorkspace } from './libraryFixture'

const noop = () => {}
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
function inChinese<T>(run: () => T): T { setLanguage('zh'); try { return run() } finally { setLanguage('en') } }
function withGlobal<T>(name: string, value: unknown, run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  try { return run() } finally { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name) }
}
const withWindow = <T,>(run: () => T) => withGlobal('window', { location: { hash: '', search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, run)
const withCards = <T,>(run: () => T) => withGlobal('localStorage', { getItem: (key: string) => key === 'aq-studio-factor-layout' ? 'cards' : null, setItem() {} }, run)
/** A mocked fetch that records each URL and answers with `answer(url)`; fetch and window are restored once `run` settles. */
async function withFetch<T>(answer: (url: string, init?: RequestInit) => Response, run: (calls: string[]) => Promise<T>): Promise<T> {
  const calls: string[] = []
  const previous = globalThis.fetch
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  globalThis.fetch = (async (url: string, init?: RequestInit) => { calls.push(url); return answer(url, init) }) as typeof fetch
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout } })
  try { return await run(calls) } finally {
    globalThis.fetch = previous
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window')
  }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// ------------------------------------------------------------------- 1. archived Projects and restore

const library = (workspace: WorkspaceSummary, initial: FactorLibraryInitial) => withCards(() => withWindow(() => html(
  <ActionsProvider workspace={workspace} routeKey="factors" go={noop} refresh={noop}><FactorLibrary workspace={workspace} go={noop} initial={initial} /></ActionsProvider>,
)))
const ready = (archived: string[]): ArchiveCatalog => ({ state: 'ready', archivable: new Map(), restorable: new Map(archived.map(id => [id, true])) })

test('1: the Archived list names each archived Project with its kind and archive time from archivedProjects', () => {
  const workspace = { ...syntheticWorkspace([]), archivedProjects: [
    { id: 'timing', name: 'BTC timing', kind: 'factor', archivedAt: '2026-12-08T02:00:00Z' },
    { id: 'legacy', name: 'Legacy reversal', kind: 'factor', archivedAt: null },
  ] }
  // The catalog's restore targets are not the list when the Workspace publishes one.
  const page = library(workspace, { catalog: ready(['timing', 'ignored']), showArchived: true })
  assert.match(page, />Archived \(2\)<\/button>/)
  assert.match(page, /<li><span class="factor-archived-name" translate="no" title="timing">BTC timing<\/span><span[^>]*>factor<\/span><time class="factor-archived-at mono" dateTime="2026-12-08T02:00:00Z">2026-12-08 02:00<\/time><button[^>]*aria-label="Restore BTC timing"[^>]*>Restore<\/button><\/li>/)
  // A legacy archive has no recorded time: no time element, never a guessed one.
  assert.match(page, /title="legacy">Legacy reversal<\/span><span[^>]*>factor<\/span><button[^>]*aria-label="Restore Legacy reversal"/)
  assert.doesNotMatch(page, /ignored/)
  assert.match(inChinese(() => library(workspace, { catalog: ready([]), showArchived: true })), /<span[^>]*>因子<\/span>[\s\S]*aria-label="恢复 BTC timing"/)
})

test('1: without archivedProjects the list falls back to the catalog restore targets by id, and page archives and restores apply', () => {
  const overrides: Overrides = new Map([['momentum', { archived: true, name: 'Momentum one' }], ['reversal', { archived: false, name: null }]])
  // Older Core: ids only, with the page's own archive named as confirmed.
  assert.deepEqual(archivedEntries(undefined, ready(['reversal', 'carry']), overrides), [
    { id: 'carry', name: 'carry', kind: null, archivedAt: null },
    { id: 'momentum', name: 'Momentum one', kind: null, archivedAt: null },
  ])
  // Current Core: the server list wins; a page archive not yet listed is added, a page restore removed.
  assert.deepEqual(archivedEntries([{ id: 'reversal', name: 'Reversal', kind: 'factor', archivedAt: null }, { id: 'carry', name: 'Carry', kind: 'factor', archivedAt: '2026-12-01T00:00:00Z' }], ready([]), overrides), [
    { id: 'carry', name: 'Carry', kind: 'factor', archivedAt: '2026-12-01T00:00:00Z' },
    { id: 'momentum', name: 'Momentum one', kind: null, archivedAt: null },
  ])
  assert.deepEqual(archivedEntries(undefined, { state: 'loading' }, new Map()), [])
  // Rendered from ids alone: the id is the name, with no kind or time.
  const page = library(syntheticWorkspace([]), { catalog: ready(['carry']), showArchived: true })
  assert.match(page, /<li><span class="factor-archived-name" translate="no" title="carry">carry<\/span><button[^>]*aria-label="Restore carry"[^>]*>Restore<\/button><\/li>/)
})

test('1: collapsed, the Archived toggle still controls an element in the page; a failed catalog read shows one line', () => {
  const workspace = { ...syntheticWorkspace(syntheticFactors(1)), archivedProjects: [{ id: 'timing', name: 'BTC timing', kind: 'factor', archivedAt: null }] }
  const closed = library(workspace, { catalog: ready([]) })
  const toggle = /(<button\b[^>]*>)Archived \(1\)<\/button>/.exec(closed)?.[1] ?? ''
  assert.match(toggle, / aria-expanded="false"/)
  const controls = / aria-controls="([^"]+)"/.exec(toggle)?.[1]
  assert.ok(controls, 'Archived toggle must identify its panel')
  const panel = /<section\b[^>]* aria-label="Archived"[^>]*>/.exec(closed)?.[0] ?? ''
  assert.equal(/ id="([^"]+)"/.exec(panel)?.[1], controls)
  assert.match(panel, / hidden=""/)
  assert.doesNotMatch(closed, /factor-catalog-error/)
  const failed = library(workspace, { catalog: { state: 'error', copy: { title: 'Could not load the available actions: connection lost.', detail: 'Could not reach Studio.' } } })
  assert.match(failed, /<p class="small factor-catalog-error" role="alert">Could not load the available actions: connection lost\. <span class="mono">Could not reach Studio\.<\/span><\/p>/)
})

const preview = (over: Partial<ProjectActionPreview> = {}): ProjectActionPreview => ({
  actionId: RESTORE_ID, project: 'timing', params: {}, commandHash: 'sha256:h', display: 'project.restore timing', writes: '.autoquant/studio-projects/k/timing.json', requiresSecondConfirm: true, ...over,
})

test('1: restore confirms with the typed text the preview names, falling back to the old echo and then the Project id', async () => {
  assert.equal(typedConfirmation(preview({ confirmation: { kind: 'typed', expected: 'timing-typed' }, confirmationText: 'timing' }), 'timing'), 'timing-typed')
  // Older Cores: their confirmationText echo, else the Project id as today.
  assert.equal(typedConfirmation(preview({ confirmationText: 'timing' }), 'other'), 'timing')
  assert.equal(typedConfirmation(preview(), 'timing'), 'timing')
  assert.equal(typedConfirmation(preview({ confirmation: { kind: 'none' } }), 'timing'), 'timing')
  // The restore request: preview, then confirm with the text the preview asked for.
  const bodies: Record<string, unknown>[] = []
  await withFetch((_url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    bodies.push(body)
    return json({ ok: true, data: body.confirm ? { actionId: RESTORE_ID, project: 'timing' } : { ...preview(), confirmation: { kind: 'typed', expected: 'timing' } } })
  }, async (calls) => {
    const bootstrap = { enabled: true, token: 'tok', tokenHeader: 'X-Studio-Token', catalog: '/api/v1/actions' }
    const shown = await previewProjectAction(bootstrap, RESTORE_ID, 'timing')
    const expected = typedConfirmation(shown, 'timing')
    await confirmProjectAction(bootstrap, shown, expected)
    assert.deepEqual(calls, ['/api/v1/actions/preview', '/api/v1/actions'])
    assert.deepEqual(bodies[0], { actionId: 'project.restore', project: 'timing', params: {} })
    assert.deepEqual(bodies[1], { actionId: 'project.restore', project: 'timing', params: {}, confirm: true, commandHash: 'sha256:h', secondConfirm: true, confirmationText: 'timing' })
  })
})

// ------------------------------------------------------------------- 2. Run history

const protocol = { objectKind: 'strategy', lane: 'Portfolio', datasetId: 'data', splitWindows: { validation: { start: '2024-07-01', end: '2024-12-31' } } }
const run = (id: string, extra: Partial<HistoryRun> = {}): HistoryRun => ({
  id, project: { id: 'desk', name: 'Desk' }, studyId: 'study', subject: 'book', objectKind: 'strategy', lane: 'Portfolio', verdict: 'KEEP', status: 'succeeded',
  primaryMetric: 'validation_net_sharpe', primaryValue: 0.8, startedAt: '2026-11-01T12:00:00Z', durationMs: 1200, sourceHash: `src-${id}`, datasetId: 'data', costModelId: null,
  assetClass: null, baseInterval: null, testAuditVisible: false, protocol, ...extra,
})
const cols = runColumns([], noop)
const cell = (id: string, r: HistoryRun) => html(<>{cols.find(c => c.id === id)!.render(r)}</>)
const growth = [{ timestamp: '2025-01-02', split: 'train', value: 1 }, { timestamp: '2025-03-02', split: 'validation', value: 1.013 }, { timestamp: '2025-05-02', split: 'validation', value: 1.04 }]

test('2: Ended can be selected only once some Run publishes it', () => {
  const header = (rows: HistoryRun[]) => /<thead>([\s\S]*?)<\/thead>/.exec(html(<RunHistoryView history={{ rows, loading: false }} go={noop} />))?.[1] ?? ''
  assert.doesNotMatch(header([run('a'), run('b', { endedAt: null })]), /Ended/)
  const page = html(<RunHistoryView history={{ rows: [run('a', { endedAt: '2026-11-01T12:05:30Z' }), run('b')], loading: false }} go={noop} initial={{ columns: ['ended'] }} />)
  assert.match(/<thead>([\s\S]*?)<\/thead>/.exec(page)?.[1] ?? '', /Started \(UTC\)[\s\S]*Ended \(UTC\)/)
  assert.match(page, /title="2026-11-01T12:05:30Z">2026-11-01 12:05<\/span>/)
  assert.equal(cell('ended', run('b')), '<span class="mono small">—</span>')
  assert.match(inChinese(() => html(<RunHistoryView history={{ rows: [run('a', { endedAt: '2026-11-01T12:05:30Z' })], loading: false }} go={noop} />)), /结束时间 \(UTC\)/)
})

test('2: a Portfolio row draws its portfolio-net-growth points and its published Sharpe; other kinds and older rows keep today\'s cells', () => {
  const portfolio = run('p', { curveKind: 'portfolio-net-growth', points: growth, sharpe: 1.37, validationHeadlines: { netTotalReturn: 0.04, maxDrawdown: -0.02 } })
  const curve = cell('curve', portfolio)
  assert.match(curve, /data-curve="portfolio-net-growth"[^>]*aria-label="Net growth, train and validation only"/)
  // A growth line around 1.0: three published levels, three points, signed by the end value.
  assert.equal(/<polyline[^>]*points="([^"]+)"/.exec(curve)?.[1].split(' ').length, 3)
  assert.match(curve, /data-sign="positive"/)
  assert.deepEqual(runFigures(portfolio), { totalReturn: 0.04, sharpe: 1.37, maxDrawdown: -0.02 })
  // A published null Sharpe is a dash even when the objective is the net Sharpe.
  assert.equal(runFigures(run('n', { sharpe: null })).sharpe, null)
  // Older Core: no `sharpe`, the net Sharpe objective stands in; no curve kind, no curve.
  assert.equal(runFigures(run('o')).sharpe, 0.8)
  assert.equal(cell('curve', run('o', { points: growth })), '<span class="run-none">—</span>')
  // Too few levels, or Factor kinds, branch before any axis.
  assert.equal(cell('curve', run('one', { curveKind: 'portfolio-net-growth', points: growth.slice(0, 1) })), '<span class="run-none">—</span>')
  assert.match(cell('curve', run('f', { objectKind: 'factor', curveKind: 'rank-ic-by-horizon', points: [{ horizon: 1, split: 'validation', meanRankIc: 0.02 }] })), /data-curve="rank-ic-by-horizon"/)
})

test('2: a row whose Run evidence is invalid shows the badge with its cause code; other diagnostics and older rows do not', () => {
  const invalid = run('bad', { primaryValue: null, diagnostic: { code: 'studio.run-evidence-invalid', path: 'runs/bad/explorer.json', cause: 'portfolio.points' } })
  const status = cell('status', invalid)
  assert.match(status, /<span[^>]*data-state="ok"[^>]*title="succeeded"[^>]*>KEEP<\/span> <span[^>]*data-code="studio.run-evidence-invalid"[^>]*title="runs\/bad\/explorer.json"[^>]*>Evidence invalid · <code translate="no">portfolio\.points<\/code><\/span>/)
  assert.match(inChinese(() => cell('status', invalid)), /证据无效 · <code translate="no">portfolio\.points<\/code>/)
  assert.match(cell('status', run('nocause', { diagnostic: { code: 'studio.run-evidence-invalid', path: 'run-x' } })), /Evidence invalid<\/span>/)
  assert.doesNotMatch(cell('status', run('gone', { diagnostic: { code: 'studio.run-evidence-unavailable', path: 'run-y', cause: 'OSError' } })), /run-evidence-invalid/)
  assert.doesNotMatch(cell('status', run('plain')), /run-evidence-invalid/)
  // The row still lists, with its figures as dashes.
  const page = html(<RunHistoryView history={{ rows: [invalid], loading: false }} go={noop} />)
  assert.match(page, /Evidence invalid/)
  assert.match(page, /1 of 1 Runs/)
})

test('6: protocol facts of a Run without a protocol read as missing instead of throwing', () => {
  const bare = { ...run('bare'), protocol: undefined }
  const c: Comparison = { status: 'not-comparable', runs: [run('a'), bare], differences: [{ field: 'datasetId', reason: 'missing', values: ['data', null], runs: [1] }], runDifferences: [], metrics: [], trialFamilies: null }
  const rows = Object.fromEntries(protocolFactRows(c).map(r => [r.key, r]))
  assert.equal(rows.datasetId.values[1].text, '—')
  assert.equal(rows.datasetId.state, 'Different')
  assert.equal(rows.lane.values[1].text, '—')
})

// ------------------------------------------------------------------- 3. Tuning hypotheses and live trials

const trialRow = (run: string, sequence: number, extra: Partial<SessionTrialRow> = {}): SessionTrialRow => ({
  trial: { session: 'session-a', run }, sequence, role: sequence ? 'candidate' : 'baseline', verdict: sequence ? 'KEEP' : null, status: 'succeeded',
  objective: { metric: 'validation_mean_ic', direction: 'maximize' }, objectiveValue: 0.01 * (sequence + 1), parameters: { window: { start: '2024-01-01', end: '2024-12-31' }, quantiles: 5 },
  curveKind: 'long-short-growth', points: growth, ...extra,
})
const sessionSnap = { session: { id: 'session-a', status: 'active', studyId: 'study', updatedAt: '2026-11-05T00:00:00Z' }, experiments: [], decisionMatrix: { metricFamily: 'factor', objective: { direction: 'maximize', metric: 'validation_mean_ic' }, trials: [] } } as unknown as SessionSnapshot
const tuningProject = { id: 'proj', name: 'Proj', sessions: [sessionSnap], runs: [], portfolioExplorer: null } as unknown as ProjectSnapshot
const payload = (trials: SessionTrialRow[], extra: Partial<SessionTrials> = {}): SessionTrials => ({ projectId: 'proj', studyId: 'study', sessionId: 'session-a', trials, ...extra })
const tuning = (data: SessionTrials) => html(<SessionView project={tuningProject} session={sessionSnap} go={noop} trials={{ data }} />)
const tableOf = (page: string) => /<table class="tbl lib-tbl tn-table">([\s\S]*?)<\/table>/.exec(page)?.[1] ?? ''

test('3: each trial\'s hypothesis is a column when published, Core\'s baseline label translated; older rows keep the table as it was', () => {
  const rows = [trialRow('run-0', 0, { hypothesis: 'Fixed Session baseline' }), trialRow('run-1', 1, { hypothesis: 'Shorter lookback ranks better' }), trialRow('run-2', 2)]
  const table = tableOf(tuning(payload(rows)))
  assert.match(/<thead>([\s\S]*?)<\/thead>/.exec(table)?.[1] ?? '', /Parameters[\s\S]*<th scope="col">Hypothesis<\/th>[\s\S]*Objective value/)
  assert.match(table, /<span class="lib-hyp" title="Fixed Session baseline">Fixed Session baseline<\/span>/)
  assert.match(table, /<span class="lib-hyp" title="Shorter lookback ranks better">Shorter lookback ranks better<\/span>/)
  assert.match(inChinese(() => tableOf(tuning(payload(rows)))), /title="Fixed Session baseline">固定会话基线<\/span>/)
  // The curve data table names each line's hypothesis too.
  const card = html(<TrialCurvesCard rows={rows} labelOf={r => `#${r.sequence}`} marked={[]} />)
  assert.match(card, /<th scope="col">Hypothesis<\/th>/)
  assert.match(card, /<tr data-run="run-1"><th scope="row">#1<\/th><td>Shorter lookback ranks better<\/td>/)
  assert.match(card, /<title>#1 · Shorter lookback ranks better · 1\.0400<\/title>/)
  // Absent everywhere: no column, no extra title part.
  const old = [trialRow('run-0', 0), trialRow('run-1', 1)]
  assert.doesNotMatch(tuning(payload(old)), /Hypothesis/)
  assert.match(html(<TrialCurvesCard rows={old} labelOf={r => `#${r.sequence}`} marked={[]} />), /<title>#1 · 1\.0400<\/title>/)
})

test('3: a queued or running evaluation is an in-progress row after the trials; none without liveTrial', () => {
  const rows = [trialRow('run-0', 0), trialRow('run-1', 1)]
  const trialRows = (table: string) => {
    const body = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/.exec(table)?.[1] ?? ''
    return body.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []
  }
  const lastLiveRow = (table: string, status: string) => {
    const rendered = trialRows(table)
    assert.equal(rendered.length, rows.length + 1)
    const live = rendered[rows.length]
    assert.equal(/^<tr\b[^>]* data-state="([^"]+)"/.exec(live)?.[1], status)
    return live
  }
  const table = tableOf(tuning(payload(rows, { liveTrial: { jobId: 'job-42', status: 'running', hypothesis: 'Add a volume filter' } })))
  const live = lastLiveRow(table, 'running')
  assert.match(live, /<th\b[^>]* scope="row"[^>]*><span[^>]*>running<\/span><\/th>/)
  assert.match(live, /<td\b[^>]*><span[^>]* title="Add a volume filter"[^>]*>Add a volume filter<\/span> · <span(?=[^>]* translate="no")(?=[^>]* title="Job")[^>]*>job-42<\/span><\/td>/)
  // The live row spans the whole table under its first cell.
  const span = Number(/<td\b[^>]* colSpan="(\d+)"/.exec(live)?.[1])
  assert.equal(span + 1, (/<thead><tr>([\s\S]*?)<\/tr><\/thead>/.exec(table)?.[1].match(/<th /g) ?? []).length)
  const queuedTable = inChinese(() => tableOf(tuning(payload(rows, { liveTrial: { jobId: 'job-1', status: 'queued' } }))))
  const queued = lastLiveRow(queuedTable, 'queued')
  assert.match(queued, /<th\b[^>]* scope="row"[^>]*><span[^>]*>排队中<\/span><\/th>/)
  assert.match(queued, /<td\b[^>]*><span(?=[^>]* translate="no")(?=[^>]* title="任务")[^>]*>job-1<\/span><\/td>/)
  for (const old of [payload(rows), payload(rows, { liveTrial: null })]) {
    assert.equal(trialRows(tableOf(tuning(old))).length, rows.length)
  }
  // A trial row whose Run evidence failed validation carries the badge in its parameters cell.
  const invalid = tableOf(tuning(payload([trialRow('run-0', 0), trialRow('run-1', 1, { points: undefined, curveKind: undefined, diagnostic: { code: 'studio.run-evidence-invalid', path: 'run-1', cause: 'factor.points' } })])))
  assert.match(invalid, /Evidence invalid · <code translate="no">factor\.points<\/code>/)
})

// ------------------------------------------------------------------- 4. withheld audit

const factorPage = (over: Partial<ProjectSnapshot>) => withWindow(() => html(
  <ActionsProvider workspace={null} routeKey="factor" go={noop} refresh={noop}><FactorPage project={{ id: 'p', name: 'Momentum', description: 'Question', studies: [], runs: [], factorExplorer: null, diagnostics: [], sessions: [], ...over } as unknown as ProjectSnapshot} /></ActionsProvider>,
))

test('4: a withheld audit names its Run instead of saying there is no verified Factor Run', () => {
  const page = factorPage({ factorExplorerWithheld: { code: 'studio.audit-withheld', runId: 'run-20261208-a' } })
  assert.match(page, /Audit withheld for Run run-20261208-a\./)
  assert.match(page, /<p class="mono small" translate="no">studio\.audit-withheld<\/p>/)
  assert.doesNotMatch(page, /no verified Factor Run/)
  assert.match(inChinese(() => factorPage({ factorExplorerWithheld: { code: 'studio.audit-withheld', runId: 'run-x' } })), /运行 run-x 的审计已隐去。/)
  // Absent: today's message.
  assert.match(factorPage({}), /This Project has no verified Factor Run\./)
})

// ------------------------------------------------------------------- 5. manifest only and Verify bytes

test('5: a recorded-manifest Project shows Manifest only and Verify bytes on library cards and the factor title; absent shows nothing', () => {
  const [plain, manifest] = syntheticFactors(2)
  manifest.marketData = { verification: 'recorded-manifest' }
  const cards = library(syntheticWorkspace([plain, manifest]), { catalog: ready([]) })
  const card = (name: string) => new RegExp(`<li class="factor-card">(?:(?!<li class="factor-card">)[\\s\\S])*?>${name}</a>[\\s\\S]*?</li>`).exec(cards)?.[0] ?? ''
  assert.match(card(manifest.name), /<div class="data-check"><span[^>]*>Manifest only<\/span><button[^>]*>Verify bytes<\/button><\/div>/)
  assert.doesNotMatch(card(plain.name), /data-check/)
  for (const render of [factorPage, (over: Partial<ProjectSnapshot>) => withWindow(() => html(
    <ActionsProvider workspace={null} routeKey="factor" go={noop} refresh={noop}><IdeaWorkbench project={{ id: 'p', name: 'Momentum', description: 'Question', runs: [], sessions: [], studies: [], ...over } as ProjectSnapshot} /></ActionsProvider>,
  ))]) {
    const run = { id: 'run-1', studyId: 'ohlcv-factor-quality', subject: { kind: 'factor', name: 'Candidate' }, status: 'succeeded', startedAt: '2026-12-01T12:00:00Z', primaryMetric: 'validation_mean_ic', primaryValue: null, summary: '' }
    const page = render({ runs: [run], factorExplorerWithheld: { code: 'studio.audit-withheld', runId: run.id }, marketData: manifest.marketData })
    assert.equal((page.match(/data-measure="title"/g) ?? []).length, 1)
    assert.equal((page.match(/<h1\b/g) ?? []).length, 1)
    const head = page.match(/<header\b[^>]*data-measure="title"[^>]*>[\s\S]*?<\/header>/)?.[0] ?? ''
    assert.match(head, /href="\/\?view=factors"[^>]*aria-label="Back to Factors"/)
    for (const text of ['Momentum', 'Question', 'Manifest only', 'Verify bytes', 'Run succeeded']) assert.ok(head.includes(text), text)
    assert.doesNotMatch(render({}), /Verify bytes/)
    assert.doesNotMatch(render({ marketData: { verification: 'bytes' } }), /Verify bytes/)
    assert.match(inChinese(() => render({ marketData: manifest.marketData })), />仅核对清单<\/span><button[^>]*>核对数据字节<\/button>/)
  }
})

test('5: Verify bytes calls the on-demand check only when asked and shows valid or invalid with each file path', async () => {
  const invalid = { projectId: 'timing', verification: 'bytes', valid: false, checkedAt: '2026-12-08T03:04:05Z', diagnostics: [{ code: 'dataset.sha256-mismatch', message: 'SHA-256 differs from the manifest', path: 'data/raw/BTC.csv' }] }
  await withFetch(() => json(invalid), async (calls) => {
    // Rendering never checks.
    html(<ManifestCheck projectId="timing" marketData={{ verification: 'recorded-manifest' }} />)
    assert.deepEqual(calls, [])
    const states: DataCheckState[] = []
    await runDataCheck('timing', s => states.push(s))
    assert.deepEqual(calls, ['/api/v1/project-data-check?project=timing'])
    assert.deepEqual(states, [{ state: 'busy' }, { state: 'done', check: invalid }])
    const shown = html(<DataCheckResult check={states[1]} />)
    assert.match(shown, /<div class="data-check-result" data-valid="false" role="status"><span class="data-check-word">Bytes invalid<\/span> <time class="mono" dateTime="2026-12-08T03:04:05Z">2026-12-08 03:04<\/time><ul class="data-check-issues"><li><code translate="no">data\/raw\/BTC\.csv<\/code> <span>SHA-256 differs from the manifest<\/span> <span class="mono">dataset\.sha256-mismatch<\/span><\/li><\/ul><\/div>/)
    // While busy the button waits.
    assert.match(html(<ManifestCheck projectId="timing" marketData={{ verification: 'recorded-manifest' }} initial={{ state: 'busy' }} />), /<button[^>]* disabled=""[^>]*>Verifying…<\/button>/)
  })
  const valid = { projectId: 'timing', verification: 'bytes', valid: true, checkedAt: '2026-12-08T03:04:05Z', diagnostics: [] }
  await withFetch(() => json(valid), async () => {
    const states: DataCheckState[] = []
    await runDataCheck('timing', s => states.push(s))
    assert.equal(html(<DataCheckResult check={states[1]} />), '<div class="data-check-result" data-valid="true" role="status"><span class="data-check-word">Bytes valid</span> <time class="mono" dateTime="2026-12-08T03:04:05Z">2026-12-08 03:04</time></div>')
    assert.match(inChinese(() => html(<DataCheckResult check={states[1]} />)), /数据字节一致/)
  })
  // The backend's reason when the check itself fails.
  await withFetch(() => json({ error: { code: 'studio.unknown-project', message: 'Unknown Project timing' } }, 404), async () => {
    const states: DataCheckState[] = []
    await runDataCheck('timing', s => states.push(s))
    assert.deepEqual(states, [{ state: 'busy' }, { state: 'error', message: 'Unknown Project timing' }])
    assert.equal(html(<DataCheckResult check={states[1]} />), '<p class="data-check-result" data-valid="false" role="alert">Could not verify bytes. <span class="mono">Unknown Project timing</span></p>')
  })
})
