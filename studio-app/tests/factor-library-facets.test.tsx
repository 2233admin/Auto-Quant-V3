import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorReference, FactorSummary, ProjectSummary, WorkspaceSummary } from '../src/api'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { setLanguage } from '../src/i18n'
import { FactorLibrary } from '../src/library/FactorLibrary'
import { assetClassLabel, assetClassOf, assetClassOptions, factorSearchText, indexFactors, matchesSearch, MIXED_CLASSES, NO_SELECTION, selectFactors, UNDECLARED_CLASS } from '../src/library/factorFacets'
import { facetRows } from '../src/library/libraryView'
import { syntheticFactors, syntheticWorkspace } from './libraryFixture'

function withWindow<T>(render: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' }, addEventListener() {}, removeEventListener() {} } })
  try { return render() } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
}
function withLayout<T>(layout: 'list' | 'cards', render: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key === 'aq-studio-factor-layout' ? layout : null, setItem() {} } })
  try { return render() } finally { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage') }
}
const library = (workspace: WorkspaceSummary, layout: 'list' | 'cards' = 'list') => withLayout(layout, () => withWindow(() => renderToStaticMarkup(
  <ActionsProvider workspace={workspace} routeKey="factors" go={() => {}} refresh={() => {}}><FactorLibrary workspace={workspace} go={() => undefined} /></ActionsProvider>,
)))

/** A bound research request shaped like `request_for` in `autoquant/studio_ideas.py`. */
const request = (assets: [string, string | null][], prediction: string[] | null, extra: Record<string, unknown> = {}) => ({
  title: 'Request title', question: 'q', decisionContext: 'Test whether the authored Factor ranks forward returns; no trading decision.',
  constraints: ['Factor research only. No trading authority.'], hypotheses: ['Short-term reversal in liquid names'],
  assets: assets.map(([symbol, assetClass]) => ({ symbol, assetClass, venue: null })),
  horizonPolicy: { primaryForwardBars: 1 }, ...(prediction ? { factorPolicy: { claim: 'decision-signal', knownStyle: null, predictionAssets: prediction } } : {}),
  ...extra,
}) as unknown as FactorSummary['request']
const withRequest = (p: ProjectSummary, r: unknown) => { p.library!.factor!.request = r as FactorSummary['request']; return p }

/** Five factors: two equity, one crypto, one mixed, one with no bound request. */
function declaredFactors() {
  const [a, b, c, d, e] = syntheticFactors(5)
  withRequest(a, request([['AAPL', 'equity'], ['MSFT', 'equity'], ['SPY', 'fund']], ['AAPL', 'MSFT']))
  withRequest(b, request([['7203.T', 'equity']], null))
  withRequest(c, request([['BTC-USD', 'crypto'], ['ETH-USD', 'crypto']], ['BTC-USD', 'ETH-USD']))
  withRequest(d, request([['ES', 'future'], ['EURUSD', 'forex']], ['ES', 'EURUSD']))
  withRequest(e, null)
  for (const [i, [p, verdict]] of ([[a, 'Supported'], [b, 'Inconclusive'], [c, 'Supported'], [d, 'Not tested'], [e, 'Not tested']] as const).entries()) {
    const f = p.library!.factor!
    f.verdict = verdict
    const tested = verdict !== 'Not tested'
    f.validation = tested ? { meanRankIc: 0.01 * (i + 1), hacTStatistic: 1 + i } : null
    f.points = tested ? [{ split: 'train', value: 1 }, { split: 'train', value: 1 + 0.01 * i }, { split: 'validation', value: 1.02 + 0.01 * i }] : []
  }
  return [a, b, c, d, e]
}

test('asset class comes from the declared prediction population, never from names', () => {
  const [a, b, c, d, e] = declaredFactors()
  // The fund context asset SPY sits outside the prediction population, so it does not make the factor mixed.
  assert.deepEqual([a, b, c, d, e].map(assetClassOf), ['equity', 'equity', 'crypto', MIXED_CLASSES, UNDECLARED_CLASS])
  assert.equal(assetClassOf(withRequest(syntheticFactors(1)[0], request([['AAPL', 'equity'], ['SPY', 'fund']], null))), MIXED_CLASSES)
  // Malformed or partial requests stay undeclared instead of guessing.
  for (const bad of [{ assets: 'AAPL' }, { assets: [{ symbol: 1, assetClass: 'equity' }] }, { assets: [{ symbol: 'AAPL' }] }, { assets: [{ symbol: 'AAPL', assetClass: '  ' }] }, 'request']) {
    assert.equal(assetClassOf(withRequest(syntheticFactors(1)[0], bad)), UNDECLARED_CLASS, JSON.stringify(bad))
  }
  // A Project named like an equity factor with no request is still undeclared.
  const named = syntheticFactors(1)[0]
  named.name = 'equity momentum AAPL'
  assert.equal(assetClassOf(named), UNDECLARED_CLASS)
  // A factor summary without any `request` key (older payloads) is undeclared too.
  assert.equal(assetClassOf({ id: 'f', name: 'F', library: { factor: { verdict: 'Supported' }, strategy: null } } as unknown as ProjectSummary), UNDECLARED_CLASS)
})

test('a population that only partly declares its class is undeclared, not the class of the declared part', () => {
  const partly = (extra: Record<string, unknown> = {}) => assetClassOf(withRequest(syntheticFactors(1)[0], { assets: [{ symbol: 'AAA', assetClass: 'equity' }, { symbol: 'BTC' }], ...extra }))
  assert.equal(partly(), UNDECLARED_CLASS)
  assert.equal(partly({ factorPolicy: { predictionAssets: ['AAA', 'BTC'] } }), UNDECLARED_CLASS)
  // A prediction asset the request never lists has no declared class either.
  assert.equal(partly({ factorPolicy: { predictionAssets: ['AAA', 'ZZZ'] } }), UNDECLARED_CLASS)
  // The undeclared asset is context outside the prediction population: the population's class still resolves.
  assert.equal(partly({ factorPolicy: { predictionAssets: ['AAA'] } }), 'equity')
  const text = factorSearchText(withRequest(syntheticFactors(1)[0], { assets: [{ symbol: 'AAA', assetClass: 'equity' }, { symbol: 'BTC' }] }))
  assert.ok(!matchesSearch(text, 'equity') && !matchesSearch(text, '股票'))
})

test('asset-class labels never resolve inherited object keys', () => {
  for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(assetClassLabel(value, 'en'), value)
    assert.equal(assetClassLabel(value, 'zh'), value)
  }
  const odd = withRequest(syntheticFactors(1)[0], request([['X', 'constructor']], null))
  const html = library(syntheticWorkspace([odd, ...declaredFactors()]))
  assert.match(html, /aria-pressed="false">constructor<span>1<\/span>/)
})

test('asset-class tabs follow Core order, keep unknown published values and vanish when nothing is declared', () => {
  const rows = declaredFactors()
  assert.deepEqual(assetClassOptions([...rows].reverse()), ['All', 'equity', 'crypto', MIXED_CLASSES, UNDECLARED_CLASS])
  const odd = withRequest(syntheticFactors(1)[0], request([['GC', 'commodity']], null))
  assert.deepEqual(assetClassOptions([odd, rows[0]]), ['All', 'equity', 'commodity'])
  assert.equal(assetClassLabel('commodity', 'zh'), 'commodity')
  assert.deepEqual(assetClassOptions(syntheticFactors(6)), [])
  assert.deepEqual(assetClassOptions([]), [])
  assert.deepEqual(['equity', 'future', MIXED_CLASSES, UNDECLARED_CLASS, 'All'].map(c => assetClassLabel(c, 'en')), ['Equity', 'Futures', 'Mixed', 'Undeclared', 'All'])
  assert.deepEqual(['equity', 'future', MIXED_CLASSES, UNDECLARED_CLASS, 'All'].map(c => assetClassLabel(c, 'zh')), ['股票', '期货', '多类别', '未声明', '全部'])
})

test('search covers id, expression, notes, assets and asset class, but not template boilerplate', () => {
  const [a, , , , e] = declaredFactors()
  a.description = 'Overnight gap reversal note'
  const text = factorSearchText(a)
  for (const query of ['synthetic-factor-001', 'MOMENTUM-001', 'delay(close, 2)', 'Synthetic factor 1', 'overnight gap', 'short-term reversal', 'request title', 'aapl', 'spy', 'equity', 'Equity', '股票']) {
    assert.ok(matchesSearch(text, query), query)
  }
  for (const query of ['no trading authority', 'decision', 'crypto', 'synthetic-factor-002']) assert.ok(!matchesSearch(text, query), query)
  // Fields are separate: a query spanning the end of one field and the start of the next does not match.
  assert.ok(!matchesSearch(text, 'momentum-001 synthetic'))
  assert.ok(matchesSearch(text, '   ') && matchesSearch(text, ''))
  // A factor without a request is still searchable by its own fields and never by an asset class.
  assert.ok(matchesSearch(factorSearchText(e), e.id))
  assert.ok(!matchesSearch(factorSearchText(e), 'undeclared'))
  // Minimal payloads used elsewhere (no description, studies or request) do not throw.
  assert.equal(factorSearchText({ id: 'f', name: 'F', library: { factor: { question: '', expression: '' }, strategy: null } } as unknown as ProjectSummary), 'f\nf')
})

test('facets: each tab counts what selecting it would show; shown rows pass every facet', () => {
  const rows = [{ v: 'S', c: 'eq' }, { v: 'S', c: 'cr' }, { v: 'I', c: 'eq' }, { v: 'I', c: 'eq' }]
  const facets = (verdict: string, asset: string) => facetRows(rows, [
    { options: ['All', 'S', 'I'], selected: verdict, of: r => r.v },
    { options: ['All', 'eq', 'cr'], selected: asset, of: r => r.c },
  ])
  assert.deepEqual(facets('All', 'All').counts, [{ All: 4, S: 2, I: 2 }, { All: 4, eq: 3, cr: 1 }])
  const equity = facets('All', 'eq')
  assert.equal(equity.shown.length, 3)
  assert.deepEqual(equity.counts, [{ All: 3, S: 1, I: 2 }, { All: 4, eq: 3, cr: 1 }])
  const both = facets('S', 'eq')
  assert.deepEqual(both.shown, [rows[0]])
  assert.deepEqual(both.counts, [{ All: 3, S: 1, I: 2 }, { All: 2, eq: 1, cr: 1 }])
  // A facet with no options (no declared asset class) filters nothing.
  assert.equal(facetRows(rows, [{ options: [], selected: 'All', of: r => r.c }]).shown.length, 4)
})

test('the page selection: the asset-class tab narrows rows and verdict counts, and Reset state is reported', () => {
  const index = indexFactors(declaredFactors())
  const all = selectFactors(index, NO_SELECTION)
  assert.equal(all.shown.length, 5)
  assert.equal(all.filtered, false)
  assert.deepEqual(all.classCounts, { All: 5, equity: 2, crypto: 1, [MIXED_CLASSES]: 1, [UNDECLARED_CLASS]: 1 })
  const equity = selectFactors(index, { ...NO_SELECTION, assetClass: 'equity' })
  assert.deepEqual(equity.shown.map(p => p.id), ['synthetic-factor-001', 'synthetic-factor-002'])
  assert.equal(equity.assetClass, 'equity')
  assert.equal(equity.filtered, true)
  assert.deepEqual(equity.verdictCounts, { All: 2, Supported: 1, Inconclusive: 1, 'Not tested': 0, 'Could not be tested': 0 })
  // The asset-class counts ignore their own tab but follow the verdict tab.
  assert.deepEqual(selectFactors(index, { ...NO_SELECTION, verdict: 'Supported' }).classCounts, { All: 2, equity: 1, crypto: 1, [MIXED_CLASSES]: 0, [UNDECLARED_CLASS]: 0 })
  assert.equal(selectFactors(index, { ...NO_SELECTION, query: 'btc-usd' }).shown.length, 1)
  assert.equal(selectFactors(index, { ...NO_SELECTION, split: 'No validation data' }).filtered, true)
})

test('a selected asset class whose tab vanished on refresh stops filtering instead of hiding every row', () => {
  const rows = declaredFactors()
  // The workspace refreshed and the only crypto factor is gone: Crypto is no longer a tab.
  const refreshed = indexFactors(rows.filter(p => assetClassOf(p) !== 'crypto'))
  assert.ok(!refreshed.classOptions.includes('crypto'))
  const stale = selectFactors(refreshed, { ...NO_SELECTION, assetClass: 'crypto' })
  assert.equal(stale.assetClass, 'All')
  assert.equal(stale.shown.length, 4)
  assert.equal(stale.filtered, false)
  assert.equal(stale.verdictCounts.All, 4)
  // No factor declares a class any more, so there are no asset-class tabs and nothing filters on one.
  const undeclared = selectFactors(indexFactors(syntheticFactors(3)), { ...NO_SELECTION, assetClass: 'crypto' })
  assert.deepEqual([undeclared.shown.length, undeclared.assetClass, undeclared.filtered], [3, 'All', false])
})

test('the library shows asset-class tabs with counts only when classes are declared, in English and Chinese', () => {
  const declared = syntheticWorkspace(declaredFactors())
  const html = library(declared)
  assert.match(html, /aria-label="Asset class filter"/)
  for (const [label, count] of [['All', 5], ['Equity', 2], ['Crypto', 1], ['Mixed', 1], ['Undeclared', 1]] as const) {
    assert.match(html, new RegExp(`aria-pressed="(true|false)">${label}<span>${count}</span>`), label)
  }
  assert.doesNotMatch(html, />Fund<span>/)
  // The verdict tabs stay, with their own counts.
  assert.match(html, /aria-label="Verdict filter"/)
  assert.match(html, />Supported<span>2<\/span>/)
  setLanguage('zh')
  try {
    const zh = library(declared)
    assert.match(zh, /aria-label="资产类别筛选"/)
    assert.match(zh, />股票<span>2<\/span>/)
    assert.match(zh, />加密资产<span>1<\/span>/)
  } finally { setLanguage('en') }
  assert.doesNotMatch(library(syntheticWorkspace(syntheticFactors(8))), /Asset class filter/)
})

test('search placeholder names what it covers, and the sort keeps its direction toggle', () => {
  const workspace = syntheticWorkspace(declaredFactors())
  const en = library(workspace)
  assert.match(en, /placeholder="Search name, id, expression, notes or assets"/)
  assert.match(en, /title="Matches name, Project id, question, expression, description, hypotheses, declared and prediction assets, asset class and dataset id\."/)
  assert.match(en, /<select aria-label="Sort factors by">[\s\S]*?<\/select><button type="button" class="abtn abtn--quiet">Descending ↓<\/button>/)
  setLanguage('zh')
  try {
    const zh = library(workspace)
    assert.match(zh, /placeholder="搜索名称、ID、表达式、备注或资产"/)
    assert.match(zh, /title="匹配名称、项目 ID、问题、表达式、描述、假设、声明资产与预测资产、资产类别以及数据集 ID。"/)
    assert.match(zh, />降序 ↓<\/button>/)
  } finally { setLanguage('en') }
})

test('with only research references, the search copy names the reference fields it matches', () => {
  const reference: FactorReference = { id: 'gap-ref', name: 'Gap reference', formula: 'rank(open / delay(close, 1))', direction: 'higher', source: 'https://example.test/ref', evidence: 'No verified history.' }
  const desk = { ...syntheticFactors(1)[0], id: 'reference-desk', name: 'Reference desk', library: { factor: null, strategy: null, factorReferences: { factors: [reference], invalid: false } } }
  const html = library(syntheticWorkspace([desk]))
  assert.match(html, /placeholder="Search name, formula, notes or tags"/)
  assert.match(html, /title="Matches reference name and id, Project name, formula, meaning, usage, evidence, market, tags and strategy uses\."/)
  assert.doesNotMatch(html, /Project id|hypotheses|asset class/)
  setLanguage('zh')
  try {
    const zh = library(syntheticWorkspace([desk]))
    assert.match(zh, /placeholder="搜索名称、公式、说明或标签"/)
    assert.match(zh, /title="匹配参考名称与 ID、项目名称、公式、含义、用法、证据、市场、标签及使用它的策略。"/)
  } finally { setLanguage('en') }
  // Formal factors present: the factor search copy is shown.
  assert.match(library(syntheticWorkspace([desk, ...declaredFactors()])), /placeholder="Search name, id, expression, notes or assets"/)
})

const cardsOf = (html: string) => [...html.matchAll(/<li class="factor-card">([\s\S]*?)<\/li>/g)].map(m => m[1])
const curves = (html: string) => [...html.matchAll(/<polyline[^>]*points="([^"]+)"/g)].map(m => m[1]).sort()

test('cards draw the list row curve, the latest Run per-bar line and the update time', () => {
  const rows = declaredFactors()
  const tested = rows[0].library!.factor!
  tested.validation = { meanRankIc: 0.0412, hacTStatistic: 2.31, rankIcir: 0.41234, rankHitRate: 0.58345 } as FactorSummary['validation']
  tested.updatedAt = '2026-10-05T03:00:00Z'
  const blocked = rows[2].library!.factor!
  blocked.verdict = 'Could not be tested'
  blocked.validation = { meanRankIc: 9.876, hacTStatistic: 98.7, rankIcir: 98.76, rankHitRate: 0.9876 } as FactorSummary['validation']
  const workspace = syntheticWorkspace(rows)
  const list = library(workspace)
  const cards = library(workspace, 'cards')
  // Same curves, drawn from the same permitted points, in both views.
  assert.ok(curves(list).length >= 2)
  assert.deepEqual(curves(cards), curves(list))
  const byName = (name: string) => cardsOf(cards).find(card => card.includes(`>${name}</a></h3>`)) ?? ''
  const card = byName(rows[0].name)
  assert.match(card, /<svg class="library-spark"[^>]*aria-label="Latest Run long-short cumulative curve, permitted splits only"/)
  assert.match(card, /class="factor-card-kind">Equity</)
  // One metric line: the headline figure, its t statistic and the trial count, each with its definition.
  assert.match(card, /<p class="factor-card-line"><span>Validation rank IC<\/span>/)
  assert.match(card, /HAC t <span class="mono">2\.3<\/span> · Trials <span class="mono">/)
  for (const id of ['meanRankIc', 'hacT', 'trialsCounted']) assert.match(card, new RegExp(`data-metric="${id}"`))
  assert.doesNotMatch(card, /factor-card-metrics|Hit rate/)
  // The whole card opens the Factor; the footer names the source kind.
  assert.match(card, /<a class="factor-card-link" href="[^"]*view=factor[^"]*" aria-label="Factor analysis · /)
  assert.match(card, /class="factor-card-source">(Python|Expression)</)
  assert.match(card, /Last updated · 2026-10-05 03:00/)
  assert.doesNotMatch(card, /annuali[sz]ed|年化/i)
  // Untested and untestable factors draw no curve and no latest-Run line; hidden values never render.
  for (const name of [rows[2].name, rows[3].name]) {
    const other = byName(name)
    assert.doesNotMatch(other, /No curve|<svg class="library-spark"/)
  }
  assert.doesNotMatch(cards, /9\.876|98\.7|0\.988/)
  // A factor without a declared class carries no asset-class tag.
  assert.doesNotMatch(byName(rows[4].name), /factor-card-kind/)
  setLanguage('zh')
  try {
    const zh = cardsOf(library(workspace, 'cards')).find(c => c.includes(`>${rows[0].name}</a></h3>`)) ?? ''
    assert.match(zh, /<p class="factor-card-line"><span>验证集秩 IC<\/span>/)
    assert.match(zh, /class="factor-card-kind">股票</)
  } finally { setLanguage('en') }
})

test('cards and list rows show the published bar frequency, and cards the per-bar validation spread mean', () => {
  const rows = declaredFactors()
  const tested = rows[0].library!.factor!
  tested.dataset = { id: 'us-equity-daily', version: 'v3', frequency: '1d' }
  tested.validationSpread = { meanPerBar: 0.000412, sharpePerBar: 0.0871, observations: 120 }
  // A published dataset without a bar frequency shows no frequency tag; a spread without a mean shows no spread line.
  rows[1].library!.factor!.dataset = { id: 'jp-equity', version: null, frequency: null }
  rows[1].library!.factor!.validationSpread = { meanPerBar: null, sharpePerBar: null, observations: 0 }
  // An untestable factor never shows its spread, even when one is present in the payload.
  const blocked = rows[2].library!.factor!
  blocked.verdict = 'Could not be tested'
  blocked.dataset = { id: 'crypto-hourly', version: 'v1', frequency: '1h' }
  blocked.validationSpread = { meanPerBar: 0.0987, sharpePerBar: 9.87, observations: 99 }
  const workspace = syntheticWorkspace(rows)
  const card = (html: string, name: string) => cardsOf(html).find(c => c.includes(`>${name}</a></h3>`)) ?? ''
  const cards = library(workspace, 'cards')
  const first = card(cards, rows[0].name)
  assert.match(first, /class="factor-card-kind">Equity<\/span><span class="factor-card-kind" data-tag="frequency" title="Bar frequency of the latest Run dataset · us-equity-daily@v3" translate="no">1d<\/span>/)
  assert.match(first, /Long-short mean per bar <span class="mono">\+0\.041%<\/span>/)
  assert.match(first, /data-metric="spreadMeanPerBar"/)
  // Per bar only: the Sharpe and observation count are not shown and nothing is annualised.
  assert.doesNotMatch(first, /0\.0871|0\.087|annuali[sz]ed|年化/i)
  const second = card(cards, rows[1].name)
  assert.doesNotMatch(second, /data-tag="frequency"|Long-short mean/)
  const third = card(cards, rows[2].name)
  assert.match(third, /data-tag="frequency"[^>]*>1h</)
  assert.doesNotMatch(third, /Long-short mean|9\.870%|spreadMeanPerBar/)
  // Factors without a dataset or spread (older Cores) show neither.
  for (const name of [rows[3].name, rows[4].name]) assert.doesNotMatch(card(cards, name), /data-tag="frequency"|Long-short mean/)
  // The list row carries the same tags on its split line.
  const list = library(workspace)
  assert.match(list, /aria-label="momentum-001"><th scope="row" class="library-name"><a [^>]*>momentum-001<\/a><span class="library-sub"><span class="development-tag">development<\/span> · validation<span class="factor-card-kind">Equity<\/span><span class="factor-card-kind" data-tag="frequency"[^>]*>1d<\/span><\/span>/)
  // Search matches the published dataset id, never the frequency or a name-derived guess.
  assert.ok(matchesSearch(factorSearchText(rows[0]), 'US-EQUITY-DAILY'))
  assert.ok(!matchesSearch(factorSearchText(rows[0]), '1d'))
  assert.deepEqual(selectFactors(indexFactors(rows), { ...NO_SELECTION, query: 'crypto-hourly' }).shown.map(p => p.id), [rows[2].id])
  setLanguage('zh')
  try {
    const zh = card(library(workspace, 'cards'), rows[0].name)
    assert.match(zh, /title="最新运行数据集的K线周期 · us-equity-daily@v3"/)
    assert.match(zh, /多空每K线均值 <span class="mono">\+0\.041%<\/span>/)
  } finally { setLanguage('en') }
})
