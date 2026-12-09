import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { parseRoute, routeHref } from '../src/route'
import { ExcursionBars, ReportCurve, TradeHistogram, fmtPct, fmtNum } from '../src/pages/report/ReportCharts'
import { ReportBody, REPORT_TABS, type ReportTab } from '../src/pages/report/ReportPage'
import { reportQuery, type EpisodePage, type Split, type StrategyReport } from '../src/pages/report/reportTypes'
// `aq run report projects/sample-research-desk --run run-20260802T024637192531Z-c704a397cdb5 --split validation
// --page-size 8 --points 40 --json` (data), with long arrays (curve points, periodic rows, extreme rows, checks) cut
// to their first entries. Every value is Core's.
import fixture from './strategy-report.fixture.json'

const CJK = /[㐀-鿿]/
const RUN = 'run-20260802T024637192531Z-c704a397cdb5'
const core = fixture as unknown as StrategyReport
const render = (tab: ReportTab, report: StrategyReport = core, split: Split = 'validation') =>
  renderToStaticMarkup(<ReportBody report={report} projectId="sample-research-desk" runId={RUN} split={split} tab={tab} onTab={() => {}} />)

/** The shapes Core publishes for a Run without position-episode evidence (strategy_report.py, legacy path). */
function legacy(report: StrategyReport): StrategyReport {
  const copy = structuredClone(report)
  const reason = 'legacy-run-without-position-episodes'
  copy.episodes = { status: 'unavailable', reason }
  for (const split of Object.values(copy.splits)) {
    split.tradeAnalysis = { status: 'unavailable', reason }
    split.metrics.profitFactor = { value: null, population: 'complete-episodes', source: 'unavailable' }
    split.metrics.expectancy = { value: null, population: 'complete-episodes', source: 'unavailable' }
    split.metrics.excursion.completeEpisodes = null
  }
  return copy
}

test('report route and query carry the aq run report parameters', () => {
  const href = routeHref({ view: 'report', id: 'sample-research-desk', run: RUN, split: 'test' })
  assert.deepEqual(parseRoute(href.slice(1)), { view: 'report', id: 'sample-research-desk', run: RUN, split: 'test' })
  assert.deepEqual(parseRoute(`?view=report&project=p&id=${RUN}&split=bogus`), { view: 'report', id: 'p', run: RUN })
  assert.equal(reportQuery('p', RUN, 'validation', 2, 20).toString(), `project=p&id=${RUN}&split=validation&page=2&pageSize=20`)
  const chart = routeHref({ view: 'chart', id: 'p', run: RUN, asset: 'ALPHA', at: '2024-02-02', to: '2024-02-09' })
  assert.deepEqual(parseRoute(chart.slice(1)), { view: 'chart', id: 'p', run: RUN, asset: 'ALPHA', at: '2024-02-02', to: '2024-02-09' })
})

test('every tab renders the Core-built report for the selected split', () => {
  setLanguage('en')
  assert.deepEqual([...REPORT_TABS], ['performance', 'trades', 'extremes', 'periodic', 'list'])
  const v = core.splits.validation
  const performance = render('performance')
  assert.match(performance, /Performance by layer/)
  assert.ok(performance.includes(fmtPct(v.performance.net.totalReturn)), 'net total return as published')
  assert.ok(performance.includes(fmtNum(v.performance.net.sharpe, 2)), 'net Sharpe as published')
  assert.ok(performance.includes('target-weight-simulator-has-no-intrabar-fill-path'), 'intrabar excursion keeps Core reason')
  assert.match(performance, /Deflated Sharpe/)

  const trades = render('trades')
  const ta = v.tradeAnalysis
  assert.ok(!('reason' in ta && ta.status === 'unavailable'))
  if (ta.status === 'available') {
    assert.ok(trades.includes(fmtNum(ta.columns.all.profitFactor, 2)))
    assert.ok(trades.includes(fmtNum(ta.columns.short.profitFactor, 2)))
    for (const row of ta.calendar.weekday) assert.ok(trades.includes(`>${row.bucket}<`), String(row.bucket))
  }
  assert.match(trades, /All, long and short/)
  assert.ok(trades.includes('date-only-decision-bars'), 'hour table keeps Core reason')

  const extremes = render('extremes')
  assert.ok(extremes.includes(fmtPct(v.drawdowns.maximumDepth)))
  assert.ok(extremes.includes(fmtPct(v.runups.maximumDepth)))
  for (const row of v.drawdowns.rows) assert.ok(extremes.includes(row.startTimestamp))

  const periodic = render('periodic')
  for (const row of v.periodicReturns.month.rows) assert.ok(periodic.includes(`>${row.period}<`), row.period)
  assert.ok(periodic.includes(fmtNum(v.benchmark.dailyCorrelation, 2)))

  const list = render('list')
  const page = core.episodes as EpisodePage
  assert.equal(page.split, 'validation')
  for (const row of page.rows) assert.ok(list.includes(`data-episode="${row.id}"`), row.id)
  assert.ok(list.includes(`/api/v1/run-report/episodes.csv?project=sample-research-desk&amp;id=${RUN}&amp;split=validation`))
  assert.ok(list.includes(`view=chart&amp;project=sample-research-desk&amp;id=${RUN}&amp;asset=${page.rows[0].asset}&amp;at=${page.rows[0].entryTimestamp}`))
  assert.match(list, new RegExp(`Page ${page.page} of ${page.pages} · ${page.totalRows} episodes`))
})

test('unavailable sections show Core’s reason in both languages', () => {
  const report = legacy(core)
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const trades = render('trades', report)
    const list = render('list', report)
    const train = render('performance', report, 'train')
    for (const html of [trades, list]) assert.ok(html.includes('data-reason="legacy-run-without-position-episodes"'))
    assert.ok(train.includes('data-reason="selection-adjustment-uses-validation-only"'), 'DSR is validation-only')
    if (language === 'en') {
      assert.match(trades, /Trade analysis is not available\./)
      assert.match(list, /This Run predates position-episode evidence/)
    } else {
      assert.ok(CJK.test(trades) && CJK.test(list))
      assert.doesNotMatch(trades, /is not available\./)
      assert.doesNotMatch(list, /predates position-episode evidence/)
    }
  }
  setLanguage('en')
})

test('unsupported Deflated Sharpe shows its reason instead of crashing', () => {
  setLanguage('en')
  const report = structuredClone(core)
  // The shape autoquant/core/selection.py `_unsupported` publishes: no family, statistics null.
  report.splits.validation.metrics.deflatedSharpe = { schemaVersion: 1, status: 'unsupported', method: null, reason: 'non-reproducible-research-family', statistics: null } as never
  for (const tab of REPORT_TABS) assert.doesNotThrow(() => render(tab, report), tab)
  const performance = render('performance', report)
  assert.ok(performance.includes('data-reason="non-reproducible-research-family"'))
  assert.match(performance, /Deflated Sharpe is not available\./)
})

test('test-split numbers stay hidden unless the Run publishes a visible test audit', () => {
  setLanguage('en')
  const sealed = structuredClone(core)
  sealed.selection.testRole = 'sealed'
  const html = render('performance', sealed, 'test')
  assert.match(html, /Test-split evidence is withheld/)
  assert.ok(!html.includes(fmtPct(core.splits.test.performance.net.totalReturn)))
  assert.ok(render('performance', core, 'test').includes(fmtPct(core.splits.test.performance.net.totalReturn)))
})

test('report charts draw exactly the published points, bins and episodes', () => {
  setLanguage('en')
  const v = core.splits.validation
  const percent = renderToStaticMarkup(<ReportCurve points={v.curve.points} scale="percent" width={640} height={320} />)
  const regular = renderToStaticMarkup(<ReportCurve points={v.curve.points} scale="regular" width={640} height={320} />)
  assert.match(percent, new RegExp(`data-points="${v.curve.points.length}"`))
  assert.notEqual(percent, regular)
  assert.ok(v.tradeAnalysis.status === 'available')
  if (v.tradeAnalysis.status === 'available') {
    const hist = renderToStaticMarkup(<TradeHistogram histogram={v.tradeAnalysis.histogram} width={500} height={220} />)
    assert.match(hist, new RegExp(`data-bins="${v.tradeAnalysis.histogram.bins.length}"`))
    assert.ok(hist.includes(`Mean ${fmtPct(v.tradeAnalysis.histogram.mean, 3)}`))
  }
  const rows = (core.episodes as EpisodePage).rows
  const bars = renderToStaticMarkup(<ExcursionBars rows={rows} width={500} height={180} />)
  assert.deepEqual([...bars.matchAll(/data-episode="([^"]+)"/g)].map((m) => m[1]), rows.map((r) => r.id))
})
