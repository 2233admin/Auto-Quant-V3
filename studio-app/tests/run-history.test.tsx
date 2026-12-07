import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompareSelection, RunHistoryView, SelectedRuns } from '../src/library/RunHistory'
import { clearedFilters, emptyFilters, laneTabId, laneTabs, matchesRun, orderedLanes, RunFilters, RunLaneTabs } from '../src/library/RunFilters'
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
  testAuditVisible: false, ...extra, protocol: { ...protocol, ...change },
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

test('empty states say whether nothing exists yet or the filters hide everything, in both languages', () => {
  const cases = [
    [<RunHistoryView history={{ rows: [], loading: false }} go={noop} />, 'No verified Run in this workspace yet.', '工作区里还没有已验证的运行。'],
    [<RunHistoryView history={{ rows: [], loading: false }} go={noop} projectId="desk" lane="Portfolio" />, 'No Run in this Project yet.', '该项目还没有运行记录。'],
    [<RunHistoryView history={{ rows: [run('a')], loading: false }} go={noop} projectId="desk" lane="Portfolio" />, 'No Run in this Project yet.', '该项目还没有运行记录。'],
  ] as const
  for (const [node, en, zh] of cases) {
    setLanguage('en'); assert.ok(html(node).includes(en), en)
    setLanguage('zh'); assert.ok(html(node).includes(zh), zh)
  }
  setLanguage('en')
  for (const history of [{ rows: [], loading: true }, { rows: [], loading: false, error: 'offline' }]) {
    assert.doesNotMatch(html(<RunHistoryView history={history} go={noop} />), /data-empty-kind/)
  }
  // The zero-count tab is still a tab, so its empty panel is reachable.
  assert.match(html(<RunLaneTabs tabs={laneTabs(rows, { ...emptyFilters, q: 'nothing matches' })} lane="" onSelect={noop} />), /<span class="wb-tab-badge">0<\/span>/)
})

test('the pick column letters the selection, marks a differing Run with its reasons and stops at four', () => {
  const a = run('a'), same = run('b'), other = run('c', {}, { datasetHash: 'sha256:e', horizon: null })
  const note = (r: HistoryRun) => rowBasisNote(basisGaps(a, r))
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const pick = runColumns([runKey(a)], noop, { basisNote: note })[0]
    assert.match(html(<>{pick.render(a)}</>), /checked=""[^>]*\/><span class="run-pick-letter">A<\/span>/)
    assert.doesNotMatch(html(<>{pick.render(same)}</>), /run-basis/)
    const expected = `${language === 'en' ? 'Differs from A: ' : '与 A 不同：'}${fieldLabel('datasetHash')} (${reasonLabel('different')}), ${fieldLabel('horizon')} (${reasonLabel('missing')})`
    const marked = html(<>{pick.render(other)}</>)
    assert.ok(marked.includes(`<span class="run-basis" title="${expected}"><span aria-hidden="true">≠</span><span class="sr">${expected}</span></span>`), marked)
  }
  setLanguage('en')
  const four = [run('a'), run('b'), run('c'), run('d')]
  const full = runColumns(four.map(runKey), noop, { full: true })[0]
  assert.doesNotMatch(html(<>{full.render(four[3])}</>), /disabled/)
  assert.match(html(<>{full.render(four[3])}</>), /run-pick-letter">D</)
  assert.match(html(<>{full.render(run('e'))}</>), /disabled="" title="Four Runs are selected; remove one to pick another\."/)
})

test('the selection hint names the Run letter and fields before Core answers; Core\'s decision then shows unchanged', () => {
  setLanguage('en')
  assert.equal(basisHint([]), '')
  assert.match(basisHint([run('a')]), /^A is the reference Run\./)
  const three = [run('a'), run('b'), run('c', {}, { datasetHash: 'sha256:e', horizon: { primaryForwardBars: 0 } })]
  const hint = basisHint(three)
  assert.equal(hint, 'Published protocols differ: C — Dataset hash (Different), Research horizon (Missing). Core’s check has the final say.')
  assert.equal(basisHint(three.slice(0, 2)), '')
  const pending = html(<CompareSelection count={3} hint={hint} onCompare={noop} />)
  assert.ok(pending.includes('Checking comparability…') && pending.includes(hint))
  assert.match(pending, /disabled=""/)
  const refused = { status: 'not-comparable', runs: three, differences: [{ field: 'datasetHash', reason: 'different', values: [], runs: [2] }], metrics: [], trialFamilies: null,
    runDifferences: [{ run: 1, differences: [] }, { run: 2, differences: [{ field: 'datasetHash', reason: 'different', a: 'x', b: 'y' }] }] } as Comparison
  const decided = html(<CompareSelection count={3} decision={refused} hint={hint} onCompare={noop} />)
  assert.ok(decided.includes(`>${compareReason(3, refused)}</span>`), decided)
  assert.ok(!decided.includes('Published protocols differ'))
  // Core has the final say even when the preview disagrees.
  const accepted = { ...refused, status: 'comparable', differences: [], runDifferences: [{ run: 1, differences: [] }, { run: 2, differences: [] }] } as Comparison
  assert.doesNotMatch(html(<CompareSelection count={3} decision={accepted} hint={hint} onCompare={noop} />), /disabled=""|Published protocols differ/)
  assert.match(html(<CompareSelection count={2} error="offline" hint="preview" onCompare={noop} />), /Could not verify comparison: offline <span class="run-basis-hint">preview<\/span>/)
  setLanguage('zh')
  assert.ok(basisHint(three).startsWith('已发布协议不一致：C — '))
  assert.ok(basisHint([run('a')]).startsWith('A 是参考运行。'))
  setLanguage('en')
})

test('selected Runs list in comparison order with reference labels, Run links and remove buttons', () => {
  const picked = [run('a'), strategy('b')]
  assert.equal(html(<SelectedRuns runs={[]} onRemove={noop} sameBasis={false} onSameBasis={noop} />), '')
  for (const [language, remove, only, list] of [['en', 'Remove b from the selection', 'Only Runs whose published protocol matches A', 'Selected Runs'], ['zh', '从选择中移除 b', '只显示已发布协议与 A 一致的运行', '已选运行']] as const) {
    setLanguage(language)
    const out = html(<SelectedRuns runs={picked} onRemove={noop} sameBasis onSameBasis={noop} />)
    assert.match(out, new RegExp(`<ol class="run-picks" aria-label="${list}">`))
    assert.ok(out.indexOf(runLabel(0)) < out.indexOf(runLabel(1)))
    assert.ok(out.includes('href="/?view=run&amp;project=desk&amp;id=b"'))
    assert.ok(out.includes(`aria-label="${remove}"`))
    assert.match(out, new RegExp(`checked=""/> ${only}`))
  }
  setLanguage('en')
})

test('only-matching-A keeps the picked Runs and every Run on A\'s published protocol', () => {
  const a = run('a'), b = strategy('b'), c = run('c'), d = run('d', {}, { datasetId: 'other' })
  const keep = keepOnBasis(a, [runKey(a), runKey(b)], true)
  assert.deepEqual([a, b, c, d].filter(keep).map(r => r.id), ['a', 'b', 'c'])
  assert.deepEqual([a, b, c, d].filter(keepOnBasis(a, [runKey(a)], false)).map(r => r.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual([a, b, c, d].filter(keepOnBasis(undefined, [], true)).map(r => r.id), ['a', 'b', 'c', 'd'])
})
