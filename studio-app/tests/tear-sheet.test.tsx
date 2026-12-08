import { combobox } from './choiceMarkup'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { FactorTearSheet } from '../src/pages/FactorTearSheet'
import { TearSheetPlot } from '../src/pages/TearSheetPlot'
import { olderRun, tearDerived, tearStudy } from './tearSheetFixture'

const rowsOf = (html: string) => [...html.matchAll(/<tr data-row="([a-z0-9]+)">([\s\S]*?)<\/tr>/g)].map(m => ({ key: m[1], cells: [...m[2].matchAll(/<td class="r"[^>]*>([^<]*)<\/td>/g)].map(c => c[1]) }))

test('tear sheet renders eight figures, all five groups, captions, tables and definitions', () => {
  const html = renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />)
  assert.equal((html.match(/class="wb-chart"/g) ?? []).length, 8)
  for (const label of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'IC decay', 'Rank autocorrelation', 'No cost model', 'Group index relative to universe']) assert.ok(html.includes(label), label)
  assert.equal((html.match(/class="figure-caption"/g) ?? []).length, 8)
  // One data table per figure plus the per-group statistics table and the latest cross-section.
  assert.equal((html.match(/<table/g) ?? []).length, 10)
  assert.ok(html.includes('tearTurnover'))
})

test('per-group statistics table draws the published derived numbers row by row', () => {
  const html = renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />)
  const rows = rowsOf(html)
  // Five groups, the universe and the gross spread; no cost model, so no net row.
  assert.deepEqual(rows.map(r => r.key), ['q1', 'q2', 'q3', 'q4', 'q5', 'universe', 'gross'])
  assert.doesNotMatch(html, /Long-short net/)
  for (const name of ['Universe', 'Long-short gross', 'Per-group statistics']) assert.ok(html.includes(name), name)
  // Columns: mean, volatility, Sharpe, HAC t, hit rate, monthly hit rate, total return, drawdown, excess,
  // excess volatility, information ratio, excess drawdown, turnover.
  assert.deepEqual(rows[4].cells, ['1.230%', '—', '—', '—', '100.0%', '100.0%', '1.23%', '0.00%', '0.984%', '0.400%', '2.460', '-3.21%', '—'])
  // A published null in a group's excess block is the dash placeholder.
  assert.deepEqual(rows[0].cells.slice(9, 12), ['—', '—', '—'])
  // Excess and turnover exist for groups only: the universe and spread rows leave those cells empty, not a dash.
  assert.deepEqual(rows[5].cells, ['0.246%', '—', '—', '—', '100.0%', '100.0%', '0.25%', '0.00%', '', '', '', '', ''])
  assert.deepEqual(rows[6].cells.slice(-5), ['', '', '', '', ''])
  assert.match(html, /title="1 calendar months"/)
  assert.match(html, /Monotonicity across all 5 groups: <span class="mono">0\.71<\/span>/)
  assert.match(html, /Newey-West lag of 5 bars/)
  assert.ok(html.includes('per-bar equal-name group outcome at the primary horizon'), 'Core basis shown verbatim')
  for (const id of ['tearSeriesMean', 'tearSeriesVolatility', 'tearSeriesSharpe', 'tearSeriesHacT', 'tearSeriesHitRate', 'tearMonthlyHitRate', 'tearSeriesTotalReturn', 'tearSeriesDrawdown', 'tearMeanExcess', 'tearExcessVolatility', 'tearExcessInformationRatio', 'tearExcessDrawdown', 'tearMonotonicity', 'tearRelativeIndex']) assert.ok(html.includes(`data-metric="${id}"`), id)
  assert.doesNotMatch(html, /annuali[sz]ed (return|Sharpe|volatility)/i)
})

test('a Core without the excess block keeps the original ten columns', () => {
  const study = tearStudy()
  for (const group of study.tearSheet!.splits!.validation!.derived!.groups) delete group.excess
  const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.equal(rowsOf(html)[4].cells.length, 10)
  assert.doesNotMatch(html, /tearExcessVolatility/)
})

test('the net spread row appears only when Core publishes one', () => {
  const study = tearStudy()
  study.tearSheet!.costModel = { model: 'linear-traded-notional-v1', baseCostBps: 5, source: 'study' }
  const derived = study.tearSheet!.splits!.validation!.derived!
  derived.spread.net = { ...derived.spread.gross, meanPerBar: .0111, totalReturn: null, maximumDrawdown: null }
  const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
  const rows = rowsOf(html)
  assert.deepEqual(rows.map(r => r.key), ['q1', 'q2', 'q3', 'q4', 'q5', 'universe', 'gross', 'net'])
  assert.match(html, /Long-short net/)
  assert.equal(rows[7].cells[0], '1.110%')
  // A null published value is the dash placeholder.
  assert.deepEqual(rows[7].cells.slice(6, 8), ['—', '—'])
})

test('an older Core without derived statistics still renders the original six figures', () => {
  const study = olderRun(tearStudy(), 'absent')
  for (const split of Object.values(study.tearSheet!.splits!)) {
    delete split.derived
    for (const point of split.path) { delete point.relativeCumulative; delete point.universeReturn; delete point.universeCumulative }
  }
  const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.equal((html.match(/class="wb-chart"/g) ?? []).length, 6)
  assert.equal((html.match(/<table/g) ?? []).length, 6)
  assert.doesNotMatch(html, /Per-group statistics|Group index relative to universe|Monotonicity across all/)
})

test('the plot reads values against its baseline and thins histogram edge labels', () => {
  // A ratio of indices is read against 1: the axis spans the data and marks the baseline, instead of starting at zero.
  const relative = renderToStaticMarkup(<TearSheetPlot width={400} height={200} labels={['a', 'b', 'c']} series={[{ name: 'Q1', values: [1, .98, 1.04] }]} baseline={1} />)
  assert.match(relative, />0\.980</)
  assert.match(relative, />1\.040</)
  assert.doesNotMatch(relative, />0\.000</)
  assert.match(relative, /stroke-dasharray="2 3"/)
  // The default baseline stays zero, as every existing figure expects.
  assert.match(renderToStaticMarkup(<TearSheetPlot width={400} height={200} labels={['a', 'b']} series={[{ name: 'x', values: [.5, 1] }]} />), />0\.000</)
  const edges = Array.from({ length: 21 }, (_, i) => i === 10 ? '0' : ((i - 10) / 100).toFixed(3))
  const counts = Array.from({ length: 20 }, (_, i) => i === 3 ? null : i)
  const histogram = renderToStaticMarkup(<TearSheetPlot width={400} height={200} labels={counts.map((_, i) => `bin ${i}`)} edges={edges} series={[{ name: 'Bars', values: counts }]} bars format={v => String(v)} />)
  assert.equal((histogram.match(/<rect/g) ?? []).length, 19)
  // 16px per bin leaves room for every fifth boundary; the two ends and the zero boundary always survive.
  const drawn = [...histogram.matchAll(/<text x="[^"]*" y="184"[^>]*>([^<]*)<\/text>/g)].map(m => m[1])
  assert.deepEqual(drawn, ['-0.100', '-0.050', '0', '0.050', '0.100'])
  assert.match(histogram, /<title>bin 19: 19<\/title>/)
})

test('test gate excludes test control and every test number before audit', () => {
  const study = tearStudy()
  const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.doesNotMatch(html, /0\.9877|98\.765/)
  study.protocol.testRole = 'visible-diagnostic'
  const visible = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.equal(combobox(visible, 'Tear sheet split').text, 'Validation')
  // Default stays validation even when a test audit is available.
  assert.doesNotMatch(visible, /98\.7654/)
})

test('legacy absence and temporal evidence show explicit states without values', () => {
  const study = tearStudy()
  delete study.tearSheet
  assert.match(renderToStaticMarkup(<FactorTearSheet study={study} />), /Not published by this Run/)
  study.tearSheet = { schemaVersion: 1, status: 'protocol-unavailable', reason: 'cross-sectional-population-required' }
  assert.match(renderToStaticMarkup(<FactorTearSheet study={study} />), /unavailable for temporal/)
})

test('Chinese copy and risk boundary retain published units without return curves', () => {
  const study = tearStudy()
  setLanguage('zh')
  try {
    const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
    assert.match(html, /完整因子报告/)
    assert.match(html, /无成本模型/)
    assert.match(html, /短样本/)
    for (const copy of ['分组统计', '全体均值', '多空毛收益', '月度命中率', '相对全体均值的平均超额', '各分组相对全体均值', '个分组的单调性', '1 个自然月', '按 K 线计，不年化']) assert.ok(html.includes(copy), copy)
    assert.doesNotMatch(html, /Per-group statistics|Long-short gross|Monthly hit rate/)
  } finally { setLanguage('en') }
  study.tearSheet!.outcome = 'forward-realized-volatility'
  const risk = renderToStaticMarkup(<FactorTearSheet study={study} />)
  assert.match(risk, /forward realized volatility/)
  // A risk outcome has no return curves: the relative-to-universe figure goes with the cumulative ones, while the statistics table stays.
  assert.doesNotMatch(risk, /Cumulative group returns|Long-short gross and cost-adjusted|Group index relative to universe/)
  assert.match(risk, /Per-group statistics/)
  assert.equal((risk.match(/class="wb-chart"/g) ?? []).length, 5)
})

test('derived test-split numbers stay behind the same gate', () => {
  const study = tearStudy()
  study.tearSheet!.splits!.test!.derived = tearDerived(.987654)
  assert.doesNotMatch(renderToStaticMarkup(<FactorTearSheet study={study} />), /98\.765|0\.9877|79\.012/)
})
