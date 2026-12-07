import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompareSelection, emptyRunMessage, focusAfterRemove, RunHistoryView, runObjects, SelectedRuns } from '../src/library/RunHistory'
import { clearedFilters, emptyFilters, LANE_ORDER, laneTabId, laneTabs, matchesRun, orderedLanes, RunFilters, RunLaneTabs } from '../src/library/RunFilters'
import { BASIS_FIELDS, basisGaps, basisHint, keepOnBasis, rowBasisNote } from '../src/library/runBasis'
import { runColumns } from '../src/library/runColumns'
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

test('lane tabs: All first, Core lane order then custom lanes, counts follow every other active filter', () => {
  assert.deepEqual(orderedLanes(['validation_custom', 'Book Risk', 'Portfolio', 'Factor', 'Factor']), ['Factor', 'Portfolio', 'Book Risk', 'validation_custom'])
  assert.deepEqual(laneTabs(rows, emptyFilters), [{ lane: '', count: 5 }, { lane: 'Factor', count: 2 }, { lane: 'Portfolio', count: 1 }, { lane: 'Book Risk', count: 1 }, { lane: 'validation_custom', count: 1 }])
  const kept = laneTabs(rows, { ...emptyFilters, lane: 'Portfolio', verdict: 'REVERT' })
  assert.deepEqual(kept.map(t => t.count), [1, 1, 0, 0, 0])
  // The filters still work inside a tab: the tab is the lane filter, the rest intersect with it.
  assert.deepEqual(rows.filter(r => matchesRun(r, { ...emptyFilters, lane: 'Factor', verdict: 'REVERT' })).map(r => r.id), ['f-2'])
  assert.deepEqual(laneTabs(rows.slice(0, 2), { ...emptyFilters, lane: 'Allocation' }).map(t => [t.lane, t.count]), [['', 2], ['Factor', 2], ['Allocation', 0]])
  assert.deepEqual(laneTabs(rows, emptyFilters, r => r.verdict === 'KEEP').map(t => t.count), [4, 1, 1, 1, 1])
  assert.equal(laneTabId(laneTabs(rows, emptyFilters), ''), 'runs-all')
  assert.equal(laneTabId(laneTabs(rows, emptyFilters), 'Book Risk'), 'runs-lane-3')
})

test('lane tabs are a keyboard tablist with counts in both languages', () => {
  for (const [language, all, factor, label] of [['en', 'All Runs', 'Factor', 'Run kind'], ['zh', '全部运行', '因子', '运行类型']] as const) {
    setLanguage(language)
    const out = html(<RunLaneTabs tabs={laneTabs(rows, emptyFilters)} lane="Factor" onSelect={noop} />)
    assert.match(out, new RegExp(`role="tablist" aria-label="${label}"`))
    assert.equal(out.match(/role="tab"/g)?.length, 5)
    assert.equal(out.match(/tabindex="0"/g)?.length, 1, 'roving tabindex: one tab in the tab order')
    assert.match(out, new RegExp(`id="tab-runs-lane-1" aria-selected="true" aria-controls="panel-runs-lane-1" tabindex="0"[^>]*>${factor}<span class="wb-tab-badge">2</span>`))
    assert.match(out, new RegExp(`id="tab-runs-all" aria-selected="false"[^>]*tabindex="-1"[^>]*>${all}<span class="wb-tab-badge">5</span>`))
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
})

test('the workspace page puts filters, selection and table inside the selected tab and links every row to its Run', () => {
  const out = html(<RunHistoryView history={{ rows, loading: false }} go={noop} />)
  assert.match(out, /role="tablist"/)
  assert.match(out, /class="run-panel" role="tabpanel" id="panel-runs-all" aria-labelledby="tab-runs-all"/)
  assert.ok(out.indexOf('role="tabpanel"') < out.indexOf('class="lib-filters"'))
  assert.doesNotMatch(out, /aria-label="Lane"/)
  assert.match(out, /5 of 5 Runs/)
  assert.equal(out.match(/type="checkbox"/g)?.length, rows.length)
  for (const r of rows) assert.ok(out.includes(`href="/?view=run&amp;project=desk&amp;id=${r.id}"`), r.id)
  assert.match(out, /Select two to four Runs to compare\./)
  const versions = html(<RunHistoryView history={{ rows, loading: false }} go={noop} projectId="desk" lane="Portfolio" />)
  assert.doesNotMatch(versions, /role="tablist"|role="tabpanel"/)
  assert.match(versions, /aria-label="Lane"/)
  assert.match(versions, /1 of 1 Runs/)
})

test('empty states say whether nothing exists yet (naming the lane) or the filters hide everything, in both languages', () => {
  const page = (history: HistoryRun[], props: Partial<Parameters<typeof RunHistoryView>[0]> = {}) => <RunHistoryView history={{ rows: history, loading: false }} go={noop} {...props} />
  const cases = [
    // 1. Nothing in the workspace.
    [page([]), 'No verified Run in this workspace yet.', '工作区里还没有已验证的运行。'],
    // 2. Nothing in the Project.
    [page([], { projectId: 'desk' }), 'No Run in this Project yet.', '该项目还没有运行记录。'],
    // 2'. Strategy versions lists Portfolio Runs only: a Project with Factor Runs still has no Portfolio Run.
    [page([], { projectId: 'desk', lane: 'Portfolio' }), 'No Portfolio Run in this Project yet.', '该项目还没有组合运行。'],
    [page([run('a')], { projectId: 'desk', lane: 'Portfolio' }), 'No Portfolio Run in this Project yet.', '该项目还没有组合运行。'],
    // 3. Runs exist, none in the selected tab (a reload removed them).
    [page(rows, { initial: { filters: { ...emptyFilters, lane: 'Allocation' } } }), 'No Allocation Run in this workspace yet.', '工作区里还没有配置运行。'],
    // 4. Runs exist in the tab; the filters hide them all.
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
  // The zero-count tab is still a tab, so its empty panel is reachable.
  assert.match(html(<RunLaneTabs tabs={laneTabs(rows, { ...emptyFilters, q: 'nothing matches' })} lane="" onSelect={noop} />), /<span class="wb-tab-badge">0<\/span>/)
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
  assert.match(basisHint([run('a')]), /^A is the reference Run\./)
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
  assert.ok(basisHint([run('a')]).startsWith('A 是参考运行。≠ 标出未与 A 共享已发布评估基线的运行。'))
  setLanguage('en')
  assert.equal(basisHint([run('a')]), 'A is the reference Run. ≠ marks Runs that do not share A’s published evaluation baseline.')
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

test('the asset class filter lists the published classes and intersects with the lane tabs and every other filter', () => {
  const classed = [run('e-1'), run('k-1', { assetClass: 'crypto' }), { ...strategy('k-2'), assetClass: 'crypto' }, run('n-1', { assetClass: null })]
  const crypto = { ...emptyFilters, assetClass: 'crypto' }
  assert.deepEqual(classed.filter(r => matchesRun(r, crypto)).map(r => r.id), ['k-1', 'k-2'])
  assert.deepEqual(classed.filter(r => matchesRun(r, { ...crypto, lane: 'Portfolio' })).map(r => r.id), ['k-2'])
  // Each tab counts the Runs it would list under the asset class and every other active filter.
  assert.deepEqual(laneTabs(classed, crypto).map(t => [t.lane, t.count]), [['', 2], ['Factor', 1], ['Portfolio', 1]])
  assert.deepEqual(laneTabs(classed, { ...crypto, lane: 'Factor', verdict: 'REVERT' }).map(t => t.count), [0, 0, 0])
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
  assert.match(page, /All Runs<span class="wb-tab-badge">2<\/span>/)
  assert.match(page, /Portfolio<span class="wb-tab-badge">1<\/span>/)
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
  const all = html(<RunHistoryView history={{ rows: [...rows, other], loading: false }} go={noop} />)
  assert.match(all, /<nav class="run-objects" aria-label="Objects">/)
  assert.doesNotMatch(all, /aria-label="Project"/)
  // Newest object first, each with the number of Runs the table would list for it.
  assert.deepEqual(runObjects([...rows, other], () => true).map(o => [o.id, o.count]), [['other', 1], ['desk', rows.length]])
  // Counts follow the other filters; an object with none stays listed at 0 so the selection never vanishes.
  assert.deepEqual(runObjects([...rows, other], r => r.verdict === 'REVERT').map(o => [o.id, o.count]), [['other', 0], ['desk', 1]])
  // Without the Project column the start time is the row header.
  assert.match(all, /<th[^>]*>(<button[^>]*>)?Project/)
  const one = html(<RunHistoryView history={{ rows: [...rows, other], loading: false }} go={noop} initial={{ filters: { ...emptyFilters, project: 'other' } }} />)
  assert.match(one, /aria-current="true" title="Other desk"/)
  assert.doesNotMatch(one, /<th[^>]*>(<button[^>]*>)?Project/)
  assert.match(one, /<th scope="row"/)
  // A Project's own page is one object already: no list, and the column stays.
  assert.doesNotMatch(html(<RunHistoryView history={{ rows, loading: false }} go={noop} projectId="desk" lane="Portfolio" />), /run-objects/)
})
