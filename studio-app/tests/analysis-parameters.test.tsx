import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionHttpError } from '../src/actions/client'
import { previewAction } from '../src/actions/candidateApi'
import { setLanguage } from '../src/i18n'
import { AnalysisParameters, PreviewWindow, analysisError, zeroExclusions } from '../src/pages/AnalysisParameters'
import { defaultAnalysis, intakeParams, withoutTable, type AnalysisDraft, type CreationProtocol, type StagedTable } from '../src/pages/ideaEditor'
import { previewIntake } from '../src/pages/intake/intakeApi'

const span = { start: '2023-01-03', end: '2024-12-31' }
const section = { coverage: span, matchedAssets: ['AA', 'DD'], changesInWindow: 3, observedCellsRemoved: 17 }
const table: StagedTable = { path: 'staging/cross-section-tables/dates.json', name: 'Caller history', sha256: 'd'.repeat(64), coverage: span,
  source: { name: 'Caller archive', retrievedAt: '2025-02-03' },
  universes: { index: { ...section, matchedAssetCount: 2 }, other: { ...section, matchedAssetCount: 0, matchedAssets: [], changesInWindow: 0, observedCellsRemoved: 31 } }, status: { suspended: { ...section, observedCellsRemoved: 0 }, 'limit-locked': section }, groups: { industry: section },
  exclusions: { suspended: 0, 'limit-locked': 17, 'one-price-bar': 6 }, hasListingDates: true }
const draft: AnalysisDraft = { ...defaultAnalysis, end: '2024-11-30', table: table.path, universe: 'index', coverage: 'partial', allowStatic: true,
  groups: 'industry', quantiles: 5, barsPerYear: '246.5', tail: 250, exclude: ['one-price-bar', 'limit-locked', 'newly-listed'], listedDays: 90 }

// Exercise both HTTP clients up to the server boundary, without confirming a write.
test('36: idea and wizard post unchanged defaults, scoped table discovery and the exact declared parameters', async t => {
  const requests: { actionId: string; project: string; params: object }[] = []
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } })
  t.after(() => prev ? Object.defineProperty(globalThis, 'window', prev) : Reflect.deleteProperty(globalThis, 'window'))
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/actions/preview'); assert.equal(init.method, 'POST')
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true, data: { crossSectionPreview: { tables: [table] } } })
  })
  const b = { enabled: true, token: 'test', tokenHeader: 'X-Test', catalog: '' }
  const predictionAssets = ['AA', 'BB', 'CC', 'DD']
  const idea = { dataset: 'staging/bars.json', predictionAssets }
  const wizard = { source: 'staging/bars', options: { frequency: '1d' }, name: 'Test', question: 'caller question', predictionAssets }
  const expected = { window: { end: '2024-11-30' }, horizon: 1, quantiles: 5, periodsPerYear: 246.5 }
  const crossSection = { table: table.path, universe: 'index', universeCoverage: 'partial', allowStaticUniverse: true, neutralizeGroups: 'industry',
    winsorizeTailBps: 250, exclude: ['limit-locked', 'newly-listed', 'one-price-bar'], minListedDays: 90 }
  for (const [base, send] of [
    [idea, (v: AnalysisDraft, periods: number | null, discover: boolean) => previewAction(b, 'project.intake', 'factor', intakeParams(idea.dataset, predictionAssets, v, periods, discover))],
    [wizard, (v: AnalysisDraft, periods: number | null, discover: boolean) => previewIntake(b, 'factor', wizard, v, periods, discover)],
  ] as const) {
    for (const [v, periods, discover, params] of [
      [defaultAnalysis, null, false, { ...base, horizon: 1 }],
      [{ ...defaultAnalysis, table: table.path }, null, false, { ...base, horizon: 1 }],
      [draft, 246.5, true, { ...base, ...expected }], [draft, 246.5, false, { ...base, ...expected, crossSection }],
      [withoutTable(draft), 246.5, false, { ...base, ...expected, crossSection: { exclude: ['one-price-bar'], winsorizeTailBps: 250 } }],
    ] as const) {
      await send(v, periods, discover)
      assert.deepEqual(requests.pop(), { project: 'factor', actionId: 'project.intake', params })
    }
  }
})

function render(v: AnalysisDraft, inventory?: CreationProtocol['crossSectionPreview'], countThreshold?: number) {
  return renderToStaticMarkup(<AnalysisParameters value={v} onChange={() => {}} onInspect={() => {}} inspectReason={null} inventory={inventory} countThreshold={countThreshold} />)
}
function labelled(html: string, label: string) {
  const element = html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g)?.find(e => e.includes(label))
  assert.ok(element, label); return element
}

test('36: table-free controls work before staging; each table-dependent field explains itself in both languages', () => {
  try {
    for (const lang of ['en', 'zh'] as const) {
      setLanguage(lang)
      const zh = lang === 'zh', html = render(defaultAnalysis, { tables: [], exclusions: { 'one-price-bar': 9 } })
      const missing = zh ? '请先选择已暂存的截面表' : 'Choose a staged cross-section table first'
      for (const label of zh ? ['风险警示（ST）', '涨跌停锁定（按表）', '停牌', '次新股阈值', '按截面表的分组标签'] : ['Special treatment', 'Limit-locked (caller table)', 'Suspended', 'Listing age (calendar days)', 'Demean within table groups']) {
        const control = labelled(html, label); assert.match(control, /disabled/); assert.ok(control.includes(missing))
      }
      assert.doesNotMatch(labelled(html, zh ? '逐期缩尾' : 'Winsorize each bar'), /disabled/)
      assert.doesNotMatch(labelled(html, zh ? '一字价 K 线' : 'One-price bars'), /disabled/)
      assert.match(html, /compose_table\.py --manifest staging\/table-inputs\.json --output staging\/cross-section-tables\/factor-cross-section\.json/)
      assert.match(html, /aq data table check staging\/cross-section-tables\/factor-cross-section\.json --json/)
      assert.match(html, /package-autoquant-cross-section-table/)
      for (const term of zh ? ['不提供的选项', 'Z 分数', 'MAD', '当时可得的暴露', '256', '将因子取负', '没有独立调仓周期'] : ['Not offered here', 'Z-score', 'MAD', 'point-in-time exposures', '256', 'negate the factor', 'no separate rebalance period']) assert.ok(html.includes(term), term)
    }
  } finally { setLanguage('en') }
})

test('36: zero is not unknown; both locales show Core counts and a listing-age zero applies only at its measured threshold', () => {
  const inventory = { tables: [{ ...table, exclusions: { ...table.exclusions, 'newly-listed': 0 } }], exclusions: { 'one-price-bar': 6 } }
  try {
    for (const lang of ['en', 'zh'] as const) {
      setLanguage(lang); const zh = lang === 'zh', html = render(draft, inventory, 90)
      const suspended = labelled(html, zh ? '停牌' : 'Suspended')
      assert.match(suspended, /disabled/); assert.ok(suspended.includes(zh ? '观测数为零' : 'zero removable observed cells'))
      assert.doesNotMatch(labelled(html, zh ? '涨跌停锁定' : 'Limit-locked'), /disabled/)
      assert.ok(html.includes(zh ? '可剔除的资产观测数：17' : 'Observed cells removed: 17'))
      assert.match(labelled(html, zh ? '>次新股<' : '>Newly listed<'), /disabled/)
      const next = render({ ...draft, listedDays: 180 }, inventory, 90)
      assert.doesNotMatch(labelled(next, zh ? '>次新股<' : '>Newly listed<'), /disabled/)
    }
  } finally { setLanguage('en') }
  assert.deepEqual(zeroExclusions(draft, { crossSectionPreview: inventory }, true), ['newly-listed'])
  assert.deepEqual(zeroExclusions(draft, { crossSectionPreview: { ...inventory, exclusions: { 'limit-locked': 0 } } }), ['limit-locked'])
})

test('the confirmation distinguishes requested and effective dates; refusals keep Core field identity', () => {
  try {
    for (const lang of ['en', 'zh'] as const) {
      setLanguage(lang)
      const html = renderToStaticMarkup(<PreviewWindow result={{ requestedWindow: { end: '2024-11-30' }, effectiveWindow: { start: '2023-01-03', end: '2024-11-29' } }} />)
      assert.ok(html.includes(lang === 'zh' ? '实际区间' : 'Effective window')); assert.match(html, /2024-11-30.*2024-11-29/)
      const message = analysisError(new ActionHttpError('validation', 422, 'validation.failed', 'failure', [{ code: 'intake.cross-section-static', path: 'universe/membership', message: 'caller diagnostic' }]))
      assert.ok(message.includes(lang === 'zh' ? '幸存者偏差' : 'survivorship risk')); assert.match(message, /intake\.cross-section-static · universe\/membership: caller diagnostic/)
    }
  } finally { setLanguage('en') }
})

test('confirmation lists the accepted rules and table provenance, not the CLI or staged inventory', () => {
  const show = (result: CreationProtocol) => renderToStaticMarkup(<PreviewWindow result={result} />)
  const result: CreationProtocol = { effectiveWindow: span, table, crossSection: { method: 'declared-cross-section-v1',
    universe: { name: 'index', coverage: 'partial', membership: 'changes-in-window' }, exclude: ['newly-listed', 'one-price-bar'],
    min_listed_days: 90, winsorize_tail_bps: 250, neutralize: { groups: 'industry' } } }
  const html = show(result)
  for (const text of ['index', 'Dataset holds a subset', 'Newly listed: minimum 90 calendar days', 'One-price bars (high equals low)', '2.5% per side', 'Label set: industry', 'Caller history', 'Caller archive', '2025-02-03', span.start, span.end, 'd'.repeat(12)]) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /d{13}/)
  assert.match(show({ crossSectionPreview: { tables: [table] } }), /whole dataset is used with no exclusions/)
  assert.doesNotMatch(show({ requestedWindow: { start: span.start }, effectiveWindow: span }), /whole dataset is used/)
  assert.match(show({ crossSection: { method: 'declared-cross-section-v1', winsorize_tail_bps: 100 } }), /1% per side/)
})

test('universe selection exposes its own published counts beside the picker, including zeros', () => {
  const afterPicker = (universe: string) => render({ ...draft, universe }, { tables: [table] }).split('</details>').at(-2)!.split('Membership coverage')[0]
  for (const [name, expected] of [['index', 'Matched assets: 2. Interval changes: 3. Observed cells removed: 17.'], ['other', 'Matched assets: 0. Interval changes: 0. Observed cells removed: 31.']]) assert.ok(afterPicker(name).includes(expected), name)
  assert.doesNotMatch(afterPicker(''), /Matched assets:/)
})

test('collapsed preview names the source, retrieval date, coverage and only the sections present', () => {
  const header = (t: StagedTable) => /<summary>Core table preview([\s\S]*?)<\/summary>/.exec(render(draft, { tables: [t] }))![1]
  for (const text of ['Caller history', 'Caller archive', '2025-02-03', span.start, span.end, 'Universes', 'Trading status', 'Listing dates', 'Label sets']) assert.ok(header(table).includes(text), text)
  assert.doesNotMatch(header({ ...table, universes: {}, groups: {}, hasListingDates: false }), /Universes|Listing dates|Label sets/)
})
