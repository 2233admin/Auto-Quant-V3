import { combobox } from './choiceMarkup'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { FactorTearSheet } from '../src/pages/FactorTearSheet'
import { crossSectionRows, TearCrossSectionView } from '../src/pages/TearCrossSection'
import { crossSection, olderRun, tearStudy } from './tearSheetFixture'

/** Rows of the cross-section table: asset name and the rank, asset, factor and group cells as rendered. */
const assetsOf = (html: string) => [...html.matchAll(/<tr data-asset="([^"]+)">([\s\S]*?)<\/tr>/g)].map(m => ({ asset: m[1], cells: [...m[2].matchAll(/<t[dh][^>]*>([^<]*)<\/t[dh]>/g)].map(c => c[1]) }))
const charts = (html: string) => (html.match(/class="wb-chart"/g) ?? []).length
const view = (showAll: boolean, cross = crossSection()) => renderToStaticMarkup(<TearCrossSectionView cross={cross} showAll={showAll} />)
const clearShortSamples = (node: unknown): void => {
  if (!node || typeof node !== 'object') return
  for (const [key, child] of Object.entries(node)) {
    if (key === 'shortSample') (node as Record<string, unknown>)[key] = false
    else clearShortSamples(child)
  }
}

test('signal-delay figure draws the published delays and quotes delay 0 and the last delay with their observations', () => {
  const html = renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />)
  assert.match(html, /<strong>IC by signal delay<\/strong>/)
  // Validation marker 0.0123: delay 0 is 0.9x, delay 1 is 0.4x of it.
  assert.ok(html.includes('Rank IC with the signal 0 / 1 bars late: 0.0111 (42 bars) / 0.0049 (41 bars).'), 'takeaway line')
  // The data table lists every delay with its value and observation count; the counts are not drawn.
  assert.match(html, /<th\b[^>]*>Bars observed<\/th>/)
  assert.match(html, /<tr><th\b[^>]*>0<\/th><td\b[^>]*>0\.0111<\/td><td\b[^>]*>42<\/td><\/tr><tr><th\b[^>]*>1<\/th><td\b[^>]*>0\.0049<\/td><td\b[^>]*>41<\/td><\/tr>/)
  assert.ok(html.includes('data-metric="tearSignalDelay"'))
  assert.ok(html.includes('signal delay holds the horizon fixed and uses an older signal'), 'help explains the difference from horizon decay')
  // It sits right after the horizon IC decay figure.
  assert.ok(html.indexOf('IC by signal delay') > html.indexOf('<strong>IC decay</strong>') && html.indexOf('IC by signal delay') < html.indexOf('<strong>Rank autocorrelation</strong>'))
})

test('a null or absent signal delay shows the not-published line instead of an empty chart', () => {
  for (const mode of ['null', 'absent', 'empty'] as const) {
    const study = tearStudy()
    // An older Run carries version 1 with both new fields null or absent; an empty list is only a defensive case.
    if (mode === 'empty') study.tearSheet!.splits!.validation!.signalDelay = []
    else olderRun(study, mode)
    const html = renderToStaticMarkup(<FactorTearSheet study={study} />)
    assert.equal(charts(html), 7, mode)
    assert.match(html, /data-figure="tearSignalDelay"><h3 class="h-small">IC by signal delay [\s\S]*?<\/h3><p class="muted">Not published by this Run/, mode)
    assert.doesNotMatch(html, /Rank IC with the signal|Bars observed/, mode)
  }
})

test('a short signal-delay sample raises the page short-sample warning', () => {
  const study = tearStudy()
  clearShortSamples(study.tearSheet)
  assert.doesNotMatch(renderToStaticMarkup(<FactorTearSheet study={study} />), /Short sample/)
  study.tearSheet!.splits!.validation!.signalDelay![1].shortSample = true
  assert.match(renderToStaticMarkup(<FactorTearSheet study={study} />), /Short sample/)
})

test('signal-delay test numbers stay behind the test-audit gate', () => {
  // Test marker 0.987654: delay values 0.8889 and 0.3951 must never render while the test split is sealed.
  const sealed = tearStudy()
  assert.doesNotMatch(renderToStaticMarkup(<FactorTearSheet study={sealed} />), /0\.8889|0\.3951/)
  // A validation split without the field does not fall back to another split's numbers.
  sealed.tearSheet!.splits!.validation!.signalDelay = null
  const fallback = renderToStaticMarkup(<FactorTearSheet study={sealed} />)
  assert.doesNotMatch(fallback, /0\.8889|0\.3951|0\.0211/)
  assert.match(fallback, /Not published by this Run/)
  const visible = tearStudy()
  visible.protocol.testRole = 'visible-diagnostic'
  const html = renderToStaticMarkup(<FactorTearSheet study={visible} />)
  assert.equal(combobox(html, 'Tear sheet split').text, 'Validation')
  // Validation stays the default even when the test audit may be shown.
  assert.doesNotMatch(html, /0\.8889|0\.3951/)
})

test('a long cross-section shows the top and bottom ten around a labelled gap, with a show-all control', () => {
  const html = renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />)
  const rows = assetsOf(html)
  assert.deepEqual(rows.map(r => r.asset), ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A16', 'A17', 'A18', 'A19', 'A20', 'A21', 'A22', 'A23', 'A24', 'A25'])
  // Columns: rank, asset, factor value, group (Q1 is the lowest-factor group, so rank 1 is in Q5).
  assert.deepEqual(rows[0].cells, ['1', 'A01', '2.5000', 'Q5'])
  assert.deepEqual(rows.at(-1)!.cells, ['25', 'A25', '0.1000', 'Q1'])
  assert.match(html, /<tr class="tear-cross-gap" data-gap="5"><td colSpan="4" class="small muted">… 5 assets between rank 10 and rank 16 not shown …<\/td><\/tr>/)
  assert.ok(html.indexOf('data-gap') > html.indexOf('data-asset="A10"') && html.indexOf('data-gap') < html.indexOf('data-asset="A16"'))
  assert.match(html, /<button\b[^>]* aria-expanded="false"[^>]*>Show all 25 listed assets<\/button>/)
  // Core's offset-less bar time is the UTC bar; the counts are the published ones, and a complete list carries no cap note.
  assert.match(html, /Bar \(UTC\) <span class="mono">2024-03-29 00:00<\/span> · in the validation split · 25 of 25 ranked assets listed · 5 groups/)
  assert.doesNotMatch(html, /data-note="cross-section-cap"/)
  assert.ok(html.includes('Factor values only, with no outcome or return. The list is diagnostic and is not a recommendation to trade.'))
  for (const id of ['tearCrossRank', 'tearCrossFactor', 'tearCrossGroup']) assert.ok(html.includes(`data-metric="${id}"`), id)
  assert.match(html, /class="tablewrap tablewrap--tall tear-stats"><table class="tbl"><caption[^>]*>Rank 1 is the highest factor/)
  // Factor values only: no outcome or return column.
  assert.doesNotMatch(html.slice(html.indexOf('data-block="latest-cross-section"')), /Outcome<|Return<|Forward/)

  const all = view(true)
  assert.deepEqual(assetsOf(all).map(r => r.asset), Array.from({ length: 25 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`))
  assert.doesNotMatch(all, /data-gap|not shown/)
  assert.match(all, /<button\b[^>]* aria-expanded="true"[^>]*>Show the first and last 10 listed only<\/button>/)
})

test('a capped list says how many were ranked, and an older Run without the count does not claim completeness', () => {
  // 300 ranked, the 256 highest listed: the page quotes both published counts and never offers more than it has.
  const capped = { ...crossSection(256), ranked: 300 }
  const html = view(false, capped)
  assert.match(html, /· 256 of 300 ranked assets listed · 5 groups/)
  assert.match(html, /data-note="cross-section-cap">Core lists only the 256 highest of 300 ranks; the lower ranks are not published\.</)
  assert.match(html, />Show all 256 listed assets</)
  assert.doesNotMatch(html, /300 assets|Show all 300/)
  // A Run published before Core stated the ranked count: only the listed count, and the cap stated.
  const older = crossSection()
  delete older.ranked
  const old = view(false, older)
  assert.match(old, /· 25 assets listed · 5 groups/)
  assert.match(old, /data-note="cross-section-cap">This Run does not publish how many assets were ranked\. Core lists at most the 256 highest ranks, so lower ranks may be missing\.</)
  assert.doesNotMatch(old, /of 25 ranked/)
  setLanguage('zh')
  try {
    assert.ok(view(false, capped).includes('已排名 300 个标的，列出 256 个'))
    assert.ok(view(false, capped).includes('Core 只列出 300 个排名中最高的 256 个；更低的排名未发布。'))
    assert.ok(view(false, older).includes('列出 25 个标的'))
    assert.ok(view(false, older).includes('本次运行未发布参与排名的标的数。Core 最多列出排名最高的 256 个标的，排名更低的标的可能未列出。'))
  } finally { setLanguage('en') }
})

test('the slicing helper only cuts the published list', () => {
  const assets = crossSection(30).assets
  const folded = crossSectionRows(assets, false)
  assert.deepEqual([folded.top.length, folded.bottom.length, folded.hidden], [10, 10, 10])
  assert.equal(folded.top[0], assets[0])
  assert.equal(folded.bottom.at(-1), assets[29])
  assert.deepEqual(crossSectionRows(assets, true), { top: assets, bottom: [], hidden: 0 })
  const short = crossSection(20).assets
  assert.deepEqual(crossSectionRows(short, false), { top: short, bottom: [], hidden: 0 })
})

test('twenty or fewer assets are all shown, with no gap and no control', () => {
  for (const total of [20, 12]) {
    const html = view(false, crossSection(total))
    assert.equal(assetsOf(html).length, total)
    assert.doesNotMatch(html, /data-gap|class="wb-link"|Show all/)
    assert.match(html, new RegExp(`· ${total} of ${total} ranked assets listed · 5 groups`))
  }
})

test('a bar that could not be grouped shows the missing-value placeholder; split and scale are stated as published', () => {
  const ungrouped = crossSection(12)
  for (const a of ungrouped.assets) a.group = null
  ungrouped.split = null
  ungrouped.assets[0].factor = 0.00001234
  ungrouped.assets[1].factor = 12345678
  const html = view(false, ungrouped)
  const rows = assetsOf(html)
  assert.ok(rows.every(r => r.cells[3] === '—'))
  assert.deepEqual(rows.slice(0, 2).map(r => r.cells[2]), ['1.234e-5', '1.235e+7'])
  assert.match(html, /· outside the evaluated splits ·/)
  ungrouped.split = 'test'
  assert.match(view(false, ungrouped), /· in the test split ·/)
})

test('a null or absent cross-section shows the not-published line', () => {
  for (const mode of ['null', 'absent'] as const) {
    const html = renderToStaticMarkup(<FactorTearSheet study={olderRun(tearStudy(), mode)} />)
    assert.match(html, /data-block="latest-cross-section"><h3 class="h-small">Latest cross-section<\/h3><p class="muted">Not published by this Run/, mode)
    assert.equal(assetsOf(html).length, 0, mode)
    // The signal-delay figure of the same older Run is the not-published line too, so one chart fewer than version 2.
    assert.equal(charts(html), 7, mode)
  }
})

test('Chinese copy for the signal-delay figure and the latest cross-section', () => {
  setLanguage('zh')
  try {
    const html = renderToStaticMarkup(<FactorTearSheet study={tearStudy()} />)
    for (const copy of ['信号延迟后的 IC', '信号延迟 0 / 1 根 K 线时的秩 IC：0.0111（42 根 K 线）/ 0.0049（41 根 K 线）。', '观测 K 线数', '最新一期截面', 'K 线时间（UTC）', '位于验证集', '已排名 25 个标的，列出 25 个', '5 个分组',
      '仅为因子值，不含任何结果或收益。此列表仅供诊断，不构成交易建议。', '显示所列全部 25 个标的', '…… 排名 10 与排名 16 之间的 5 个标的未显示 ……', '排名', '因子值', '分组', '信号延迟固定预测周期、改用更早的信号']) assert.ok(html.includes(copy), copy)
    assert.doesNotMatch(html, /IC by signal delay|Latest cross-section|Show all|Bars observed|Factor values only|not shown/)
    const all = view(true, { ...crossSection(), split: null })
    assert.ok(all.includes('只显示所列的前 10 与后 10 个标的'))
    assert.ok(all.includes('不在已评估的数据划分内'))
    assert.equal((renderToStaticMarkup(<FactorTearSheet study={olderRun(tearStudy(), 'null')} />).match(/本次运行的 Judge 未发布此证据。/g) ?? []).length, 2)
  } finally { setLanguage('en') }
})
