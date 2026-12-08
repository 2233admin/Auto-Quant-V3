import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, FactorSummary, ProjectSnapshot, ProjectSummary, RunRow, SessionSnapshot, SessionTrialRow, SessionTrials, ValidationSpread, WorkspaceSummary } from '../src/api'
import type { Idea } from '../src/actions/ideaApi'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { MetricGrid } from '../src/components/workbench'
import { setLanguage } from '../src/i18n'
import { FactorLibrary } from '../src/library/FactorLibrary'
import { runColumns } from '../src/library/runColumns'
import type { HistoryRun } from '../src/library/runHistoryApi'
import { SessionView } from '../src/library/Tuning'
import { TrialCurvesCard } from '../src/library/TuningCurves'
import { routeHref } from '../src/route'
import { RunIdentities } from '../src/pages/compare/ComparePage'
import { FactorHero, spreadGroups } from '../src/pages/GroupReturn'
import { IdeaVerdict } from '../src/pages/IdeaVerdict'
import { runEvidence } from '../src/pages/IdeaWorkbench'
import { Projects } from '../src/pages/Projects'
import { syntheticFactors, syntheticWorkspace } from './libraryFixture'
import { metricValues } from './metricMarkup'
import { combobox } from './choiceMarkup'

const noop = () => {}
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)
function inChinese<T>(run: () => T): T { setLanguage('zh'); try { return run() } finally { setLanguage('en') } }
function withGlobal<T>(name: string, value: unknown, run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  try { return run() } finally { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name) }
}
const withWindow = <T,>(run: () => T) => withGlobal('window', { location: { hash: '', search: '', port: '' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout }, run)
const withLayout = <T,>(layout: 'cards' | 'list', run: () => T) => withGlobal('localStorage', { getItem: (key: string) => key === 'aq-studio-factor-layout' ? layout : null, setItem() {} }, run)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;')
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length

// ------------------------------------------------------------------- the factor library

const GROWTH = [
  { split: 'train', value: 1 }, { split: 'train', value: 1.02 }, { split: 'train', value: 1.05 },
  { split: 'validation', value: 1 }, { split: 'validation', value: 0.99 }, { split: 'validation', value: 1.03 },
]
/** One tested Factor Project whose card describes `extra`'s Run; every other field is the synthetic fixture's. */
function factorProject(name: string, extra: Partial<FactorSummary> = {}, project: Partial<ProjectSummary> = {}): ProjectSummary {
  const [base] = syntheticFactors(1)
  const factor: FactorSummary = { ...base.library!.factor!, verdict: 'Supported', validation: { meanRankIc: 0.04, hacTStatistic: 2.1 }, curveKind: 'long-short-growth', points: GROWTH, ...extra }
  return { ...base, id: name, name, ...project, library: { factor, strategy: null } }
}
const library = (layout: 'cards' | 'list', projects: ProjectSummary[]) => {
  const workspace = syntheticWorkspace(projects)
  return withLayout(layout, () => withWindow(() => html(
    <ActionsProvider workspace={workspace} routeKey="factors" go={noop} refresh={noop}><FactorLibrary workspace={workspace} go={noop} initial={{ catalog: { state: 'ready', archivable: new Map(), restorable: new Map() } }} /></ActionsProvider>,
  )))
}
const cardOf = (page: string, name: string) => new RegExp(`<li class="factor-card">(?:(?!<li class="factor-card">)[\\s\\S])*?>${name}</a>[\\s\\S]*?</li>`).exec(page)?.[0] ?? ''
const rowOf = (page: string, name: string) => new RegExp(`<tr(?:(?!<tr)[\\s\\S])*?title="${name}"[\\s\\S]*?</tr>`).exec(page)?.[0] ?? ''
const runLink = (project: string, run: string) => escape(routeHref({ view: 'run', id: project, run }))

test('A: a card names the role of the Run it describes and links to it; a different latest attempt is its own linked line', () => {
  const page = library('cards', [
    factorProject('led', { runId: 'run-lead', role: 'leader', latestRunId: 'run-new', latestVerdict: 'Inconclusive' }),
    factorProject('same', { runId: 'run-1', role: 'latest', latestRunId: 'run-1', latestVerdict: 'Supported' }),
    factorProject('older'),
  ])
  const led = cardOf(page, 'led')
  assert.match(led, new RegExp(`<a class="factor-card-role" data-role="leader" href="${runLink('led', 'run-lead')}" title="run-lead">leader</a>`))
  assert.match(led, new RegExp(`<p class="factor-card-latest" data-verdict="Inconclusive"><a href="${runLink('led', 'run-new')}" title="run-new">Latest attempt: Inconclusive</a></p>`))
  // The latest attempt is the described Run: the role only, no second line.
  const same = cardOf(page, 'same')
  assert.match(same, /data-role="latest"[^>]*>latest<\/a>/)
  assert.doesNotMatch(same, /factor-card-latest/)
  // Older Core: neither.
  const older = cardOf(page, 'older')
  assert.ok(older)
  assert.doesNotMatch(older, /factor-card-role|factor-card-latest/)
  const zh = inChinese(() => cardOf(library('cards', [factorProject('led', { runId: 'run-lead', role: 'leader', latestRunId: 'run-new', latestVerdict: 'Inconclusive' })]), 'led'))
  assert.match(zh, /title="run-lead">领先者<\/a>/)
  assert.match(zh, />最新尝试：结论不明确<\/a>/)
  assert.match(inChinese(() => cardOf(library('cards', [factorProject('base', { runId: 'run-0', role: 'baseline' })]), 'base')), /data-role="baseline"[^>]*>基线<\/a>/)
})

test('A: a list row carries the same role and latest-attempt tags; older rows none', () => {
  const page = library('list', [factorProject('led', { runId: 'run-lead', role: 'leader', latestRunId: 'run-new', latestVerdict: 'Inconclusive' }), factorProject('older')])
  const led = rowOf(page, 'led')
  assert.match(led, /<span class="library-sub">[\s\S]*<a class="factor-card-role" data-role="leader"[^>]*>leader<\/a><span class="factor-card-latest" data-verdict="Inconclusive"><a [^>]*title="run-new">Latest attempt: Inconclusive<\/a><\/span><\/span>/)
  const older = rowOf(page, 'older')
  assert.ok(older)
  assert.doesNotMatch(older, /factor-card-role|factor-card-latest/)
})

const Q5: Pick<FactorSummary, 'groups' | 'long' | 'short'> = { groups: 5, long: 'Q5', short: 'Q1' }
const spread = (extra: Partial<ValidationSpread> = {}): ValidationSpread => ({ totalReturn: 0.12, annualizedSharpe: 1.4, annualizedReturn: 0.3, maximumDrawdown: -0.05, ...extra } as ValidationSpread)

test('B: a card names the published groups on its spread line and sparkline, drawing each split on its own; older cards keep today\'s', () => {
  const page = library('cards', [
    factorProject('named', { ...Q5, validationSpread: spread(Q5) }),
    factorProject('older', { validationSpread: spread() }),
  ])
  const named = cardOf(page, 'named')
  assert.match(named, /<p class="factor-card-line" data-line="spread" title="Validation Q5−Q1 spread">/)
  const spark = /<svg class="library-spark"[\s\S]*?<\/svg>/.exec(named)?.[0] ?? ''
  assert.match(spark, /data-split-local="true"[^>]*aria-label="Q5−Q1 gross growth by split, permitted splits only"/)
  // Train and validation each restart at 1: two lines, never one joining them.
  assert.equal(count(spark, /<polyline /g), 2)
  assert.equal(count(spark, /<g>/g), 2)
  assert.deepEqual(/<polyline[^>]*points="([^"]+)"/.exec(spark)?.[1].split(' ').length, 3)
  const older = cardOf(page, 'older')
  assert.match(older, /data-line="spread" title="Validation long-short spread"/)
  const plain = /<svg class="library-spark"[\s\S]*?<\/svg>/.exec(older)?.[0] ?? ''
  assert.doesNotMatch(plain, /data-split-local/)
  assert.match(plain, /aria-label="Latest Run long-short cumulative curve, permitted splits only"/)
  assert.equal(count(plain, /<polyline /g), 1)
  assert.match(inChinese(() => cardOf(library('cards', [factorProject('named', { ...Q5, validationSpread: spread(Q5) })]), 'named')), /title="验证集 Q5−Q1 价差"[\s\S]*aria-label="Q5−Q1 毛增长，按数据划分分段/)
})

test('C: a null annualized figure is a dash titled with Core\'s reason; a declared clock titles the figures with it; absent adds no title', () => {
  const page = library('cards', [
    factorProject('undeclared', { validationSpread: spread({ ...Q5, annualizedSharpe: null, annualizedReturn: null, annualization: { status: 'not-declared' } }) }),
    factorProject('declared', { validationSpread: spread({ annualization: { status: 'declared', periodsPerYear: 252 } }) }),
    factorProject('risk', { validationSpread: spread({ annualizedSharpe: null, annualizedReturn: null, annualization: { status: 'not-return-outcome' } }) }),
    factorProject('older', { validationSpread: spread() }),
  ])
  const line = (name: string) => /<p class="factor-card-line"[\s\S]*?<\/p>/.exec(cardOf(page, name))?.[0] ?? ''
  const dash = (reason: string) => new RegExp(`<span title="${reason}"><span class="signed-value type-value-focal"[^>]*><span class="countup"><span class="countup-final">—</span>`, 'g')
  assert.equal(count(line('undeclared'), dash('Bars per year not declared')), 2)
  assert.equal(count(line('declared'), /<span title="252 bars per year"><span class="signed-value[^>]*><span class="countup"><span class="countup-final">\+/g), 2)
  assert.equal(count(line('risk'), dash('Outcome is not a return')), 2)
  assert.doesNotMatch(line('older'), /<span title=/)
  assert.equal(count(inChinese(() => /<p class="factor-card-line"[\s\S]*?<\/p>/.exec(cardOf(library('cards', [factorProject('undeclared', { validationSpread: spread({ annualizedSharpe: null, annualizedReturn: null, annualization: { status: 'not-declared' } }) })]), 'undeclared'))?.[0] ?? ''), /title="未声明每年 K 线数"/g), 2)
})

// ------------------------------------------------------------------- Run history rows

const protocol = { splitWindows: { validation: { start: '2025-03-01', end: '2025-05-31' } } }
const run = (id: string, extra: Partial<HistoryRun> = {}): HistoryRun => ({
  id, project: { id: 'desk', name: 'Desk' }, studyId: 'study', subject: 'factor', objectKind: 'factor', lane: 'Factor', verdict: 'KEEP', status: 'succeeded',
  primaryMetric: 'validation_mean_ic', primaryValue: 0.02, startedAt: '2026-11-01T12:00:00Z', durationMs: 1200, sourceHash: `src-${id}`, datasetId: 'data', costModelId: null,
  assetClass: null, baseInterval: null, testAuditVisible: false, protocol, ...extra,
} as HistoryRun)
const cols = runColumns([], noop)
const cell = (id: string, r: HistoryRun) => html(<>{cols.find(c => c.id === id)!.render(r)}</>)
const points = [{ timestamp: '2025-01-02', split: 'train', value: 1 }, { timestamp: '2025-02-02', split: 'train', value: 1.03 }, { timestamp: '2025-03-02', split: 'validation', value: 1 }, { timestamp: '2025-05-02', split: 'validation', value: 1.04 }]

test('B and C: a Factor history row names its spread and draws its curve split by split; a null Sharpe carries Core\'s reason; older rows keep today\'s cells', () => {
  const named = run('named', { ...Q5, curveKind: 'long-short-growth', points, validationSpread: spread({ ...Q5, annualizedSharpe: null, annualization: { status: 'not-declared' } }) })
  assert.equal(cell('return', named), '<span class="run-figure" data-sign="positive" title="Validation Q5−Q1 spread">+12.00%</span>')
  assert.equal(cell('sharpe', named), '<span class="run-none" title="Validation Q5−Q1 spread · Bars per year not declared">—</span>')
  assert.equal(cell('drawdown', named), '<span class="run-figure" title="Validation Q5−Q1 spread">−5.00%</span>')
  const curve = cell('curve', named)
  assert.match(curve, /data-split-local="true"[^>]*aria-label="Q5−Q1 gross growth by split, permitted splits only"/)
  assert.equal(count(curve, /<polyline /g), 2)
  // A declared clock titles a published Sharpe with its basis.
  assert.match(cell('sharpe', run('declared', { validationSpread: spread({ annualization: { status: 'declared', periodsPerYear: 365 } }) })), /title="365 bars per year">\+1\.40<\/span>/)
  // Older Core: no partition, no annualization, no titles; the curve is today's one line.
  const older = run('older', { curveKind: 'long-short-growth', points, validationSpread: spread({ annualizedSharpe: null }) })
  assert.equal(cell('sharpe', older), '<span class="run-none">—</span>')
  assert.doesNotMatch(cell('return', older), /title=/)
  assert.doesNotMatch(cell('curve', older), /data-split-local/)
  assert.match(cell('curve', older), /aria-label="Latest Run long-short cumulative curve, permitted splits only"/)
  assert.match(inChinese(() => cell('sharpe', named)), /title="验证集 Q5−Q1 价差 · 未声明每年 K 线数"/)
})

test('D: a history row badges the Run\'s current role only; an attempt\'s own role at the time is never shown as today\'s', () => {
  const lead = run('lead', { role: 'latest', roleScope: 'attempt', currentRole: 'leader' })
  assert.match(cell('status', lead), /<span[^>]*data-state="ok"[^>]*title="succeeded"[^>]*>KEEP<\/span> <span[^>]*data-role="leader"[^>]*>leader<\/span>/)
  // Superseded: it was the latest attempt when it ran, and is nothing today.
  const superseded = run('old', { role: 'latest', roleScope: 'attempt', currentRole: null })
  assert.doesNotMatch(cell('status', superseded), /run-role|latest/)
  // Without the attempt scope the role is not today's; older Cores publish neither.
  assert.doesNotMatch(cell('status', run('unscoped', { role: 'latest', currentRole: 'latest' })), /run-role/)
  assert.doesNotMatch(cell('status', run('plain')), /run-role/)
  assert.match(inChinese(() => cell('status', run('base', { roleScope: 'attempt', currentRole: 'baseline' }))), /<span[^>]*data-role="baseline"[^>]*>基线<\/span>/)
})

// ------------------------------------------------------------------- the Factor page header and long-short tiles

function study(sum: Partial<NonNullable<FactorDiagnostics['spreadSummary']>> = {}, validation: Record<string, unknown> = {}): FactorDiagnostics {
  return {
    run: { id: 'run-one' },
    protocol: { primaryHorizon: 1, testRole: 'sealed', semantics: {}, splits: { splits: { validation: { start: '2024-02-01', end: '2024-02-28' } } } },
    summary: { validation: { meanRankIc: 0.12 }, testAudit: null },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C'] },
    quantileEvidence: { status: 'available' },
    quantilePath: { cumulative: { horizon: 1, totalRows: 2, points: [
      { timestamp: '2024-01-01', split: 'train', high: 1.05, middle: 1, low: 0.95, spread: 1.1 },
      { timestamp: '2024-02-01', split: 'validation', high: 1.2, middle: 1.1, low: 0.9, spread: 1.3 },
    ] } },
    spreadSummary: { status: 'available', basis: 'Gross per-bar spread.', splits: [{ split: 'validation', totalReturn: 0.2, maximumDrawdown: -0.1, sharpePerBar: 0.05, hitRate: 0.55, meanPerBar: 0.001, observations: 20, annualizedReturn: null, annualizedSharpe: null, ...validation }], ...sum },
    horizonProfile: [],
  } as unknown as FactorDiagnostics
}

test('B and C: the Factor header and tiles name the groups Core publishes and title a null annualized figure with Core\'s reason; older Cores keep today\'s', () => {
  const named = study({ groups: 3, long: 'Q3', short: 'Q1', annualization: { status: 'not-declared' } })
  const hero = html(<FactorHero study={named} />)
  assert.match(hero, /Long-short Q3−Q1 · validation · development/)
  assert.doesNotMatch(hero, /Long-short · validation · development/)
  // A missing annualized figure carries Core's reason; it never borrows the per-bar figure.
  const missing = [['Annualized return', '—'], ['Annualized Sharpe', '—']]
  assert.deepEqual(metricValues(hero).filter(([label]) => label.startsWith('Annualized')), missing)
  assert.match(hero, /Bars per year not declared/)
  const groups = spreadGroups(named, false)
  assert.equal(groups[0].heading, 'Long-short Q3−Q1 · validation')
  const grid = html(<MetricGrid groups={groups} />)
  assert.deepEqual(metricValues(grid).filter(([label]) => label.startsWith('Annualized')), missing)
  assert.match(grid, /Bars per year not declared/)
  // A declared clock titles published annualized figures with it.
  const declared = spreadGroups(study({ annualization: { status: 'declared', periodsPerYear: 252 } }, { annualizedReturn: 0.3, annualizedSharpe: 1.1 }), false)
  assert.deepEqual(declared[0].tiles.filter(t => t.title).map(t => [t.label, t.title]), [['Annualized return', '252 bars per year'], ['Annualized Sharpe', '252 bars per year']])
  // Older Core: today's headings, and null annualized figures not listed at all.
  const older = study()
  const oldHero = html(<FactorHero study={older} />)
  assert.match(oldHero, /Long-short · validation · development/)
  assert.doesNotMatch(oldHero, /Annualized/)
  assert.equal(spreadGroups(older, false)[0].heading, 'Long-short · validation')
  assert.ok(spreadGroups(older, false)[0].tiles.every(t => !t.title && !/Annualized/.test(t.label)))
  const zh = inChinese(() => html(<FactorHero study={named} />))
  assert.match(zh, /多空 Q3−Q1 · 验证集 · 开发/)
  assert.match(zh, /未声明每年 K 线数/)
  assert.equal(inChinese(() => spreadGroups(named, false)[0].heading), '多空 Q3−Q1 · 验证集')
})

// ------------------------------------------------------------------- Session trials

const trialRow = (runId: string, sequence: number, extra: Partial<SessionTrialRow> = {}): SessionTrialRow => ({
  trial: { session: 'session-a', run: runId }, sequence, role: sequence ? 'candidate' : 'baseline', verdict: sequence ? 'KEEP' : null, status: 'succeeded',
  objective: { metric: 'validation_mean_ic', direction: 'maximize' }, objectiveValue: 0.01 * (sequence + 1), parameters: { quantiles: 5 },
  curveKind: 'long-short-growth', points, ...extra,
})
const sessionSnap = { session: { id: 'session-a', status: 'active', studyId: 'study', updatedAt: '2026-11-05T00:00:00Z' }, experiments: [], decisionMatrix: { metricFamily: 'factor', objective: { direction: 'maximize', metric: 'validation_mean_ic' }, trials: [] } } as unknown as SessionSnapshot
const tuningProject = { id: 'proj', name: 'Proj', sessions: [sessionSnap], runs: [], portfolioExplorer: null } as unknown as ProjectSnapshot
const payload = (trials: SessionTrialRow[]): SessionTrials => ({ projectId: 'proj', studyId: 'study', sessionId: 'session-a', trials })
const table = (rows: SessionTrialRow[]) => /<table class="tbl lib-tbl tn-table">([\s\S]*?)<\/table>/.exec(html(<SessionView project={tuningProject} session={sessionSnap} go={noop} trials={{ data: payload(rows) }} />))?.[1] ?? ''
const linePaths = (card: string) => [...card.matchAll(/<path class="tn-line[^"]*" d="([^"]+)"/g)].map(m => m[1])

test('B: trial curves whose groups Core names break at each split; older trials keep one path; no help sentence either way', () => {
  const named = [trialRow('run-0', 0, Q5), trialRow('run-1', 1, Q5)]
  const card = html(<TrialCurvesCard rows={named} labelOf={r => `#${r.sequence}`} marked={[]} />)
  for (const d of linePaths(card)) assert.equal(count(d, /M/g), 2, d)
  const older = html(<TrialCurvesCard rows={[trialRow('run-0', 0), trialRow('run-1', 1)]} labelOf={r => `#${r.sequence}`} marked={[]} />)
  for (const d of linePaths(older)) assert.equal(count(d, /M/g), 1, d)
  for (const page of [card, older, inChinese(() => html(<TrialCurvesCard rows={named} labelOf={r => `#${r.sequence}`} marked={[]} />))]) {
    assert.doesNotMatch(page, /Each line is one trial|每条线是一次试验|Test points appear/)
    // The reading key stays: hover and the accent colour of the picks.
    assert.match(page, /Hover a line to highlight it|悬停可突出显示一条线/)
  }
})

test('C: a trial\'s null annualized Sharpe is a dash with Core\'s reason beside its spread name; older trials keep a bare dash', () => {
  const named = table([trialRow('run-0', 0, { validationSpread: spread({ ...Q5, annualizedSharpe: null, annualization: { status: 'not-declared' } }) })])
  assert.match(named, /<span class="run-none" title="Validation Q5−Q1 spread · Bars per year not declared">—<\/span>/)
  assert.match(named, /<span class="run-figure" data-sign="positive" title="Validation Q5−Q1 spread">\+12\.00%<\/span>/)
  const older = table([trialRow('run-0', 0, { validationSpread: spread({ annualizedSharpe: null }) })])
  assert.doesNotMatch(older, /run-none" title=|run-figure"[^>]*title=/)
})

// ------------------------------------------------------------------- Compare page

test('E: a compared Run whose evidence is invalid carries the badge with its cause code; other Runs do not', () => {
  const invalid = run('bad', { diagnostic: { code: 'studio.run-evidence-invalid', path: 'runs/bad/explorer.json', cause: 'factor.points' } })
  const page = html(<RunIdentities runs={[invalid, run('good'), run('gone', { diagnostic: { code: 'studio.run-evidence-unavailable', path: 'run-y' } })]} />)
  const blocks = [...page.matchAll(/<div><strong>[\s\S]*?<\/div>/g)].map(m => m[0])
  assert.equal(blocks.length, 3)
  assert.match(blocks[0], /<p><span[^>]*data-code="studio.run-evidence-invalid"[^>]*title="runs\/bad\/explorer.json"[^>]*>Evidence invalid · <code translate="no">factor\.points<\/code><\/span><\/p>/)
  assert.doesNotMatch(blocks[1], /run-evidence-invalid/)
  assert.doesNotMatch(blocks[2], /run-evidence-invalid/)
  assert.match(inChinese(() => html(<RunIdentities runs={[invalid]} />)), /证据无效 · <code translate="no">factor\.points<\/code>/)
})

// ------------------------------------------------------------------- manifest only on list rows and Projects

const MANIFEST = /<div class="data-check"><span[^>]*>Manifest only<\/span><button[^>]*>Verify bytes<\/button><\/div>/

test('F: a recorded-manifest Project shows Manifest only and Verify bytes on its library list row and on the Projects page; absent shows nothing', () => {
  const page = library('list', [factorProject('manifest', {}, { marketData: { verification: 'recorded-manifest' } }), factorProject('plain')])
  assert.match(rowOf(page, 'manifest'), MANIFEST)
  assert.ok(rowOf(page, 'plain'))
  assert.doesNotMatch(rowOf(page, 'plain'), /data-check/)
  const workspace = { ...syntheticWorkspace([factorProject('manifest', {}, { marketData: { verification: 'recorded-manifest' } }), factorProject('plain', {}, { marketData: { verification: 'bytes' } }), factorProject('older')]) } as WorkspaceSummary
  const projects = withWindow(() => html(<ActionsProvider workspace={workspace} routeKey="projects" go={noop} refresh={noop}><Projects workspace={workspace} freshness={<span>fresh</span>} error={null} go={noop} /></ActionsProvider>))
  const projectRow = (id: string) => new RegExp(`<tr(?:(?!<tr)[\\s\\S])*?id=${id}[\\s\\S]*?</tr>`).exec(projects)?.[0] ?? ''
  assert.match(projectRow('manifest'), MANIFEST)
  for (const id of ['plain', 'older']) {
    assert.ok(projectRow(id), id)
    assert.doesNotMatch(projectRow(id), /data-check/, id)
  }
  assert.match(inChinese(() => withWindow(() => html(<ActionsProvider workspace={workspace} routeKey="projects" go={noop} refresh={noop}><Projects workspace={workspace} freshness={<span>fresh</span>} error={null} go={noop} /></ActionsProvider>))), />仅核对清单<\/span><button[^>]*>核对数据字节<\/button>/)
})

// ------------------------------------------------------------------- withheld audit in the idea workbench

const WITHHELD = { code: 'studio.audit-withheld', runId: 'run-a' }

test('G: the idea workbench never reads a withheld Run\'s evidence; another Run, or an older snapshot, is read as before', async () => {
  const calls: string[] = []
  const previous = globalThis.fetch
  globalThis.fetch = (async (url: string) => { calls.push(url); return new Response(JSON.stringify({ factorExplorer: { run: { id: 'run-b' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } }) }) as typeof fetch
  try {
    assert.equal(await runEvidence({ id: 'p', factorExplorerWithheld: WITHHELD }, 'run-a'), null)
    assert.deepEqual(calls, [])
    assert.deepEqual(await runEvidence({ id: 'p', factorExplorerWithheld: WITHHELD }, 'run-b'), { run: { id: 'run-b' } })
    assert.deepEqual(await runEvidence({ id: 'p' }, 'run-a'), { run: { id: 'run-b' } })
    assert.deepEqual(calls, ['/api/v1/run?project=p&id=run-b', '/api/v1/run?project=p&id=run-a'])
  } finally { globalThis.fetch = previous }
})

const ideaProject = { id: 'idea', sessions: [], runs: [] } as unknown as ProjectSnapshot
const ideaRun = { id: 'run-a', studyId: 'ohlcv-factor-quality', status: 'succeeded' } as RunRow
const idea = { hypothesis: 'Does this ranking help?', hypothesisSha256: 'question-digest', verdictPolicy: 'factor-idea-development-v1', bindings: [], evidence: { runId: 'run-a' } } as unknown as Idea
const verdict = (extra: Record<string, unknown> = {}) => html(<IdeaVerdict project={ideaProject} idea={idea} study={null} run={ideaRun} job={null} busy="" {...extra} />)

test('G: a withheld Run\'s answer is the audit-withheld line, as on the Factor page; without it the answer is today\'s', () => {
  const page = verdict({ withheld: WITHHELD })
  assert.match(page, /Audit withheld for Run run-a\./)
  assert.match(page, /studio\.audit-withheld/)
  assert.equal(combobox(page, 'Analysis Run').text, 'run-a · Completed · Trial 1')
  const missing = verdict()
  assert.equal(combobox(missing, 'Analysis Run').text, 'run-a · Could not be tested · Trial 1')
  assert.doesNotMatch(missing, /Audit withheld/)
  assert.match(inChinese(() => verdict({ withheld: WITHHELD })), /运行 run-a 的审计已隐去。/)
})
