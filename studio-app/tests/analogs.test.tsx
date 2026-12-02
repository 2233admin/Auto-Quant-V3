import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { AnalogPanel } from '../src/pages/chart/AnalogPanel'
import { analogOverlay, analogQuery, boundOf, DEFAULT_ANALOG_PARAMS, normalizeBrush, searchForAsset, searchVisibleAt, type AnalogSearch } from '../src/pages/chart/analogs'
import type { RunChart } from '../src/pages/chart/chartModel'
import { PriceChart } from '../src/pages/chart/PriceChart'
// `aq analogs . --project sample-research-desk --run run-20260802T024637192531Z-c704a397cdb5 --asset ALPHA
// --start 2025-03-03 --end 2025-03-28 --k 5 --forward-bars 5 --json` (data), verbatim.
import fixture from './analogs.fixture.json'

const CJK = /[㐀-鿿]/
const DAY = 86_400_000
const search = fixture as unknown as AnalogSearch

/** A chart whose bars are every UTC midnight over the fixture's span, so Core's bar times all exist on it. */
function chartOver(first = Date.UTC(2024, 0, 1), last = Date.UTC(2025, 5, 30), basis: 'date' | 'instant' = 'date'): RunChart {
  const time: number[] = []
  for (let t = first; t <= last; t += DAY) time.push(t)
  const close = time.map((_, i) => 100 + Math.sin(i / 7))
  return {
    schemaVersion: 1, kind: 'autoquant-run-price-chart', projectId: 'sample-research-desk', runId: 'run-x', studyId: 's', lane: 'Portfolio', asset: 'ALPHA', assets: ['ALPHA'],
    dataset: { id: 'd', hash: 'h', path: 'ohlcv/ALPHA.csv', sha256: 'x', verified: true, timeBasis: basis },
    window: { totalBars: time.length, firstIndex: 0, returnedBars: time.length, truncated: false, maxBars: 50000 },
    testVisible: true, splits: [],
    bars: { time, open: close, high: close.map((c) => c + 1), low: close.map((c) => c - 1), close, volume: time.map(() => 1) },
    signal: { status: 'not-published', source: null, reason: 'x', factor: null, state: null, executedWeight: null },
    components: { status: 'not-published', source: null, reason: 'x', declared: [], series: [] },
    markers: { status: 'not-published', source: null, reason: 'x', items: [] },
    equity: { status: 'not-published', source: null, reason: 'x', time: [], value: [] },
  }
}

test('a brush becomes an ordered range clamped to the bars and the replay cursor', () => {
  assert.deepEqual(normalizeBrush(30, 10, 100), { i0: 10, i1: 30 })
  assert.deepEqual(normalizeBrush(-5, 400, 100), { i0: 0, i1: 99 })
  assert.deepEqual(normalizeBrush(10, 80, 100, 50), { i0: 10, i1: 50 }, 'never past the replay cursor')
  assert.equal(normalizeBrush(60, 80, 100, 50), null)
})

test('brush to request: the aq analogs parameters for the brushed bars', () => {
  const chart = chartOver()
  const i0 = chart.bars.time.indexOf(Date.UTC(2025, 2, 3))
  const i1 = chart.bars.time.indexOf(Date.UTC(2025, 2, 28))
  const query = analogQuery('sample-research-desk', 'run-x', 'ALPHA', chart.bars.time, 'date', { i0, i1 }, { k: 5, forwardBars: 5, distance: 'lorentzian' })
  assert.deepEqual(Object.fromEntries(query), { project: 'sample-research-desk', id: 'run-x', asset: 'ALPHA', start: '2025-03-03', end: '2025-03-28', k: '5', forwardBars: '5', distance: 'lorentzian' })
  assert.equal(boundOf(Date.UTC(2025, 2, 3, 14, 0), 'instant'), '2025-03-03T14:00:00Z')
  assert.deepEqual(DEFAULT_ANALOG_PARAMS, { k: 10, forwardBars: 24, distance: 'znorm-euclidean' })
})

test('overlay ids are exactly Core match ids, placed by bar time', () => {
  const chart = chartOver()
  const placed = analogOverlay(chart.bars.time, search)
  assert.deepEqual(placed.windows.map((w) => w.id), search.matches.map((m) => m.rank))
  for (const [k, w] of placed.windows.entries()) {
    const m = search.matches[k]
    assert.ok(w.onChart)
    assert.equal(chart.bars.time[w.i0], m.startTime)
    assert.equal(chart.bars.time[w.i1], m.endTime)
    assert.equal(w.forwardTo, m.forward.status === 'included' ? w.i1 + search.parameters.forwardBars : null)
  }
  assert.equal(chart.bars.time[placed.selection!.i0], search.selection.startTime)
  const html = renderToStaticMarkup(<PriceChart chart={chart} label="ALPHA" onBrush={() => {}} analogs={{ ...placed, active: 2 }} />)
  assert.match(html, new RegExp(`data-analog-overlay="${search.matches.map((m) => m.rank).join(' ')}"`))
  // A truncated window keeps every id and marks the earlier matches off-chart.
  const late = analogOverlay(chartOver(Date.UTC(2025, 0, 1)).bars.time, search)
  assert.deepEqual(late.windows.map((w) => w.id), search.matches.map((m) => m.rank))
  assert.ok(late.windows.some((w) => !w.onChart))
})

test('a result before the replay cursor stays; one past it is hidden', () => {
  assert.equal(searchVisibleAt(search, null), search)
  assert.equal(searchVisibleAt(search, search.selection.endTime), search)
  assert.equal(searchVisibleAt(search, search.selection.endTime - DAY), null)
  // A result searched on another asset never belongs to the chart now shown.
  assert.equal(searchForAsset(search, search.asset), search)
  assert.equal(searchForAsset(search, search.asset + '-OTHER'), null)
  assert.equal(searchForAsset(null, search.asset), null)
})

test('the panel frames analog paths as history in both languages and lists Core matches', () => {
  const chart = chartOver()
  const placed = analogOverlay(chart.bars.time, search)
  const panel = () => renderToStaticMarkup(
    <AnalogPanel chart={chart} brush={placed.selection} params={DEFAULT_ANALOG_PARAMS} load={{ state: 'ready', payload: search }} active={1} cursor={null}
      onBrush={() => {}} onParams={() => {}} onSubmit={() => {}} onClear={() => {}} onJump={() => {}} />,
  )
  setLanguage('en')
  const en = panel()
  assert.match(en, /history, not a forecast/)
  assert.match(en, /no forecast, selection or trading authority/)
  assert.deepEqual([...en.matchAll(/data-match="(\d+)"/g)].map((m) => Number(m[1])), search.matches.map((m) => m.rank))
  for (const m of search.matches) assert.ok(en.includes(`distance ${m.distance.toFixed(3)}`))
  setLanguage('zh')
  const zh = panel()
  assert.ok(CJK.test(zh))
  assert.match(zh, /不是预测/)
  assert.doesNotMatch(zh, /history, not a forecast/)
  assert.deepEqual([...zh.matchAll(/data-match="(\d+)"/g)].map((m) => Number(m[1])), search.matches.map((m) => m.rank))
  setLanguage('en')
})
