import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { parseRoute, routeHref } from '../src/route'
import { indexAtOrBefore, minMaxColumns, sliceToCursor, stateRuns, type RunChart } from '../src/pages/chart/chartModel'
import { PriceChart } from '../src/pages/chart/PriceChart'
import { ChartRefusal, LayerStatus, ReplayBar } from '../src/pages/chart/RunChartPage'

const DAY = 86_400_000
function synthetic(n = 300): RunChart {
  const time = Array.from({ length: n }, (_, i) => Date.UTC(2024, 0, 1) + i * DAY)
  const close = time.map((_, i) => 100 + Math.sin(i / 9) * 5 + i * 0.01)
  const open = close.map((c, i) => (i ? close[i - 1] : c))
  const high = close.map((c, i) => Math.max(c, open[i]) + 0.5 + (i % 7 === 0 ? 3 : 0))
  const low = close.map((c, i) => Math.min(c, open[i]) - 0.5)
  let growth = 1
  return {
    schemaVersion: 1, kind: 'autoquant-run-price-chart', projectId: 'p', runId: 'run-a', studyId: 's', lane: 'Portfolio', asset: 'ALPHA', assets: ['ALPHA', 'BRAVO'],
    dataset: { id: 'd', hash: 'h', path: 'ohlcv/ALPHA.csv', sha256: 'x', verified: true, timeBasis: 'date' },
    window: { totalBars: n, firstIndex: 0, returnedBars: n, truncated: false, maxBars: 50000 },
    testVisible: true,
    splits: [{ name: 'train', start: time[0], end: time[199] + DAY - 1 }, { name: 'validation', start: time[200], end: time[n - 1] + DAY - 1 }],
    bars: { time, open, high, low, close, volume: time.map(() => 1000) },
    signal: { status: 'published', source: { kind: 'portfolio-decisions', path: 'artifacts/portfolio-decisions.csv', sha256: 'x' }, reason: null, factor: close.map((_, i) => Math.cos(i / 5)), state: close.map((_, i) => (i % 40 < 15 ? 1 : i % 40 < 30 ? -1 : 0)), executedWeight: close.map(() => 0.1) },
    components: { status: 'published', source: null, reason: null, declared: [{ id: 'kernel', label: 'Kernel estimate', role: 'cross-sectional-score', hypothesis: null }], series: [{ id: 'kernel', label: 'Kernel estimate', values: close.map((c) => c - 1) }] },
    markers: { status: 'published', source: { kind: 'portfolio-position-episodes', path: 'artifacts/position-episodes.csv', sha256: 'x' }, reason: null, items: time.filter((_, i) => i % 25 === 3).map((t, k) => ({ time: t, kind: k % 2 ? 'exit' : 'entry', side: 'long', action: k % 2 ? 'close_long' : 'open_long', episodeId: `e${k >> 1}`, split: 'train' })) },
    equity: { status: 'published', source: { kind: 'portfolio-daily', path: 'artifacts/daily-portfolio.csv', sha256: 'x' }, reason: null, basis: 'netGrowth', time: time.slice(0, n - 1), value: time.slice(0, n - 1).map((_, i) => (growth *= 1 + Math.sin(i) / 500)) },
  }
}

test('replay: at cursor t no layer passed to the chart holds anything after t', () => {
  const chart = synthetic()
  for (const cursor of [0, 1, 37, 150, 199, 200, 298, 299]) {
    const t = chart.bars.time[cursor]
    const cut = sliceToCursor(chart, t)
    const n = cursor + 1
    assert.equal(cut.bars.time.length, n)
    for (const values of Object.values(cut.bars)) assert.equal(values.length, n)
    assert.ok(cut.bars.time.every((x) => x <= t))
    assert.equal(cut.signal.factor!.length, n)
    assert.equal(cut.signal.state!.length, n)
    assert.equal(cut.signal.executedWeight!.length, n)
    assert.ok(cut.components.series.every((s) => s.values.length === n))
    assert.ok(cut.markers.items.every((m) => m.time <= t))
    assert.ok(cut.equity.time.every((x) => x <= t))
    assert.equal(cut.equity.time.length, cut.equity.value.length)
    assert.ok(cut.splits.every((s) => s.start <= t && s.end <= t))
    // Cut, never recomputed: every kept value is the published one.
    assert.deepEqual(cut.bars.close, chart.bars.close.slice(0, n))
    assert.deepEqual(cut.equity.value, chart.equity.value.slice(0, cut.equity.value.length))
    // The rendered chart reports the last bar it received.
    const html = renderToStaticMarkup(<PriceChart chart={cut} follow label="ALPHA" />)
    assert.match(html, new RegExp(`data-bars="${n}"`))
    assert.match(html, new RegExp(`data-last-time="${t}"`))
    assert.ok(!JSON.stringify(cut).includes(String(chart.bars.time[Math.min(cursor + 1, chart.bars.time.length - 1)])) || cursor === chart.bars.time.length - 1)
  }
  assert.equal(indexAtOrBefore(chart.bars.time, chart.bars.time[0] - 1), -1)
})

test('min-max decimation keeps every column’s exact high/low envelope', () => {
  const chart = synthetic(5000)
  const view = { start: 0, end: 5000 }
  const columns = minMaxColumns(chart.bars, view, 300)
  assert.equal(columns.length, 300)
  assert.equal(columns[0].i0, 0)
  assert.equal(columns[columns.length - 1].i1, 4999)
  for (const c of columns) {
    assert.equal(c.high, Math.max(...(chart.bars.high.slice(c.i0, c.i1 + 1) as number[])))
    assert.equal(c.low, Math.min(...(chart.bars.low.slice(c.i0, c.i1 + 1) as number[])))
    assert.equal(c.open, chart.bars.open[c.i0])
    assert.equal(c.close, chart.bars.close[c.i1])
  }
  const few = minMaxColumns(chart.bars, { start: 10, end: 40 }, 900)
  assert.equal(few.length, 30)
  assert.ok(few.every((c) => c.i0 === c.i1))
  const runs = stateRuns(chart.signal.state, { start: 0, end: 80 })
  assert.deepEqual(runs.slice(0, 2), [{ from: 0, to: 14, state: 1 }, { from: 15, to: 29, state: -1 }])
})

test('layer status, legend and replay copy in both languages; reduced motion is step-only', () => {
  const chart = synthetic()
  const absent: RunChart = { ...chart, signal: { ...chart.signal, status: 'not-published', source: null, reason: 'This Run publishes no per-bar factor values for this asset; the Factor Judge publishes cross-sectional evidence only.', factor: null, state: null, executedWeight: null } }
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const status = renderToStaticMarkup(<LayerStatus chart={absent} />)
    assert.match(status, language === 'en' ? /Not published · This Run publishes no per-bar factor values/ : /未发布 · 本次运行未发布该资产的逐根因子值/)
    assert.match(status, /artifacts\/position-episodes\.csv/)
    const replay = { cursor: 10, playing: false, speed: 4 }
    const still = renderToStaticMarkup(<ReplayBar chart={chart} replay={replay} onChange={() => {}} motion={false} />)
    assert.match(still, language === 'en' ? /Reduced motion is on/ : /已开启减少动效/)
    assert.match(still, /aria-pressed="false"[^>]*disabled=""|disabled=""[^>]*aria-pressed="false"/)
    const moving = renderToStaticMarkup(<ReplayBar chart={chart} replay={replay} onChange={() => {}} motion />)
    assert.doesNotMatch(moving, /Reduced motion is on|已开启减少动效/)
    assert.match(moving, /2024-01-11 · 11\/300/)
  }
  setLanguage('en')
})

test('declared components render one per line with the id in the title, and no row when none are declared', () => {
  const chart = synthetic()
  const two: RunChart = { ...chart, components: { ...chart.components, declared: [...chart.components.declared, { id: 'trend', label: null, role: 'cross-sectional-score', hypothesis: null }] } }
  const html = renderToStaticMarkup(<LayerStatus chart={two} />)
  assert.match(html, /<dd translate="no" lang="und"><ul class="pc-components"><li title="kernel">Kernel estimate<\/li><li title="trend">trend<\/li><\/ul><\/dd>/)
  assert.doesNotMatch(html, /Kernel estimate · /)
  const none = renderToStaticMarkup(<LayerStatus chart={{ ...chart, components: { ...chart.components, declared: [] } }} />)
  assert.doesNotMatch(none, /Declared components|pc-components/)
})

test('side-by-side refusal names every differing field', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = renderToStaticMarkup(<ChartRefusal differences={[{ field: 'lane', reason: 'different', a: 'Factor', b: 'Portfolio' }, { field: 'costModel', reason: 'missing', a: null, b: {} }]} />)
    assert.match(html, /data-field="lane"/)
    assert.match(html, /data-field="costModel"/)
    assert.match(html, language === 'en' ? /Lane · Different/ : /role="alert"/)
  }
  setLanguage('en')
})

test('chart and feature-space routes round-trip', () => {
  for (const route of [
    { view: 'chart', id: 'desk', run: 'run-a' },
    { view: 'chart', id: 'desk', run: 'run-a', b: 'run-b', asset: 'BRAVO' },
    { view: 'features', id: 'desk', run: 'run-a' },
    { view: 'features', id: 'desk', run: 'run-a', bar: 12 },
  ] as const) {
    const href = routeHref(route)
    const url = new URL(href, 'http://studio')
    assert.deepEqual(parseRoute(url.search), route)
  }
})
