import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { combobox } from './choiceMarkup'
import { setLanguage } from '../src/i18n'
import { IcDistribution } from '../src/pages/IcDistribution'
import { wholeRunGroups } from '../src/pages/FactorWorkbench'
import { MetricGrid } from '../src/components/workbench'
import { icStudy } from './tearSheetFixture'

const tiles = (html: string) => [...html.matchAll(/<dt class="ct-label"><span class="ct-label-text">([^<]*)<\/span>[\s\S]*?<\/dt><dd class="ct-right">([\s\S]*?)<\/dd>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, '').trim()])
const HIDDEN = /0\.9877|98\.8%|3\.9506/

test('IC distribution draws the published tiles for both IC kinds on validation by default', () => {
  const html = renderToStaticMarkup(<IcDistribution study={icStudy()} />)
  const drawn = tiles(html)
  assert.deepEqual(drawn.map(t => t[0]), [...Array(2)].flatMap(() => ['IC mean', 'IC std', 'Share above +0.02', 'Share below −0.02', 'Observations']))
  // Rank IC, then Pearson IC: mean, population standard deviation, the two tail shares and the bar count, as published.
  assert.deepEqual(drawn.slice(0, 5).map(t => t[1]), ['0.0310', '0.1240', '55.0%', '30.0%', '40'])
  assert.deepEqual(drawn.slice(5).map(t => t[1]), ['0.0270', '0.1080', '55.0%', '30.0%', '40'])
  for (const id of ['meanRankIc', 'rankIcStd', 'meanPearsonIc', 'pearsonIcStd', 'icTailShare', 'observations', 'icHistogram', 'icAutocorrelation']) assert.ok(html.includes(`data-metric="${id}"`), id)
  assert.equal(combobox(html, 'IC distribution split').text, 'Validation')
  assert.match(html, /role="radio"[^>]*aria-checked="true"[^>]*>Rank IC</)
  assert.match(html, /role="radio"[^>]*aria-checked="false"[^>]*>Pearson IC</)
  assert.doesNotMatch(html, /annuali[sz]ed (IC|return)/i)
})

test('histogram and autocorrelation list every published bin and lag, with a dash for a missing value', () => {
  const html = renderToStaticMarkup(<IcDistribution study={icStudy()} />)
  assert.equal((html.match(/class="wb-chart"/g) ?? []).length, 2)
  for (const title of ['IC histogram', 'IC autocorrelation']) assert.ok(html.includes(`<strong>${title}</strong>`), title)
  const [histogram, lags] = [...html.matchAll(/<table class="data-table">([\s\S]*?)<\/table>/g)].map(m => [...m[1].matchAll(/<tr><th>([^<]*)<\/th>((?:<td>[^<]*<\/td>)+)<\/tr>/g)].map(r => [r[1], ...[...r[2].matchAll(/<td>([^<]*)<\/td>/g)].map(c => c[1])]))
  assert.equal(histogram.length, 20)
  assert.deepEqual(histogram[0], ['[-0.100, -0.090)', '1'])
  assert.deepEqual(histogram[10], ['[0, 0.010)', '1'])
  assert.deepEqual(histogram[12], ['[0.020, 0.030)', '21'])
  // The last bin is closed on both sides.
  assert.deepEqual(histogram[19], ['[0.090, 0.100]', '1'])
  assert.deepEqual(lags, [['1', '0.0310', '39'], ['2', '0.0620', '38'], ['3', '0.0930', '37'], ['4', '0.1240', '36'], ['5', '—', '35']])
  assert.match(html, /Bars above \+0\.02 \/ below −0\.02: 55\.0% \/ 30\.0%; 40 bars\./)
  assert.match(html, /Lag 1 \/ lag 5: 0\.031 \/ —; pairs 39 \/ 35\./)
  assert.ok(html.includes('per-bar cross-sectional IC at the primary horizon'), 'Core basis shown verbatim')
})

test('short samples are disclosed and marked on the tile', () => {
  const quiet = renderToStaticMarkup(<IcDistribution study={icStudy()} />)
  assert.doesNotMatch(quiet, /Short sample/)
  const study = icStudy()
  const validation = study.icDistribution!.splits[1]
  validation.rank = { ...validation.rank, observations: 12, shortSample: true }
  const html = renderToStaticMarkup(<IcDistribution study={study} />)
  assert.match(html, /role="status">Short sample: one or more statistics of this split have fewer than 20 bars or pairs\./)
  assert.match(html, /Weak/)
  // A short autocorrelation lag alone is enough to disclose.
  const lagOnly = icStudy()
  lagOnly.icDistribution!.splits[1].rank.autocorrelation[4].shortSample = true
  const lagHtml = renderToStaticMarkup(<IcDistribution study={lagOnly} />)
  assert.match(lagHtml, /Short sample/)
  assert.match(lagHtml, /35 · short sample/)
})

test('test-split IC numbers stay hidden until the audit is visible', () => {
  const study = icStudy()
  const sealed = renderToStaticMarkup(<IcDistribution study={study} />)
  assert.equal(combobox(sealed, 'IC distribution split').text, 'Validation')
  assert.doesNotMatch(sealed, HIDDEN)
  study.protocol.testRole = 'visible-diagnostic'
  const visible = renderToStaticMarkup(<IcDistribution study={study} />)
  assert.equal(combobox(visible, 'IC distribution split').text, 'Validation')
  // Validation stays the default even when the test audit may be drawn.
  assert.doesNotMatch(visible, HIDDEN)
})

test('a Core that publishes no IC distribution or turnover draws nothing', () => {
  const study = icStudy()
  delete study.icDistribution
  assert.equal(renderToStaticMarkup(<IcDistribution study={study} />), '')
  delete study.summary.meanRankTurnover
  assert.deepEqual(wholeRunGroups(study), [])
  study.summary.meanRankTurnover = null
  assert.deepEqual(wholeRunGroups(study), [])
  const partial = icStudy()
  partial.icDistribution!.splits = []
  assert.equal(renderToStaticMarkup(<IcDistribution study={partial} />), '')
})

test('mean rank turnover is a whole-Run tile with its definition', () => {
  const html = renderToStaticMarkup(<MetricGrid groups={wholeRunGroups(icStudy())} />)
  assert.deepEqual(tiles(html), [['Mean rank turnover', '0.123']])
  assert.match(html, /Factor values · whole Run/)
  assert.match(html, /data-metric="meanRankTurnover"/)
})

test('Chinese copy for the IC distribution and the turnover tile', () => {
  setLanguage('zh')
  try {
    const study = icStudy()
    study.icDistribution!.splits[1].rank.shortSample = true
    const html = renderToStaticMarkup(<><IcDistribution study={study} /><MetricGrid groups={wholeRunGroups(study)} /></>)
    for (const copy of ['IC 分布直方图', 'IC 自相关', '秩 IC', 'IC 均值', 'IC 标准差', '高于 +0.02 的占比', '低于 −0.02 的占比', '观测数', '短样本', '配对数', '验证集', '平均秩换手', '因子值 · 整个运行', '仅供诊断']) assert.ok(html.includes(copy), copy)
    assert.doesNotMatch(html, /IC histogram|Share above|Short sample|Mean rank turnover|Evidence split/)
  } finally { setLanguage('en') }
})
