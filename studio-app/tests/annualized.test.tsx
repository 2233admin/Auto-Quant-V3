import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics, FactorSpreadSplit } from '../src/api'
import { setLanguage } from '../src/i18n'
import { BarsPerYearField, parseBarsPerYear, PERIODS_PER_YEAR_MAXIMUM, PERIODS_PER_YEAR_MINIMUM } from '../src/pages/BarsPerYearField'
import { FactorHero, spreadGroups } from '../src/pages/GroupReturn'
import { TearGroupStats } from '../src/pages/TearGroupStats'
import { declareBarsPerYear, tearDerived, tearStudy } from './tearSheetFixture'

const rowsOf = (html: string) => [...html.matchAll(/<tr data-row="([a-z0-9]+)">([\s\S]*?)<\/tr>/g)].map(m => ({ key: m[1], cells: [...m[2].matchAll(/<td class="r"[^>]*>([^<]*)<\/td>/g)].map(c => c[1]) }))
const headers = (html: string) => [...html.matchAll(/<th scope="col" class="r">([^<]*)/g)].map(m => m[1].trim())
const ANNUALIZED_IDS = ['tearAnnualizedReturn', 'tearAnnualizedVolatility', 'tearAnnualizedSharpe', 'tearAnnualizedExcess', 'tearAnnualizedTrackingError', 'tearAnnualizedInformationRatio']

test('the group statistics table is unchanged when the Study declares no bars per year', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<TearGroupStats derived={tearDerived()} scope="Validation" />)
  assert.equal(headers(html).length, 13)
  for (const id of ANNUALIZED_IDS) assert.ok(!html.includes(`data-metric="${id}"`), id)
  assert.match(html, /<caption class="small muted">Per bar, not annualized\. Diagnostic only;/)
  // An explicit null from a Core that knows the field reads the same as an older Core that omits it.
  const nulled = tearDerived()
  nulled.periodsPerYear = null
  assert.equal(renderToStaticMarkup(<TearGroupStats derived={nulled} scope="Validation" />), html)
})

test('declared bars per year adds annualized columns after the per-bar ones and a caption naming the number', () => {
  setLanguage('en')
  const derived = declareBarsPerYear(tearStudy()).tearSheet!.splits!.validation!.derived!
  const html = renderToStaticMarkup(<TearGroupStats derived={derived} scope="Validation" />)
  assert.deepEqual(headers(html), [
    'Mean per bar', 'Volatility per bar', 'Sharpe per bar', 'Annualized return', 'Annualized volatility', 'Annualized Sharpe',
    'HAC t', 'Hit rate', 'Monthly hit rate', 'Total return', 'Max drawdown', 'Mean excess over universe',
    'Excess volatility per bar', 'Information ratio per bar', 'Annualized excess', 'Annualized tracking error', 'Annualized information ratio',
    'Excess max drawdown', 'Mean turnover',
  ])
  for (const id of ANNUALIZED_IDS) assert.ok(html.includes(`data-metric="${id}"`), id)
  const rows = rowsOf(html)
  assert.deepEqual(rows.map(r => r.key), ['q1', 'q2', 'q3', 'q4', 'q5', 'universe', 'gross'])
  // Published values shown as they are: the per-bar cells keep their place and the annualized ones follow them.
  assert.deepEqual(rows[4].cells.slice(0, 6), ['1.230%', '—', '—', '31.41%', '27.18%', '1.16'])
  assert.deepEqual(rows[4].cells.slice(14, 17), ['4.21%', '11.23%', '0.37'])
  // A published null inside a group's annualized excess is the dash; the universe and spread rows have no excess cells.
  assert.deepEqual(rows[0].cells.slice(14, 17), ['4.21%', '—', '—'])
  assert.deepEqual(rows[5].cells.slice(14, 17), ['', '', ''])
  assert.deepEqual(rows[6].cells.slice(3, 6), ['31.41%', '27.18%', '1.16'])
  assert.match(html, /Per-bar columns are per bar; annualized columns use the Study&#x27;s declared 8760 bars per year\./)
  assert.doesNotMatch(html, /<caption class="small muted">Per bar, not annualized\./)
  // A declared Study with a non-return outcome publishes null blocks: the columns stay, with dashes.
  for (const block of [derived.universe, ...derived.groups]) block.annualized = null
  const levels = rowsOf(renderToStaticMarkup(<TearGroupStats derived={derived} scope="Validation" />))
  assert.deepEqual(levels[0].cells.slice(3, 6), ['—', '—', '—'])
})

test('the declared table reads in Chinese', () => {
  setLanguage('zh')
  try {
    const study = tearStudy()
    study.tearSheet!.primaryHorizon = 3
    const derived = declareBarsPerYear(study, 252).tearSheet!.splits!.validation!.derived!
    const html = renderToStaticMarkup(<TearGroupStats derived={derived} scope="验证集" />)
    for (const label of ['年化收益', '年化波动率', '年化夏普', '年化超额', '年化跟踪误差', '年化信息比率']) assert.ok(html.includes(label), label)
    assert.match(html, /年化各列使用 Study 声明的每年 252 根 K 线/)
    assert.match(html, /研究声明每年 P = 252 根 K 线；主预测期限 h = 3 根 K 线/)
    assert.doesNotMatch(html, /per-bar equal-name group outcome|the Study declares P/)
    const plain = tearDerived()
    const plainHtml = renderToStaticMarkup(<TearGroupStats derived={plain} scope="验证集" />)
    assert.match(plainHtml, /除非另有说明，均未扣除成本，不年化/)
    assert.doesNotMatch(plainHtml, /per-bar equal-name group outcome|研究声明每年 P/)
    plain.basis = 'A different Core methodology.'
    assert.match(renderToStaticMarkup(<TearGroupStats derived={plain} scope="验证集" />), /A different Core methodology\./)
  } finally { setLanguage('en') }
})

const spread = (extra: Partial<FactorSpreadSplit> = {}): FactorSpreadSplit[] => [
  { split: 'validation', totalReturn: 0.2, maximumDrawdown: -0.1, sharpePerBar: 0.05, hitRate: 0.6, meanPerBar: 0.001, observations: 300, annualizedReturn: null, annualizedVolatility: null, annualizedSharpe: null, ...extra },
]
function heroStudy(splits: FactorSpreadSplit[], periodsPerYear: number | null): FactorDiagnostics {
  return {
    run: { id: 'run-one' },
    protocol: { primaryHorizon: 1, testRole: 'sealed', semantics: {}, splits: { splits: {} } },
    summary: { validation: {} },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C'] },
    quantileEvidence: { status: 'available' },
    quantilePath: { cumulative: { horizon: 1, totalRows: 2, points: [
      { timestamp: '2024-02-01', split: 'validation', high: 1.2, middle: 1.1, low: 0.9, spread: 1.3 },
      { timestamp: '2024-02-02', split: 'validation', high: 1.3, middle: 1.1, low: 0.8, spread: 1.5 },
    ] } },
    spreadSummary: { status: 'available', horizon: 1, basis: 'Gross per-bar spread.', reasonCode: null, periodsPerYear, splits },
  } as unknown as FactorDiagnostics
}
const chips = (html: string) => [...html.matchAll(/<div class="wb-stat"[^>]*><dt>([^<]*)[\s\S]*?<dd[^>]*>([\s\S]*?)<\/dd>/g)].map(m => [m[1].trim(), m[2].replace(/<[^>]+>/g, '')])

test('long-short headline and tiles add annualized return and Sharpe only when Core publishes them', () => {
  setLanguage('en')
  const plain = renderToStaticMarkup(<FactorHero study={heroStudy(spread(), null)} />)
  assert.deepEqual(chips(plain).map(c => c[0]), ['Total return', 'Max drawdown'])
  assert.deepEqual(spreadGroups(heroStudy(spread(), null), false)[0].tiles.map(t => t.metric), ['spreadTotalReturn', 'spreadMaxDrawdown', 'spreadSharpePerBar', 'spreadHitRate', 'spreadMeanPerBar', 'spreadObservations'])
  const older = spread()
  for (const key of ['annualizedReturn', 'annualizedVolatility', 'annualizedSharpe'] as const) delete older[0][key]
  assert.equal(spreadGroups(heroStudy(older, null), false)[0].tiles.length, 6)

  const declared = heroStudy(spread({ annualizedReturn: 0.252, annualizedVolatility: 0.1, annualizedSharpe: 2.52 }), 252)
  const html = renderToStaticMarkup(<FactorHero study={declared} />)
  assert.deepEqual(chips(html), [['Total return', '+20.0%'], ['Max drawdown', '−10.0%'], ['Annualized return', '+25.2%'], ['Annualized Sharpe', '2.52']])
  const group = spreadGroups(declared, false)[0]
  assert.deepEqual(group.tiles.map(t => t.metric), ['spreadTotalReturn', 'spreadMaxDrawdown', 'spreadSharpePerBar', 'spreadAnnualizedReturn', 'spreadAnnualizedSharpe', 'spreadHitRate', 'spreadMeanPerBar', 'spreadObservations'])
  assert.deepEqual(group.tiles.slice(3, 5).map(t => t.value), ['+25.2%', '2.52'])
  assert.match(renderToStaticMarkup(<>{group.info}</>), /annualized figures use the Study&#x27;s declared 252 bars per year/)
  assert.match(renderToStaticMarkup(<>{spreadGroups(heroStudy(spread(), null), false)[0].info}</>), /per-bar not annualised/)
})

test('long-short drawdown has the same unsigned zero, negative sign and missing value in headline and tiles', () => {
  setLanguage('en')
  for (const [maximumDrawdown, expected] of [[0, '0.0%'], [-0, '0.0%'], [-0.0001, '0.0%'], [-0.1, '−10.0%'], [null, '—']] as const) {
    const study = heroStudy(spread({ maximumDrawdown }), null)
    assert.equal(chips(renderToStaticMarkup(<FactorHero study={study} />)).find(([label]) => label === 'Max drawdown')?.[1], expected)
    assert.equal(spreadGroups(study, false)[0].tiles.find(t => t.metric === 'spreadMaxDrawdown')?.value, expected)
  }
})

test('bars per year accepts empty or Core bounds; empty declares nothing', () => {
  assert.equal(PERIODS_PER_YEAR_MINIMUM, 1)
  assert.equal(PERIODS_PER_YEAR_MAXIMUM, 525600)
  for (const text of ['', '   ']) assert.deepEqual(parseBarsPerYear(text), { ok: true, value: null })
  for (const [text, value] of [['1', 1], ['8760', 8760], [' 365 ', 365], ['252.5', 252.5], ['525600', 525600]] as const) {
    assert.deepEqual(parseBarsPerYear(text), { ok: true, value })
  }
  for (const text of ['0', '0.5', '525601', '-252', '1e3', 'NaN', 'Infinity', 'daily', '252,5', '.5']) {
    assert.equal(parseBarsPerYear(text).ok, false, text)
  }
})

test('the bars-per-year field explains who owns the number, in English and Chinese', () => {
  setLanguage('en')
  const empty = renderToStaticMarkup(<BarsPerYearField value="" onChange={() => {}} />)
  assert.match(empty, /Bars per year \(optional\)/)
  assert.match(empty, /Your declaration of how many bars of this dataset&#x27;s bar interval make one year; Core never infers it from the data\./)
  assert.match(empty, /only adds annualized figures, which are diagnostics and never change the verdict\./)
  assert.match(empty, /A 24\/7 hourly series has 8760 bars per year, a 24\/7 daily series 365, an exchange daily series roughly 240 to 252/)
  assert.match(empty, /Leave it empty to declare nothing; figures then stay per bar\./)
  assert.doesNotMatch(empty, /role="alert"|aria-invalid/)
  const bad = renderToStaticMarkup(<BarsPerYearField value="0" onChange={() => {}} />)
  assert.match(bad, /aria-invalid="true"/)
  assert.match(bad, /role="alert">Bars per year must be a number from 1 to 525600, or empty\./)
  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<BarsPerYearField value="0" onChange={() => {}} />)
    assert.match(zh, /每年 K 线数（可选）/)
    assert.match(zh, /由你声明：按本数据集的 K 线周期，一年有多少根 K 线；Core 从不根据数据推断/)
    assert.match(zh, /年化数字仅供诊断，从不改变判定/)
    assert.match(zh, /8760/)
    assert.match(zh, /每年 K 线数必须是 1 到 525600 之间的数字，或留空/)
  } finally { setLanguage('en') }
})
