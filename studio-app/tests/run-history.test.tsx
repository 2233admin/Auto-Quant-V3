import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompareSelection, emptyRunMessage, focusAfterRemove, RunHistoryView, runObjects, searchObjects, SelectedRuns } from '../src/library/RunHistory'
import { activeFilterCount, clearedFilters, emptyFilters, LANE_ORDER, matchesRun, orderedLanes, RunFilters, RunKindSegment } from '../src/library/RunFilters'
import { BASIS_FIELDS, basisGaps, basisHint, keepOnBasis, rowBasisNote } from '../src/library/runBasis'
import { runColumns, runFigures, validationWindow } from '../src/library/runColumns'
import { runKey, type Comparison, type HistoryRun } from '../src/library/runHistoryApi'
import { compareReason, fieldLabel, reasonLabel, runLabel } from '../src/pages/compare/comparisonCopy'
import { setLanguage } from '../src/i18n'

const windows = { train: { start: '2024-01-02', end: '2024-06-28' }, validation: { start: '2024-07-01', end: '2024-12-31' }, test: { start: '2025-01-02', end: '2025-06-30' } }
const protocol = {
  objectKind: 'factor', lane: 'Factor', study: { id: 'study', hash: 'sha256:s', judgeHash: 'sha256:j', programHash: 'sha256:p', dependenciesHash: null },
  datasetId: 'data', datasetHash: 'sha256:d', splitWindows: windows, horizon: { primaryForwardBars: 5, diagnosticForwardBars: [1, 5] },
  costModel: null, objective: { metric: 'validation_mean_ic', direction: 'maximize' },
}
const run = (id: string, extra: Partial<HistoryRun> = {}, change: Record<string, unknown> = {}): HistoryRun => ({
  id, project: { id: 'desk', name: 'Momentum desk' }, studyId: 'study', subject: 'signal', objectKind: 'factor', lane: 'Factor', verdict: 'KEEP', status: 'succeeded',
  primaryMetric: 'validation_mean_ic', primaryValue: 0.1, startedAt: '2026-11-01T12:00:00Z', durationMs: 1200, sourceHash: `src-${id}`, datasetId: 'data', costModelId: null,
  assetClass: 'equity', baseInterval: null, testAuditVisible: false, ...extra, protocol: { ...protocol, ...change },
})
const strategy = (id: string, lane = 'Portfolio') => run(id, { objectKind: 'strategy', lane, primaryMetric: 'validation_net_sharpe' }, { objectKind: 'strategy', lane })
const rows = [run('f-1'), run('f-2', { verdict: 'REVERT' }), strategy('p-1'), strategy('b-1', 'Book Risk'), strategy('c-1', 'validation_custom')]
const noop = () => {}
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

test('the basis preview carries exactly Core\'s comparability fields and required set', () => {
  const source = readFileSync(resolve(process.cwd(), 'autoquant/run_compare.py'), 'utf8')
  const fields = [...(/^FIELDS = \(([\s\S]*?)\)/m.exec(source)?.[1] ?? '').matchAll(/"([A-Za-z]+)"/g)].map(m => m[1])
  assert.deepEqual([...BASIS_FIELDS], fields)
  assert.match(source, /^REQUIRED = set\(FIELDS\) - \{"costModel"\}$/m)
})

test('the lane tab order is Core\'s LANES order, each lane once', () => {
  const source = readFileSync(resolve(process.cwd(), 'autoquant/run_compare.py'), 'utf8')
  const block = /^LANES = \{([\s\S]*?)^\}/m.exec(source)?.[1] ?? ''
  const lanes = [...new Set([...block.matchAll(/\(\s*"[^"]+",\s*"([^"]+)"\s*\)/g)].map(m => m[1]))]
  assert.deepEqual(LANE_ORDER, lanes)
})

test('basis gaps mirror Core: exact field reasons, key order ignored, candidate source is the intervention', () => {
  const a = run('a')
  assert.deepEqual(basisGaps(a, run('b')), [])
  assert.deepEqual(basisGaps(a, run('b', {}, { study: { programHash: 'sha256:p', dependenciesHash: null, judgeHash: 'sha256:j', hash: 'sha256:s', id: 'study' } })), [])
  const changed: Record<string, unknown> = { objectKind: 'strategy', lane: 'Portfolio', study: { ...protocol.study, judgeHash: 'sha256:other' }, datasetId: 'other', datasetHash: 'sha256:e',
    splitWindows: { ...windows, validation: { start: '2024-07-02', end: '2024-12-31' } }, horizon: { primaryForwardBars: 10 }, costModel: { baseCostBps: 5 }, objective: { metric: 'validation_mean_ic', direction: 'minimize' } }
  for (const field of BASIS_FIELDS) assert.deepEqual(basisGaps(a, run('b', {}, { [field]: changed[field] })), [{ field, reason: 'different' }], field)
  for (const [field, value] of [['datasetHash', null], ['study', {}], ['horizon', { diagnosticForwardBars: [1] }], ['splitWindows', { ...windows, test: { start: '2025-01-02' } }]] as const) {
    assert.deepEqual(basisGaps(a, run('b', {}, { [field]: value })), [{ field, reason: 'missing' }], field)
    assert.deepEqual(basisGaps(run('b', {}, { [field]: value }), a), [{ field, reason: 'missing' }], `${field} on the reference`)
  }
  assert.deepEqual(basisGaps(a, run('b', {}, { costModel: { unknown: true } })), [{ field: 'costModel', reason: 'missing' }])
  assert.deepEqual(basisGaps(run('x', {}, { costModel: { unknown: true } }), run('y', {}, { costModel: { unknown: true } })), [{ field: 'costModel', reason: 'missing' }])
  const b = run('b', { sourceHash: 'another candidate' })
  assert.deepEqual(basisGaps(a, b), [])
})

test('the Lane select lists Core lane order then custom lanes; the kind filter intersects with every other filter', () => {
  assert.deepEqual(orderedLanes(['validation_custom', 'Book Risk', 'Portfolio', 'Factor', 'Factor']), ['Factor', 'Portfolio', 'Book Risk', 'validation_custom'])
  const lanes = /aria-label="Lane">([\s\S]*?)<\/select>/.exec(html(<RunFilters rows={rows} value={emptyFilters} onChange={noop} objectList />))?.[1] ?? ''
  assert.deepEqual([...lanes.matchAll(/<option value="([^"]*)"/g)].map(m => m[1]), ['', 'Factor', 'Portfolio', 'Book Risk', 'validation_custom'])
  assert.deepEqual(rows.filter(r => matchesRun(r, { ...emptyFilters, object: 'strategy' })).map(r => r.id), ['p-1', 'b-1', 'c-1'])
  assert.deepEqual(rows.filter(r => matchesRun(r, { ...emptyFilters, object: 'factor', verdict: 'REVERT' })).map(r => r.id), ['f-2'])
  // The panel's count leaves out what the object list owns (the object and its kind).
  assert.equal(activeFilterCount({ ...emptyFilters, object: 'factor', project: 'desk' }, false, true), 0)
  assert.equal(activeFilterCount({ ...emptyFilters, object: 'factor', verdict: 'KEEP', from: '2026-01-01' }, false, true), 2)
})

test('the kind segment is a keyboard radio group of All, Strategy and Factor in both languages', () => {
  for (const [language, label, words] of [['en', 'Object kind', ['All', 'Strategy', 'Factor']], ['zh', '对象类型', ['全部', '策略', '因子']]] as const) {
    setLanguage(language)
    const out = html(<RunKindSegment kind="factor" onSelect={noop} />)
    assert.match(out, new RegExp(`role="radiogroup" aria-label="${label}"`))
    assert.deepEqual([...out.matchAll(/role="radio"[^>]*aria-checked="(true|false)" tabindex="(-?\d)"[^>]*>([^<]+)</g)].map(m => [m[3], m[1], m[2]]), [[words[0], 'false', '-1'], [words[1], 'false', '-1'], [words[2], 'true', '0']])
  }
  setLanguage('en')
})

test('with lane tabs the Lane select is not repeated and Clear filters keeps the selected tab', () => {
  assert.match(html(<RunFilters rows={rows} value={emptyFilters} onChange={noop} />), /aria-label="Lane"/)
  assert.doesNotMatch(html(<RunFilters rows={rows} value={emptyFilters} onChange={noop} laneTabs />), /aria-label="Lane"/)
  assert.doesNotMatch(html(<RunFilters rows={rows} value={{ ...emptyFilters, lane: 'Factor' }} onChange={noop} laneTabs />), /Clear filters/)
  assert.match(html(<RunFilters rows={rows} value={{ ...emptyFilters, lane: 'Factor' }} onChange={noop} />), /Clear filters/)
  assert.match(html(<RunFilters rows={rows} value={{ ...emptyFilters, lane: 'Factor', q: 'x' }} onChange={noop} laneTabs />), /Clear filters/)
  const set = { ...emptyFilters, lane: 'Factor', q: 'x', verdict: 'KEEP' }
  assert.deepEqual(clearedFilters(set, true), { ...emptyFilters, lane: 'Factor' })
  assert.deepEqual(clearedFilters(set, false), emptyFilters)
  // The object list owns the Project the way the tabs own the lane: Clear filters keeps both.
  assert.deepEqual(clearedFilters({ ...set, project: 'desk' }, true, true), { ...emptyFilters, lane: 'Factor', project: 'desk' })
  assert.deepEqual(clearedFilters({ ...set, project: 'desk' }, false, true), { ...emptyFilters, project: 'desk' })
  // The kind segment owns the object kind the same way.
  assert.deepEqual(clearedFilters({ ...set, object: 'factor', project: 'desk' }, false, true), { ...emptyFilters, object: 'factor', project: 'desk' })
})

test('the workspace page: the kind segment heads the object list, the filters fold behind Filter, Compare stays and every row links its Run', () => {
  const out = html(<RunHistoryView history={{ rows, loading: false }} go={noop} />)
  assert.doesNotMatch(out, /role="tablist"|role="tabpanel"/)
  // The segment sits at the top of the list pane, above the object search and the object cards.
  const pane = /<nav class="run-objects" aria-label="Objects">([\s\S]*?)<\/nav>/.exec(out)?.[1] ?? ''
  assert.ok(pane.indexOf('role="radiogroup" aria-label="Object kind"') >= 0 && pane.indexOf('role="radiogroup"') < pane.indexOf('aria-label="Search objects"') && pane.indexOf('aria-label="Search objects"') < pane.indexOf('<ul>'), pane)
  // One Filter button with the folded filters (asset class, outcome, dates) beside the always visible Compare.
  assert.match(out, /<button type="button" class="abtn abtn--quiet run-filter-toggle" aria-expanded="false" aria-controls="run-filters">Filter<\/button>/)
  assert.match(out, /<div id="run-filters" class="run-filters" hidden=""><div class="lib-filters">/)
  assert.ok(out.indexOf('run-filter-toggle') < out.indexOf('Select two to four Runs to compare.'))
  assert.match(out, /aria-label="Lane"/)
  assert.doesNotMatch(out, /aria-label="Object kind"><option|aria-label="Project"/)
  assert.match(out, /5 of 5 Runs/)
  assert.equal(out.match(/aria-label="Select [^"]+ for comparison"/g)?.length, rows.length)
  for (const r of rows) assert.ok(out.includes(`href="/?view=run&amp;project=desk&amp;id=${r.id}"`), r.id)
  const versions = html(<RunHistoryView history={{ rows, loading: false }} go={noop} projectId="desk" lane="Portfolio" />)
  assert.doesNotMatch(versions, /run-objects|role="radiogroup"/)
  assert.match(versions, /aria-label="Lane"/)
  assert.match(versions, /1 of 1 Runs/)
  // A set filter opens the panel and counts on the button.
  assert.match(html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ filters: { ...emptyFilters, verdict: 'KEEP' } }} />), /aria-expanded="true" aria-controls="run-filters">Filter<span class="mono run-filter-count">1<\/span><\/button>/)
})

test('history columns follow the reference order with published figures, a dash where none is published, and optional columns in the chooser', () => {
  const spread = run('s-1', { validationSpread: { totalReturn: 0.0523, annualizedSharpe: 1.234, maximumDrawdown: -0.081, annualizedReturn: 0.2 }, splitWindows: { validation: { start: '2026-03-24', end: '2026-09-23T00:00:00' } }, curveKind: 'long-short-growth', points: [{ split: 'train', value: 1 }, { split: 'validation', value: 1.05 }, { split: 'test', value: 2 }] })
  const temporal = run('t-1', { curveKind: 'rank-ic-by-horizon', points: [{ horizon: 1, split: 'validation', meanRankIc: 0.04 }, { horizon: 5, split: 'validation', meanRankIc: -0.01 }] })
  const net = strategy('n-1')
  net.validationHeadlines = { netTotalReturn: -0.12, maxDrawdown: -0.2 }
  net.primaryValue = 0.8
  const cols = runColumns([], noop)
  assert.deepEqual(cols.map(c => c.id), ['pick', 'project', 'window', 'return', 'sharpe', 'drawdown', 'turnover', 'status', 'metric', 'curve', 'started', 'ended', 'object', 'dataset', 'duration', 'run'])
  assert.deepEqual(cols.filter(c => c.sort && ['return', 'sharpe', 'drawdown', 'metric'].includes(c.id)).map(c => c.align), ['r', 'r', 'r', 'r'])
  const cell = (id: string, r: HistoryRun) => html(<>{cols.find(c => c.id === id)!.render(r)}</>)
  assert.equal(cell('return', spread), '<span class="run-figure" data-sign="positive">+5.23%</span>')
  assert.equal(cell('sharpe', spread), '<span class="run-figure" data-sign="positive">+1.23</span>')
  assert.equal(cell('drawdown', spread), '<span class="run-figure">−8.10%</span>')
  assert.match(cell('window', spread), /^<a class="run-window" href="\/\?view=run&amp;project=desk&amp;id=s-1" title="Validation window · s-1"><span class="mono">2026-03-24 – 2026-09-23<\/span><\/a>$/)
  // The test split stays hidden without a visible audit.
  assert.match(cell('curve', spread), /data-curve="long-short-growth"/)
  assert.equal(/points="([^"]+)"/.exec(cell('curve', spread).replace(/<polygon[^>]*>/, ''))?.[1].split(' ').length, 2)
  assert.match(cell('curve', temporal), /data-curve="rank-ic-by-horizon"/)
  // A single-asset Factor publishes no return: dashes, and its rank IC stays in the validation metric column.
  for (const id of ['return', 'sharpe', 'drawdown']) assert.equal(cell(id, temporal), '<span class="run-none">—</span>', id)
  assert.match(cell('metric', temporal), /<span class="run-value" data-sign="positive">\+0\.1000<\/span>/)
  // Without a top-level window the protocol's is read; without any, the Run id is the link text.
  assert.match(cell('window', temporal), /<span class="mono">2024-07-01 – 2024-12-31<\/span>/)
  assert.match(cell('window', run('w', {}, { splitWindows: null })), /<span class="mono" translate="no">w<\/span>/)
  assert.equal(cell('curve', run('none')), '<span class="run-none">—</span>')
  // Strategy rows read the net headlines and the net Sharpe objective.
  assert.deepEqual(runFigures(net), { totalReturn: -0.12, sharpe: 0.8, maxDrawdown: -0.2 })
  assert.deepEqual(runFigures(strategy('b-2', 'Book Risk')), { totalReturn: null, sharpe: 0.1, maxDrawdown: null })
  // Another objective publishes no Sharpe: every figure is a dash.
  assert.deepEqual(runFigures({ ...strategy('b-3', 'Book Risk'), primaryMetric: 'validation_custom' }), { totalReturn: null, sharpe: null, maxDrawdown: null })
  assert.match(cell('status', run('k')), /<span class="run-status" data-state="ok" title="succeeded">KEEP<\/span>/)
  assert.match(cell('status', run('x', { status: 'failed', verdict: 'failed' })), /data-state="failed"[^>]*>failed</)
  assert.deepEqual(validationWindow(run('v')), { start: '2024-07-01', end: '2024-12-31' })
  // A row without a protocol block reads the top-level windows, or has none; it never throws.
  const bare = (extra: Partial<HistoryRun>) => ({ ...run('bare', extra), protocol: undefined }) as unknown as HistoryRun
  assert.equal(validationWindow(bare({})), null)
  assert.deepEqual(validationWindow(bare({ splitWindows: { validation: { start: '2024-07-01' } } })), { start: '2024-07-01', end: null })
  assert.match(cell('window', bare({})), /<span class="mono" translate="no">bare<\/span>/)
  // The page hides the optional columns behind the chooser; each is one checkbox away.
  const page = html(<RunHistoryView history={{ rows: [spread, temporal, net], loading: false }} go={noop} />)
  const header = /<thead>([\s\S]*?)<\/thead>/.exec(page)?.[1] ?? ''
  assert.deepEqual([...header.matchAll(/<th scope="col"[^>]*>(?:<button[^>]*>)?([^<]+)/g)].map(m => m[1]), ['Select', 'Window', 'Total return', 'Sharpe', 'Max drawdown', 'Status', 'Validation metric', 'Curve', 'Started (UTC)'])
  assert.match(page, /<summary>Columns<\/summary><div class="lib-more-panel" role="group" aria-label="Columns"><label class="small"><input type="checkbox"\/> Object kind<\/label><label class="small"><input type="checkbox"\/> Dataset<\/label><label class="small"><input type="checkbox"\/> Duration<\/label><label class="small"><input type="checkbox"\/> Run id<\/label>/)
  const chosen = html(<RunHistoryView history={{ rows: [spread], loading: false }} go={noop} initial={{ columns: ['run', 'dataset'] }} />)
  assert.match(chosen, /class="lib-sort">Dataset<span[\s\S]*class="lib-sort">Run id<span/)
  assert.match(chosen, /<summary>Columns<span class="mono"> 2<\/span><\/summary>/)
})

test('empty states say whether nothing exists yet (naming the lane or kind) or the filters hide everything, in both languages', () => {
  const page = (history: HistoryRun[], props: Partial<Parameters<typeof RunHistoryView>[0]> = {}) => <RunHistoryView history={{ rows: history, loading: false }} go={noop} {...props} />
  const cases = [
    // 1. Nothing in the workspace.
    [page([]), 'No verified Run in this workspace yet.', '工作区里还没有已验证的运行。'],
    // 2. Nothing in the Project.
    [page([], { projectId: 'desk' }), 'No Run in this Project yet.', '该项目还没有运行记录。'],
    // 2'. Strategy versions lists Portfolio Runs only: a Project with Factor Runs still has no Portfolio Run.
    [page([], { projectId: 'desk', lane: 'Portfolio' }), 'No Portfolio Run in this Project yet.', '该项目还没有组合运行。'],
    [page([run('a')], { projectId: 'desk', lane: 'Portfolio' }), 'No Portfolio Run in this Project yet.', '该项目还没有组合运行。'],
    // 3. Runs exist, none of the selected kind.
    [page([run('a')], { initial: { filters: { ...emptyFilters, object: 'strategy' } } }), 'No Strategy Run in this workspace yet.', '工作区里还没有策略运行。'],
    // 4. Runs exist in the kind; the filters hide them all.
    [page(rows, { initial: { filters: { ...emptyFilters, lane: 'Allocation' } } }), 'No Run matches these filters.', '没有符合筛选条件的运行记录。'],
    [page(rows, { initial: { filters: { ...emptyFilters, q: 'nothing matches' } } }), 'No Run matches these filters.', '没有符合筛选条件的运行记录。'],
    [page(rows, { initial: { filters: { ...emptyFilters, lane: 'Factor', verdict: 'CRASH' } } }), 'No Run matches these filters.', '没有符合筛选条件的运行记录。'],
  ] as const
  for (const [node, en, zh] of cases) {
    setLanguage('en'); assert.ok(html(node).includes(`data-empty-kind="message"`) && html(node).includes(en), en)
    setLanguage('zh'); assert.ok(html(node).includes(zh), zh)
  }
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const message = (o: Parameters<typeof emptyRunMessage>[1]) => emptyRunMessage(language, o)
    assert.equal(message({ total: 0, inTab: 0 }), language === 'en' ? 'No verified Run in this workspace yet.' : '工作区里还没有已验证的运行。')
    assert.equal(message({ total: 0, inTab: 0, tabLane: 'Factor' }), message({ total: 0, inTab: 0 }), 'no Run at all is not a lane message')
    assert.equal(message({ total: 3, inTab: 0, tabLane: 'Book Risk' }), language === 'en' ? 'No Book Risk Run in this workspace yet.' : '工作区里还没有组合风险运行。')
    assert.equal(message({ total: 3, inTab: 0, projectId: 'desk', tabLane: 'Factor' }), language === 'en' ? 'No Factor Run in this Project yet.' : '该项目还没有因子运行。')
    assert.equal(message({ total: 3, inTab: 2 }), language === 'en' ? 'No Run matches these filters.' : '没有符合筛选条件的运行记录。')
  }
  setLanguage('en')
  for (const history of [{ rows: [], loading: true }, { rows: [], loading: false, error: 'offline' }]) {
    assert.doesNotMatch(html(<RunHistoryView history={history} go={noop} />), /data-empty-kind/)
  }
})

test('the pick column letters the selection, marks a Run off A\'s baseline with a focusable note and stops at four', () => {
  const a = run('a'), same = run('b'), other = run('c', {}, { datasetHash: 'sha256:e', horizon: null })
  const note = (r: HistoryRun) => rowBasisNote(basisGaps(a, r))
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const pick = runColumns([runKey(a)], noop, { basisNote: note })[0]
    assert.match(html(<>{pick.render(a)}</>), /checked=""[^>]*\/><span class="run-pick-letter">A<\/span>/)
    assert.doesNotMatch(html(<>{pick.render(same)}</>), /run-basis/)
    const expected = `${language === 'en' ? 'Not on A’s evaluation baseline: ' : '与 A 的评估基线不一致或缺失：'}${fieldLabel('datasetHash')} (${reasonLabel('different')}), ${fieldLabel('horizon')} (${reasonLabel('missing')})`
    const marked = html(<>{pick.render(other)}</>)
    // A button (Tab, Enter) named by the note, opening the same note as visible text; not a hover-only title.
    assert.match(marked, /<span class="run-basis"><span class="info"><button type="button" class="info-btn" aria-expanded="false" aria-controls="[^"]+" aria-label="([^"]+)"><span aria-hidden="true">≠<\/span><\/button>/)
    assert.equal(/aria-label="([^"]+)"><span aria-hidden="true">≠/.exec(marked)?.[1], expected)
    assert.ok(marked.includes(`<p>${expected}</p>`), marked)
    assert.doesNotMatch(marked, /title=/)
  }
  setLanguage('en')
  const four = [run('a'), run('b'), run('c'), run('d')]
  const full = runColumns(four.map(runKey), noop, { full: true })[0]
  assert.doesNotMatch(html(<>{full.render(four[3])}</>), /disabled/)
  assert.match(html(<>{full.render(four[3])}</>), /run-pick-letter">D</)
  assert.match(html(<>{full.render(run('e'))}</>), /disabled="" aria-describedby="run-pick-limit" title="Four Runs are selected; remove one to pick another\."/)
})

test('a click on the letter or the ≠ note stays in the pick cell and never opens the Run', () => {
  const pick = runColumns([runKey(run('a'))], noop, { basisNote: () => 'note' })[0]
  for (const r of [run('a'), run('b')]) {
    const cell = pick.render(r) as ReactElement<{ className: string; onClick?: (e: { stopPropagation: () => void }) => void }>
    assert.equal(cell.props.className, 'run-pick')
    let stopped = 0
    cell.props.onClick?.({ stopPropagation: () => { stopped += 1 } })
    assert.equal(stopped, 1, r.id)
  }
})

test('letters, the list, the reference and the limit follow only the picks still in the rows', () => {
  const live = rows[2]
  const one = html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ picked: ['desk/gone', runKey(live)] }} />)
  assert.equal(one.match(/class="run-pick-letter"/g)?.length, 1)
  assert.match(one, new RegExp(`aria-label="Select ${live.id} for comparison" checked=""/><span class="run-pick-letter">A</span>`))
  assert.ok(one.includes(`<li><span class="run-pick-role">${runLabel(0)}</span><span class="run-pick-project" translate="no">${live.project.name}</span><a class="mono small" href="/?view=run&amp;project=desk&amp;id=${live.id}">`))
  assert.equal(one.match(/<li><span class="run-pick-role">/g)?.length, 1)
  assert.equal(one.match(/is-picked/g)?.length, 1)
  assert.match(one, /Clear selection/)
  // Four vanished picks never fill the selection or leave a row without its letter.
  const stale = html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ picked: ['x/1', 'x/2', 'x/3', 'x/4', runKey(rows[0])] }} />)
  assert.match(stale, new RegExp(`aria-label="Select ${rows[0].id} for comparison" checked=""/><span class="run-pick-letter">A</span>`))
  assert.doesNotMatch(stale, /disabled=""[^>]*aria-describedby="run-pick-limit"|id="run-pick-limit"/)
  assert.doesNotMatch(html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ picked: ['desk/gone'] }} />), /Clear selection|class="run-picks"/)
})

test('at four picks the limit is visible text that every blocked checkbox points at, in both languages', () => {
  for (const [language, limit] of [['en', 'Four Runs are selected; remove one to pick another.'], ['zh', '已选四次运行；移除一次才能再选。']] as const) {
    setLanguage(language)
    const out = html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ picked: rows.slice(0, 4).map(runKey) }} />)
    assert.ok(out.includes(`<p id="run-pick-limit" class="small muted run-pick-limit">${limit}</p>`), language)
    assert.equal(out.match(/disabled="" aria-describedby="run-pick-limit"/g)?.length, 1, language)
    const three = html(<RunHistoryView history={{ rows, loading: false }} go={noop} initial={{ picked: rows.slice(0, 3).map(runKey) }} />)
    assert.doesNotMatch(three, /run-pick-limit/)
  }
  setLanguage('en')
})

test('the selection hint names the Run letter and fields before Core answers; Core\'s decision then shows unchanged', () => {
  setLanguage('en')
  assert.equal(basisHint([]), '')
  assert.equal(basisHint([run('a')]), '')
  const three = [run('a'), run('b'), run('c', {}, { datasetHash: 'sha256:e', horizon: { primaryForwardBars: 0 } })]
  const hint = basisHint(three)
  assert.equal(hint, 'Published protocols do not establish a common evaluation baseline: C — Dataset hash (Different), Research horizon (Missing). Core’s check has the final say.')
  assert.equal(basisHint(three.slice(0, 2)), '')
  const pending = html(<CompareSelection count={3} hint={hint} onCompare={noop} />)
  assert.ok(pending.includes('Checking comparability…') && pending.includes(hint))
  assert.match(pending, /disabled=""/)
  const refused = { status: 'not-comparable', runs: three, differences: [{ field: 'datasetHash', reason: 'different', values: [], runs: [2] }], metrics: [], trialFamilies: null,
    runDifferences: [{ run: 1, differences: [] }, { run: 2, differences: [{ field: 'datasetHash', reason: 'different', a: 'x', b: 'y' }] }] } as Comparison
  const decided = html(<CompareSelection count={3} decision={refused} hint={hint} onCompare={noop} />)
  assert.ok(decided.includes(`>${compareReason(3, refused)}</span>`), decided)
  assert.ok(!decided.includes('Published protocols'))
  // Core has the final say even when the preview disagrees.
  const accepted = { ...refused, status: 'comparable', differences: [], runDifferences: [{ run: 1, differences: [] }, { run: 2, differences: [] }] } as Comparison
  assert.doesNotMatch(html(<CompareSelection count={3} decision={accepted} hint={hint} onCompare={noop} />), /disabled=""|Published protocols/)
  assert.match(html(<CompareSelection count={2} error="offline" hint="preview" onCompare={noop} />), /Could not verify comparison: offline <span class="run-basis-hint">preview<\/span>/)
  setLanguage('zh')
  assert.ok(basisHint(three).startsWith('已发布协议无法确立共同评估基线：C — '))
  setLanguage('en')
})

test('two Runs with the same unknown cost model are not called different: the baseline is missing, not differing', () => {
  const unknown = { objectKind: 'strategy', lane: 'Portfolio', costModel: { unknown: true } }
  const a = strategy('a'), b = strategy('b')
  a.protocol = { ...a.protocol, ...unknown }
  b.protocol = { ...b.protocol, ...unknown }
  assert.deepEqual(a.protocol, { ...b.protocol })
  for (const [language, note, hint] of [
    ['en', 'Not on A’s evaluation baseline: Cost model (Missing)', 'Published protocols do not establish a common evaluation baseline: B — Cost model (Missing). Core’s check has the final say.'],
    ['zh', '与 A 的评估基线不一致或缺失：成本模型 (缺失)', '已发布协议无法确立共同评估基线：B — 成本模型 (缺失)。以核心检查结果为准。'],
  ] as const) {
    setLanguage(language)
    assert.equal(rowBasisNote(basisGaps(a, b)), note)
    assert.equal(basisHint([a, b]), hint)
    assert.doesNotMatch(`${note} ${hint}`, /differ|不同|不一致：/)
  }
  setLanguage('en')
})

test('selected Runs list in comparison order with reference labels, Run links and remove buttons', () => {
  const picked = [run('a'), strategy('b')]
  assert.equal(html(<SelectedRuns runs={[]} onRemove={noop} sameBasis={false} onSameBasis={noop} />), '')
  for (const [language, remove, only, list] of [['en', 'Remove b from the selection', 'Only Runs that share A’s published evaluation baseline', 'Selected Runs'], ['zh', '从选择中移除 b', '只显示与 A 共享已发布评估基线的运行', '已选运行']] as const) {
    setLanguage(language)
    const out = html(<SelectedRuns runs={picked} onRemove={noop} sameBasis onSameBasis={noop} />)
    assert.match(out, new RegExp(`<ol class="run-picks" aria-label="${list}">`))
    assert.ok(out.indexOf(runLabel(0)) < out.indexOf(runLabel(1)))
    assert.ok(out.includes('href="/?view=run&amp;project=desk&amp;id=b"'))
    assert.ok(out.includes(`aria-label="${remove}"`))
    assert.match(out, new RegExp(`checked=""/> ${only}`))
    assert.doesNotMatch(out, /run-pick-limit/)
  }
  setLanguage('en')
})

test('removing a chip hands focus to the next chip, else the previous, else out of the emptied list', () => {
  // Index of the remove button (before removal) that takes focus; -1 hands focus to the Run count.
  assert.equal(focusAfterRemove(0, 3), 1)
  assert.equal(focusAfterRemove(1, 3), 2)
  assert.equal(focusAfterRemove(2, 3), 1)
  assert.equal(focusAfterRemove(1, 2), 0)
  assert.equal(focusAfterRemove(0, 1), -1)
  const out = html(<RunHistoryView history={{ rows, loading: false }} go={noop} />)
  assert.match(out, /<p class="small muted run-count" tabindex="-1">5 of 5 Runs<\/p>/)
})

test('only-matching-A keeps the picked Runs and every Run on A\'s published protocol', () => {
  const a = run('a'), b = strategy('b'), c = run('c'), d = run('d', {}, { datasetId: 'other' })
  const keep = keepOnBasis(a, [runKey(a), runKey(b)], true)
  assert.deepEqual([a, b, c, d].filter(keep).map(r => r.id), ['a', 'b', 'c'])
  assert.deepEqual([a, b, c, d].filter(keepOnBasis(a, [runKey(a)], false)).map(r => r.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual([a, b, c, d].filter(keepOnBasis(undefined, [], true)).map(r => r.id), ['a', 'b', 'c', 'd'])
})

test('the asset class filter lists the published classes and intersects with the kind and every other filter', () => {
  const classed = [run('e-1'), run('k-1', { assetClass: 'crypto' }), { ...strategy('k-2'), assetClass: 'crypto' }, run('n-1', { assetClass: null })]
  const crypto = { ...emptyFilters, assetClass: 'crypto' }
  assert.deepEqual(classed.filter(r => matchesRun(r, crypto)).map(r => r.id), ['k-1', 'k-2'])
  assert.deepEqual(classed.filter(r => matchesRun(r, { ...crypto, lane: 'Portfolio' })).map(r => r.id), ['k-2'])
  assert.deepEqual(classed.filter(r => matchesRun(r, { ...crypto, object: 'factor' })).map(r => r.id), ['k-1'])
  assert.deepEqual(clearedFilters({ ...crypto, lane: 'Factor' }, true), { ...emptyFilters, lane: 'Factor' })
  for (const [language, label, all, cryptoLabel, equityLabel] of [['en', 'Asset class', 'All asset classes', 'Crypto', 'Equity'], ['zh', '资产类别', '全部资产类别', '加密资产', '股票']] as const) {
    setLanguage(language)
    const out = html(<RunFilters rows={classed} value={emptyFilters} onChange={noop} laneTabs />)
    assert.ok(out.includes(`<span>${label}</span><select aria-label="${label}"><option value="" selected="">${all}</option><option value="crypto">${cryptoLabel}</option><option value="equity">${equityLabel}</option></select>`), out)
  }
  setLanguage('en')
  // The classes come only from the payload: no select while no row publishes one.
  assert.doesNotMatch(html(<RunFilters rows={classed.map(r => ({ ...r, assetClass: null }))} value={emptyFilters} onChange={noop} />), /Asset class/)
  const page = html(<RunHistoryView history={{ rows: classed, loading: false }} go={noop} initial={{ filters: crypto }} />)
  assert.match(page, /2 of 4 Runs/)
  // The object card counts the Runs the table lists for it under the filter; the filter panel opens on its own.
  assert.match(page, /title="Momentum desk"><span class="run-object-name" translate="no">Momentum desk<\/span><span class="run-object-meta"><span class="run-object-kind">factor<\/span> · 2 Runs<\/span>/)
  assert.match(page, /aria-expanded="true" aria-controls="run-filters">Filter<span class="mono run-filter-count">1<\/span>/)
})

test('an active class absent from refreshed rows stays selected and can be cleared', () => {
  setLanguage('en')
  const out = html(<RunHistoryView history={{ rows: [run('equity-only')], loading: false }} go={noop} initial={{ filters: { ...emptyFilters, assetClass: 'commodity' } }} />)
  assert.match(out, /<option value="commodity" selected="">commodity<\/option>/)
  assert.match(out, /<option value="equity">Equity<\/option>/)
  assert.match(out, /0 of 1 Runs/)
  assert.match(out, />Clear filters<\/button>/)
})

test('the dataset column shows the dataset id and, when the Run records one, its base interval', () => {
  for (const [language, header, interval] of [['en', 'Dataset', 'Base interval 1h'], ['zh', '数据集', '基础周期 1h']] as const) {
    setLanguage(language)
    const col = runColumns([], noop).find(c => c.id === 'dataset')
    assert.equal(col?.label, header)
    assert.ok(html(<>{col?.render(run('a', { baseInterval: '1h' }))}</>).includes(`<span class="mono" translate="no">data</span><span class="run-interval"> · ${interval}</span>`), language)
    assert.doesNotMatch(html(<>{col?.render(run('b'))}</>), /run-interval/)
  }
  setLanguage('en')
})

test('the object list replaces the Project filter and drops the Project column once an object is chosen', () => {
  const other = { ...run('o-1'), project: { id: 'other', name: 'Other desk' }, startedAt: '2099-01-01T00:00:00Z' }
  const all = html(<RunHistoryView history={{ rows: [...rows, other], loading: false }} go={noop} initial={{ object: '' }} />)
  assert.match(all, /<nav class="run-objects" aria-label="Objects">/)
  assert.doesNotMatch(all, /aria-label="Project"/)
  // Newest object first, each with the number of Runs the table would list for it.
  assert.deepEqual(runObjects([...rows, other], () => true).map(o => [o.id, o.count, o.latestAt]), [['other', 1, '2099-01-01T00:00:00Z'], ['desk', rows.length, '2026-11-01T12:00:00Z']])
  // Counts follow the other filters; an object with none stays listed at 0 so the selection never vanishes.
  assert.deepEqual(runObjects([...rows, other], r => r.verdict === 'REVERT').map(o => [o.id, o.count]), [['other', 0], ['desk', 1]])
  // Every object: the Project column names the row.
  assert.match(all, /<li><button type="button" aria-current="true"><span class="run-object-name">All objects<\/span><span class="run-object-meta">6 Runs<\/span><\/button><\/li>/)
  assert.match(all, /<th scope="col" aria-sort="none"><button type="button" class="lib-sort">Project/)
  assert.match(all, /<th scope="row"><span class="run-project"/)
  // One object: its card is filled, the header names it, the window is the row header and the link to the Run.
  const one = html(<RunHistoryView history={{ rows: [...rows, other], loading: false }} go={noop} initial={{ filters: { ...emptyFilters, project: 'other' } }} />)
  assert.match(one, /<button type="button" aria-current="true" title="Other desk"><span class="run-object-name" translate="no">Other desk<\/span><span class="run-object-meta"><span class="run-object-kind">factor<\/span> · 1 Runs<\/span><span class="run-object-time mono">2099-01-01 00:00<\/span><span class="run-object-tags"><span class="run-object-tag" data-tag="asset-class">Equity<\/span><\/span><\/button>/)
  assert.match(one, /<p class="muted small"><span translate="no">Other desk<\/span> · 1 Runs<\/p>/)
  assert.doesNotMatch(one, /<th[^>]*>(<button[^>]*>)?Project/)
  assert.match(one, /<th scope="row"><a class="run-window" href="\/\?view=run&amp;project=other&amp;id=o-1"/)
  // A Project's own page is one object already: no list, and the column stays.
  assert.doesNotMatch(html(<RunHistoryView history={{ rows, loading: false }} go={noop} projectId="desk" lane="Portfolio" />), /run-objects/)
})

test('the first object is chosen by default; the kind segment and the name search narrow the list', () => {
  const desk2 = (id: string, kind: 'factor' | 'strategy', name: string, at: string) => ({ ...(kind === 'factor' ? run(id) : strategy(id)), project: { id: name.toLowerCase().replace(/ /g, '-'), name }, startedAt: at })
  const history = [desk2('a', 'strategy', 'Rotation book', '2026-11-05T00:00:00Z'), desk2('b', 'factor', 'Gap reversal', '2026-11-04T00:00:00Z'), desk2('c', 'factor', 'Gap reversal', '2026-11-03T00:00:00Z'), desk2('d', 'factor', 'Volume shock', '2026-11-02T00:00:00Z')]
  // Default: the newest object, so the table lists one object's Runs and drops the Project column.
  const first = html(<RunHistoryView history={{ rows: history, loading: false }} go={noop} />)
  assert.match(first, /aria-current="true" title="Rotation book"/)
  assert.match(first, /1 of 1 Runs/)
  assert.doesNotMatch(first, /class="lib-sort">Project/)
  // The Factor segment lists factor objects only, and the first of them is chosen.
  const factors = html(<RunHistoryView history={{ rows: history, loading: false }} go={noop} initial={{ filters: { ...emptyFilters, object: 'factor' } }} />)
  assert.doesNotMatch(factors, /title="Rotation book"/)
  assert.match(factors, /aria-current="true" title="Gap reversal"/)
  assert.match(factors, /2 of 2 Runs/)
  assert.match(factors, /<p class="small muted run-object-count">2 objects<\/p>/)
  // The name search filters the cards by name, case-insensitively; it never changes the table.
  const objects = runObjects(history, () => true)
  assert.deepEqual(searchObjects(objects, '  VOLUME ').map(o => o.id), ['volume-shock'])
  assert.deepEqual(searchObjects(objects, '').map(o => o.id), ['rotation-book', 'gap-reversal', 'volume-shock'])
  assert.deepEqual(searchObjects(objects, 'nothing'), [])
  setLanguage('zh')
  try {
    const zh = html(<RunHistoryView history={{ rows: history, loading: false }} go={noop} />)
    assert.match(zh, /aria-label="搜索对象" placeholder="搜索名称"/)
    assert.match(zh, /共 2 个对象|共 3 个对象/)
  } finally { setLanguage('en') }
})

test('while the history loads no count reads as zero, and a failed load says so and offers Retry', () => {
  const loading = html(<RunHistoryView history={{ rows: [], loading: true }} go={noop} />)
  assert.match(loading, /role="status"[^>]*>Loading Runs…</)
  assert.doesNotMatch(loading, /0 objects|0 of 0 Runs|0 Runs/)
  assert.doesNotMatch(loading, /data-empty-kind/)
  let retried = 0
  const failed = html(<RunHistoryView history={{ rows: [], loading: false, error: 'TypeError: Failed to fetch', retry: () => { retried++ } }} go={noop} />)
  assert.match(failed, /role="alert"[^>]*>Could not load Run history\. TypeError: Failed to fetch <button type="button" class="abtn abtn--quiet">Retry<\/button>/)
  assert.equal(retried, 0)
})

test('a narrow table pane drops the low-priority columns first and never the key ones', async () => {
  const { droppedForWidth } = await import('../src/library/RunHistory')
  assert.deepEqual([...droppedForWidth(null)], [])
  assert.deepEqual([...droppedForWidth(900)], [])
  assert.deepEqual([...droppedForWidth(640)].sort(), ['curve', 'dataset', 'duration', 'ended', 'run', 'started', 'turnover'])
  for (const key of ['window', 'return', 'drawdown', 'status', 'metric', 'pick']) assert.ok(!droppedForWidth(300).has(key), key)
})

test('the Columns chooser offers every column the pane width hid, and only ones this history can show', async () => {
  const { chooserColumns, droppedForWidth } = await import('../src/library/RunHistory')
  assert.deepEqual(chooserColumns(droppedForWidth(900), ['window', 'run']), ['object', 'dataset', 'duration', 'run'])
  const narrow = chooserColumns(droppedForWidth(500), ['window', 'sharpe', 'started', 'curve', 'run', 'dataset', 'duration'])
  for (const id of ['sharpe', 'started', 'curve']) assert.ok(narrow.includes(id), id)
  // No turnover or end time published here: not offered.
  assert.ok(!narrow.includes('turnover') && !narrow.includes('ended'))
  assert.equal(new Set(narrow).size, narrow.length)
})

test('a sort on a column the table hides still orders the rows', async () => {
  const { DataTable } = await import('../src/library/DataTable')
  type Row = { id: string; at: number }
  const rows: Row[] = [{ id: 'b', at: 1 }, { id: 'c', at: 3 }, { id: 'a', at: 2 }]
  const name = { id: 'name', label: 'Name', render: (r: Row) => r.id }
  const at = { id: 'at', label: 'At', sort: (r: Row) => r.at, render: (r: Row) => String(r.at) }
  const order = (html: string) => [...html.matchAll(/<td>([abc])<\/td>/g)].map(m => m[1]).join('')
  const hidden = renderToStaticMarkup(<DataTable rows={rows} cols={[name]} sortCols={[name, at]} rowKey={r => r.id} initial={{ id: 'at', dir: -1 }} caption="t" />)
  assert.equal(order(hidden), 'cab')
  assert.doesNotMatch(hidden, />At</)
})
