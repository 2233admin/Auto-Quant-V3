import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompareSelection } from '../src/library/RunHistory'
import { compareReason, deltaText, fieldLabel } from '../src/pages/compare/comparisonCopy'
import { comparisonMetrics } from '../src/pages/compare/comparisonMetrics'
import { ComparisonResults, ProtocolFacts, RefusalReasons, TrialCount } from '../src/pages/compare/ComparisonResults'
import { PairedCurve } from '../src/pages/compare/PairedCurve'
import { protocolFactRows, shortHash, splitWindowsText } from '../src/pages/compare/protocolFacts'
import { compareSlots, slotsRoute } from '../src/pages/compare/compareRoute'
import { emptyFilters, matchesRun } from '../src/library/RunFilters'
import { compareUrl, type Comparison, type HistoryRun, type FactorComparison, type SetMetric } from '../src/library/runHistoryApi'
import { setLanguage } from '../src/i18n'
import { parseRoute, routeHref } from '../src/route'

const row = { id: 'run-a', project: { id: 'project', name: 'Momentum' }, studyId: 'factor-study', subject: 'signal', objectKind: 'factor', lane: 'Factor', verdict: 'KEEP', primaryMetric: 'validation_mean_ic', primaryValue: 0.2, startedAt: '2026-11-01T12:00:00Z', sourceHash: 'abcd', protocol: { datasetId: 'same-data' } } as HistoryRun
const run = (id: string, primaryValue: number, extra: Partial<HistoryRun> = {}) => ({ ...row, id, primaryValue, ...extra }) as HistoryRun
const metric = (m: Partial<SetMetric> & { values: (number | null)[] }): SetMetric => ({ metric: 'validation_mean_ic', source: 'objective', scope: 'validation', direction: 'higher', best: [], worst: [], focal: false, ...m })
const set = (runs: HistoryRun[], extra: Partial<Comparison> = {}) => ({
  status: 'comparable', differences: [], runs, runDifferences: runs.slice(1).map((_, i) => ({ run: i + 1, differences: [] })),
  metrics: [metric({ values: runs.map(r => r.primaryValue), focal: true })], trialFamilies: null, ...extra,
}) as Comparison
const decision = set([row, run('run-b', 0.3)])
const factor = { protocol: { testRole: 'visible-diagnostic' }, summary: { validation: { meanRankIc: 0.2 }, testAudit: { meanRankIc: 987654.321 } }, points: [] } as unknown as FactorComparison
const refused = (field: string, reason = 'different', runs = [row, run('run-b', 0.3)]) => set(runs, {
  status: 'not-comparable', metrics: [],
  differences: [{ field, reason, values: runs.map(() => 'x'), runs: [1] }],
  runDifferences: runs.slice(1).map((_, i) => ({ run: i + 1, differences: i === runs.length - 2 ? [{ field, reason, a: 'a', b: 'b' }] : [] })),
})

test('every protocol mismatch reason names the exact differing field and Run in both locales', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    for (const field of ['objectKind', 'lane', 'study', 'datasetId', 'datasetHash', 'splitWindows', 'horizon', 'costModel', 'objective']) {
      for (const count of [2, 3, 4]) {
        const c = refused(field, 'different', [row, run('run-b', 0.3), run('run-c', 0.1), run('run-d', 0.4)].slice(0, count))
        const reason = compareReason(count, c)
        assert.ok(reason.includes(fieldLabel(field)), `${field} ${count}`)
        assert.ok(reason.includes(`${'ABCD'[count - 1]} — `), `${field} ${count}`)
        const html = renderToStaticMarkup(<CompareSelection count={count} decision={c} onCompare={() => {}} />)
        assert.match(html, /disabled=""/)
        assert.match(html, /aria-describedby="compare-reason"/)
        assert.ok(html.includes(fieldLabel(field)))
      }
    }
  }
  setLanguage('en')
})

test('compare stays disabled outside two to four Runs and enables for 2, 3 and 4 comparable Runs', () => {
  for (const count of [0, 1, 5]) {
    const html = renderToStaticMarkup(<CompareSelection count={count} decision={decision} onCompare={() => {}} />)
    assert.match(html, /disabled=""/)
    assert.match(html, /Select two to four Runs/)
  }
  assert.match(compareReason(3), /Checking/)
  assert.match(compareReason(2, undefined, 'network'), /network/)
  for (const count of [2, 3, 4]) {
    const html = renderToStaticMarkup(<CompareSelection count={count} decision={decision} onCompare={() => {}} />)
    assert.doesNotMatch(html, /disabled=""/)
    assert.match(html, new RegExp(`Compare ${count} Runs`))
  }
  assert.match(compareReason(3, set([row, run('b', 0.1), run('c', 0.2)])), /all 3 Runs.*no overall winner/)
})

test('one Core endpoint carries one project per Run, in order', () => {
  assert.equal(compareUrl([{ project: 'p', run: 'a' }, { project: 'q', run: 'b' }, { project: 'p', run: 'c' }]), '/api/v1/run-compare?project=p&run=a&project=q&run=b&project=p&run=c')
})

test('filters intersect object, lane, verdict, Project, inclusive UTC dates and case-insensitive search', () => {
  const all = { ...emptyFilters, object: 'factor', lane: 'Factor', verdict: 'KEEP', project: 'project', from: '2026-11-01', to: '2026-11-01', q: 'MOMENTUM' }
  assert.equal(matchesRun(row, all), true)
  for (const key of ['object', 'lane', 'verdict', 'project', 'from', 'to', 'q'] as const) {
    assert.equal(matchesRun(row, { ...all, [key]: key === 'to' ? '2026-10-01' : 'zzzz' }), false, key)
  }
})

test('test values require every actual audit and every visible role', () => {
  const audit = metric({ metric: 'meanRankIc', source: 'factorSummary', scope: 'test-audit', values: [987654.321, 987654.321, 987654.321] })
  const runs = [row, run('run-b', 0.3), run('run-c', 0.1)]
  for (const hidden of [{ ...factor, protocol: { testRole: 'hidden' } }, { ...factor, summary: { ...factor.summary, testAudit: null } }]) {
    const c = set(runs, { factors: [factor, factor, hidden], metrics: [audit] })
    assert.equal(comparisonMetrics(c).some(r => r.scope === 'test-audit'), false)
    assert.doesNotMatch(renderToStaticMarkup(<ComparisonResults comparison={c} />), /987654/)
  }
  assert.equal(comparisonMetrics(set(runs, { factors: [factor, factor, factor], metrics: [audit] })).some(r => r.scope === 'test-audit'), true)
})

test('refused comparison has no numeric rows, lists the differing fields per Run and keeps every value', () => {
  const runs = [row, run('run-b', 0.3), { ...run('run-c', 0.1), protocol: { datasetId: 'other-data' } }]
  const c = set(runs, {
    status: 'not-comparable', metrics: [],
    differences: [{ field: 'datasetId', reason: 'different', values: ['same-data', 'same-data', 'other-data'], runs: [2] }],
    runDifferences: [{ run: 1, differences: [] }, { run: 2, differences: [{ field: 'datasetId', reason: 'different', a: 'same-data', b: 'other-data' }] }],
  })
  assert.deepEqual(comparisonMetrics(c), [])
  assert.equal(renderToStaticMarkup(<ComparisonResults comparison={c} />), '')
  const refusal = renderToStaticMarkup(<RefusalReasons comparison={c} />)
  assert.match(refusal, /data-run="B"[^>]*>.*Same evaluation authority/s)
  assert.match(refusal, /class="cmp-different" data-run="C".*Dataset id \(Different\)/s)
  const html = renderToStaticMarkup(<ProtocolFacts comparison={c} />)
  assert.match(html, /cmp-different/)
  assert.equal((html.match(/same-data/g) ?? []).length >= 2, true)
  assert.match(html, /other-data/)
  setLanguage('zh')
  assert.match(renderToStaticMarkup(<RefusalReasons comparison={c} />), /数据集标识/)
  setLanguage('en')
})

test('two Runs keep the delta column; only the focal delta carries sign colour; signs include zero', () => {
  const html = renderToStaticMarkup(<ComparisonResults comparison={{ ...decision, factors: [factor, factor], metrics: [metric({ metric: 'meanRankIc', source: 'factorSummary', values: [0.2, 0.3], focal: true, best: [1], worst: [0] })] }} />)
  assert.match(html, /meanRankIc/)
  assert.match(html, /Delta \(B - A\)/)
  assert.equal((html.match(/data-sign=/g) ?? []).length, 1)
  assert.equal(deltaText(0), '+0.0000')
  assert.equal(deltaText(-0.2), '−0.2000')
  assert.equal(deltaText(0.1), '+0.1000')
})

test('three and four Runs show one column each, declared direction and neutral display-only marks without a winner', () => {
  for (const count of [3, 4]) {
    const runs = [row, run('run-b', 0.3), run('run-c', 0.1), run('run-d', 0.25)].slice(0, count)
    const rows = [
      metric({ values: runs.map(r => r.primaryValue), focal: true, best: [1], worst: [2] }),
      metric({ metric: 'maxDrawdown', source: 'validationHeadline', values: runs.map(() => -0.1), direction: 'higher' }),
      metric({ metric: 'annualVolatility', source: 'validationHeadline', values: runs.map((_, i) => 0.1 * (i + 1)), direction: null }),
    ]
    const html = renderToStaticMarkup(<ComparisonResults comparison={set(runs, { metrics: rows })} />)
    for (const label of ['Baseline (A)', 'Subject (B)', 'Subject (C)', 'Subject (D)'].slice(0, count)) assert.ok(html.includes(`<th class="r">${label}</th>`), label)
    assert.doesNotMatch(html, /Delta \(B - A\)/)
    assert.doesNotMatch(html, /data-sign=/)
    assert.doesNotMatch(html, /winner<|score</i)
    assert.equal((html.match(/data-mark="best"/g) ?? []).length, 1)
    assert.equal((html.match(/data-mark="worst"/g) ?? []).length, 1)
    assert.match(html, /Higher is better/)
    assert.match(html, /No direction/)
    assert.match(html, /There is no overall winner or combined score/)
    assert.doesNotMatch(html, /sign-positive|sign-negative/)
  }
  setLanguage('zh')
  const zh = renderToStaticMarkup(<ComparisonResults comparison={set([row, run('run-b', 0.3), run('run-c', 0.1)], { metrics: [metric({ values: [0.2, 0.3, 0.1], focal: true, best: [1], worst: [2] })] })} />)
  assert.match(zh, /对照运行 \(C\)/)
  assert.match(zh, /越高越好/)
  setLanguage('en')
})

test('desk trial count sits beside the table and names unresolved Runs', () => {
  const c = set([row, run('run-b', 0.3), run('run-c', 0.1)], { trialFamilies: { families: [{ id: 'tf-1', deskTrialCount: 12, memberProjects: ['p', 'q'], countAssumption: 'x', runs: [0, 1] }], unresolvedRuns: [2] } })
  const html = renderToStaticMarkup(<TrialCount comparison={c} />)
  assert.match(html, /12 desk trials/)
  assert.match(html, /tf-1 behind Runs A, B/)
  assert.match(html, /unavailable for Runs C/)
  const page = renderToStaticMarkup(<ComparisonResults comparison={c} />)
  assert.ok(page.indexOf('cmp-trials') < page.indexOf('cmp-metrics'))
  setLanguage('zh')
  assert.match(renderToStaticMarkup(<TrialCount comparison={c} />), /12 次桌面试验/)
  setLanguage('en')
})

test('overlaid curves use a grey reference and one accent, dashed for C and dotted for D, without sign colour', () => {
  const point = { timestamp: '2026-01-01', split: 'validation', role: 'development', low: 1, middle: 1.1, high: 1.2, spread: 1.2 } as const
  const two = renderToStaticMarkup(<PairedCurve series={[[point], [{ ...point, spread: 1.4 }]]} group="spread" width={500} height={220} />)
  assert.match(two, /var\(--stroke\)/)
  assert.match(two, /var\(--signal-graphic\)/)
  assert.doesNotMatch(two, /stroke-dasharray/)
  const four = renderToStaticMarkup(<PairedCurve series={[[point], [point], [point], [point]]} group="spread" width={500} height={220} />)
  assert.equal((four.match(/var\(--signal-graphic\)/g) ?? []).length, 3)
  assert.match(four, /data-run="C".*stroke-dasharray="6 4"/s)
  assert.match(four, /data-run="D".*stroke-dasharray="2 3"/s)
  assert.doesNotMatch(four, /sign-positive|sign-negative/)
})

test('compare route keeps every exact Run owner and closes gaps in the slots', () => {
  const route = { view: 'compare', id: 'p-a', projectB: 'p-b', a: 'run-a', b: 'run-b', c: 'run-c', projectC: 'p-a', d: 'run-d', projectD: 'p-c' } as const
  assert.deepEqual(parseRoute(routeHref(route).slice(1)), route)
  const legacy = { view: 'compare', id: 'p-a', projectB: 'p-b', a: 'run-a', b: 'run-b' } as const
  assert.deepEqual(parseRoute(routeHref(legacy).slice(1)), legacy)
  const slots = compareSlots('p', { a: 'x', c: 'z', projectC: 'q' })
  assert.deepEqual(slotsRoute('p', slots), { view: 'compare', id: 'p', a: 'x', b: 'z', projectB: 'q' })
})

const H = (c: string) => c.repeat(64)
const windows = { train: { start: '2024-01-02', end: '2024-05-30' }, validation: { start: '2024-05-31', end: '2024-07-19' }, test: { start: '2024-07-22', end: '2024-09-09' } }
const fullProtocol = {
  objectKind: 'factor', lane: 'Factor', study: { id: 'ohlcv-factor-quality', hash: H('a'), judgeHash: H('b'), programHash: H('c'), dependenciesHash: H('d') },
  datasetId: 'demo', datasetHash: 'sha256:' + H('e'), splitWindows: windows,
  horizon: { primaryForwardBars: 1, diagnosticForwardBars: [1, 5] }, costModel: null, objective: { direction: 'maximize', metric: 'validation_mean_ic', minimumImprovement: 0.01 },
}
const factRun = { ...row, sourceHash: H('f'), testAuditVisible: true, protocol: fullProtocol } as HistoryRun

test('protocol fact formatter: short hashes, readable split windows, horizon and objective in both locales', () => {
  assert.equal(shortHash(H('a')), 'aaaaaaaa')
  assert.equal(shortHash('sha256:' + H('e')), 'eeeeeeee')
  assert.equal(shortHash(null), '—')
  assert.equal(splitWindowsText(windows, true), 'Train 2024-01-02 → 2024-05-30 · Validation 2024-05-31 → 2024-07-19 · Test 2024-07-22 → 2024-09-09')
  const c = set([factRun, { ...factRun, id: 'run-b', sourceHash: H('0') }])
  const rows = Object.fromEntries(protocolFactRows(c).map(r => [r.key, r]))
  assert.equal(rows['study.id'].values[0].text, 'ohlcv-factor-quality')
  assert.equal(rows['study.hash'].values[0].text, 'aaaaaaaa')
  assert.equal(rows['study.hash'].values[0].full, H('a'))
  assert.equal(rows.datasetHash.values[0].full, 'sha256:' + H('e'))
  assert.equal(rows.horizon.values[0].text, '1 bars primary · diagnostic 5')
  assert.equal(rows.costModel.values[0].text, 'None (Factor measurement)')
  assert.equal(rows.objective.values[0].text, 'Maximize validation_mean_ic · minimum improvement 0.01')
  assert.equal(rows.sourceHash.state, 'Intended change')
  assert.ok(protocolFactRows(c).filter(r => r.key !== 'sourceHash').every(r => r.state === 'Same'))
  const html = renderToStaticMarkup(<ProtocolFacts comparison={c} />)
  assert.match(html, /title="aaaaaaaaaaaaaaaa/)
  assert.match(html, />aaaaaaaa</)
  assert.doesNotMatch(html, /<pre/)
  assert.doesNotMatch(html, /cmp-different/)
  assert.equal((html.match(/Copy hash/g) ?? []).length, 12)
  const three = renderToStaticMarkup(<ProtocolFacts comparison={set([factRun, factRun, factRun])} />)
  assert.equal((three.match(/Copy hash/g) ?? []).length, 18)
  assert.match(three, /<th>Subject \(C\)<\/th>/)
  setLanguage('zh')
  assert.equal(splitWindowsText(windows, true), '训练 2024-01-02 → 2024-05-30 · 验证 2024-05-31 → 2024-07-19 · 测试 2024-07-22 → 2024-09-09')
  assert.match(renderToStaticMarkup(<ProtocolFacts comparison={c} />), /研究标识.*复制哈希/s)
  setLanguage('en')
})

test('hidden test split never discloses its window, in rows, hover or expanded values', () => {
  const hiddenC = { ...factRun, id: 'run-c', testAuditVisible: false, protocol: { ...fullProtocol, splitWindows: { ...windows, test: { start: '2024-07-23', end: '2024-09-10' } } } } as HistoryRun
  const hiddenA = { ...factRun, testAuditVisible: false }
  const c = set([hiddenA, { ...hiddenA, id: 'run-b' }, hiddenC], { status: 'not-comparable', metrics: [], differences: [{ field: 'splitWindows', reason: 'different', values: [], runs: [2] }] })
  const html = renderToStaticMarkup(<ProtocolFacts comparison={c} initiallyOpen={['splitWindows']} />)
  assert.doesNotMatch(html, /2024-07-2[23]|2024-09-(09|10)/)
  assert.match(html, /Test Hidden/)
  assert.match(html, /Test split is hidden/)
  // A visible-diagnostic factor payload with a published audit opens the window through testGate.
  assert.match(splitWindowsText(windows, true), /2024-07-22/)
})

test('differing facts are highlighted, expandable and show every complete value', () => {
  const b = { ...factRun, id: 'run-b', protocol: { ...fullProtocol, datasetHash: H('9'), study: { ...fullProtocol.study, judgeHash: H('8') } } } as HistoryRun
  const c = set([factRun, { ...factRun, id: 'run-x' }, b], { status: 'not-comparable', metrics: [], differences: [{ field: 'study', reason: 'different', values: [], runs: [2] }, { field: 'datasetHash', reason: 'different', values: [], runs: [2] }] })
  const different = protocolFactRows(c).filter(r => r.state === 'Different').map(r => r.key)
  assert.deepEqual(different, ['study.judgeHash', 'datasetHash'])
  const closed = renderToStaticMarkup(<ProtocolFacts comparison={c} />)
  assert.equal((closed.match(/<tr class="cmp-different" data-fact/g) ?? []).length, 2)
  assert.equal((closed.match(/aria-expanded="false"/g) ?? []).length, 2)
  assert.match(closed, /data-fact="study.id"/)
  assert.doesNotMatch(closed, /class="cmp-different" data-fact="study.id"/)
  const open = renderToStaticMarkup(<ProtocolFacts comparison={c} initiallyOpen={['datasetHash']} />)
  assert.match(open, /aria-expanded="true"/)
  assert.equal((open.match(new RegExp(`<pre translate="no">sha256:${H('e')}</pre>`, 'g')) ?? []).length, 2)
  assert.ok(open.includes(`<pre translate="no">${H('9')}</pre>`))
  assert.match(open, /colSpan="5"|colspan="5"/)
})
