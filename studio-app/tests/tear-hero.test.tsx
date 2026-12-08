import { combobox } from './choiceMarkup'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics } from '../src/api'
import { setLanguage } from '../src/i18n'
import { FactorHero } from '../src/pages/GroupReturn'
import { readoutLayout, readoutX, TearGroupPlot, tearHeroSplits } from '../src/pages/TearGroupHero'
import type { TearPoint, TearSplit } from '../src/pages/tearSheetTypes'

/**
 * One published tear-sheet row dated `day`: group `q` (0-based) sits at `base + q / 100`; the spread at `base + 0.5`. The
 * timestamp is offset-less, as Core writes a tz-naive bar.
 */
const row = (day: string, n: number, base: number): TearPoint => ({
  timestamp: `${day}T00:00:00`, groupReturns: Array(n).fill(0), groupSizes: Array(n).fill(1), turnover: Array(n).fill(null), gross: 0, net: null, tradedNotional: 2,
  groupCumulative: Array.from({ length: n }, (_, q) => base + q / 100), grossCumulative: base + 0.5, netCumulative: null,
})
const split = (n: number, base: number, dates: string[]): TearSplit => ({
  observations: dates.length, shortSample: true, refusedBars: 0, totalRows: dates.length,
  quantileMeans: [], meanTurnover: [], longShortGross: { value: null, observations: 0, shortSample: true }, longShortNet: { value: null, observations: 0, shortSample: true },
  path: dates.map((d, i) => row(d, n, base + i / 10)), icDecay: [], autocorrelation: [],
})

/**
 * A cross-sectional Study with the legacy tertile curve and a tear sheet declaring `n` groups. Train starts at 1.1, validation
 * at 1.3; every test value is the 9.876543 sentinel dated 2099, which must never render before the audit gate opens.
 */
function heroStudy(n = 5): FactorDiagnostics {
  return {
    run: { id: 'run-hero' },
    protocol: { primaryHorizon: 1, testRole: 'sealed', semantics: {}, splits: { splits: { validation: { start: '2024-02-01', end: '2024-02-28' } } } },
    summary: { validation: { meanRankIc: 0.12 }, testAudit: { meanRankIc: 0.5 } },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] },
    quantileEvidence: { status: 'available' },
    quantilePath: { cumulative: { horizon: 1, totalRows: 2, points: [
      { timestamp: '2024-01-01', split: 'train', high: 1.05, middle: 1, low: 0.95, spread: 1.1 },
      { timestamp: '2024-02-01', split: 'validation', high: 1.2, middle: 1.1, low: 0.9, spread: 1.3 },
    ] } },
    spreadSummary: { status: 'available', basis: 'Gross per-bar spread.', splits: [{ split: 'validation', totalReturn: 0.2, maximumDrawdown: -0.1 }] },
    horizonProfile: [],
    tearSheet: { schemaVersion: 1, status: 'available', reason: null, quantiles: n, primaryHorizon: 1, maximumLag: 1, minimumSampleBars: 20, outcome: 'forward-return', costModel: null,
      splits: {
        train: split(n, 1.1, ['2023-01-02', '2023-01-03', '2023-01-04']),
        validation: split(n, 1.3, ['2024-02-01', '2024-02-02', '2024-02-05']),
        test: { ...split(n, 0, ['2099-12-01', '2099-12-02']), path: ['2099-12-01', '2099-12-02'].map(d => ({ ...row(d, n, 9.876543), grossCumulative: 9.876543 })) },
      } },
  } as unknown as FactorDiagnostics
}
const legacy = (s: FactorDiagnostics) => { const copy = { ...s }; delete copy.tearSheet; return copy }
const legendNames = (html: string) => [...html.matchAll(/<span class="legend-item"><svg[^>]*>[\s\S]*?<\/svg><span>([^<]*)<\/span><\/span>/g)].map(m => m[1])
const numericHeaders = (html: string) => [...html.matchAll(/<th scope="col" class="r">([^<]*)<\/th>/g)].map(m => m[1])
const plot = (s: FactorDiagnostics, n: number) => renderToStaticMarkup(<TearGroupPlot rows={s.tearSheet!.splits!.validation!.path} quantiles={n} split="validation" spreadName="Long-short gross" width={600} height={260} label="Groups" />)

for (const n of [5, 10]) {
  test(`a ${n}-group Study draws ${n} group indices plus the long-short gross index from the validation tear-sheet path`, () => {
    const s = heroStudy(n)
    assert.deepEqual(tearHeroSplits(s), ['train', 'validation'])
    const html = renderToStaticMarkup(<FactorHero study={s} />)
    const names = Array.from({ length: n }, (_, q) => `Q${q + 1}`)
    assert.deepEqual(legendNames(html), [...names, `Long-short gross (Q${n} minus Q1)`])
    assert.deepEqual(numericHeaders(html), [...names, 'Long-short gross'])
    // Validation is the default split: its first row is drawn, Q1 at 1.300 and Qn at 1.3 + (n-1)/100; train values are not.
    assert.equal(combobox(html, 'Hero chart split').text, 'Validation')
    assert.ok(html.includes('2024-02-01') && !html.includes('2023-01-02'))
    assert.ok(html.includes(`${(1.3 + (n - 1) / 100).toFixed(3)}×`))
    assert.match(html, new RegExp(`${n} groups, as declared by the Study\\. Drawn: the Validation split\\. Each split&#x27;s index restarts at 1, unlike the three-group curve, which runs continuously across splits\\.`))
    assert.match(html, /Three-group long-short · validation · development/)
    assert.doesNotMatch(html, /Low group|High group|Long-short \(high minus low\)/)
    // The drawing: one path per group and one signed long-short curve, N + 1 series.
    const svg = plot(s, n)
    assert.equal((svg.match(/data-series="Q\d+"/g) ?? []).length, n)
    // The axis ends name the first and last published dates, as the data table does.
    assert.deepEqual([...svg.matchAll(/class="ax faint"[^>]*>([^<]*)</g)].map(m => m[1]), ['2024-02-01', '2024-02-05'])
    assert.match(html, /<tr><td class="mono">2024-02-01<\/td>[\s\S]*<tr><td class="mono">2024-02-05<\/td>/)
    assert.equal((svg.match(/data-testid="signed-curve"/g) ?? []).length, 1)
    // The data table is the drawn series (exempt from the metric audit by its caption); the chips keep their catalogue ids.
    const rest = html.replace(/<table class="tbl"><caption class="small muted">Compounded group growth multiples[\s\S]*?<\/table>/, '')
    assert.deepEqual(numericHeaders(rest), [])
    for (const id of ['spreadTotalReturn', 'spreadMaxDrawdown', 'tearGroupGrowth', 'tearLongShort']) assert.ok(html.includes(`data-metric="${id}"`), id)
  })
}

test('three groups, an unpublished or unavailable tear sheet, a legacy Run and a risk outcome keep the tertile hero unchanged', () => {
  const expected = renderToStaticMarkup(<FactorHero study={legacy(heroStudy())} />)
  assert.match(expected, /Low group/)
  assert.deepEqual(numericHeaders(expected), ['Low', 'Middle', 'High', 'Long-short'])
  const cases: [string, (s: FactorDiagnostics) => void][] = [
    ['three groups', s => { s.tearSheet!.quantiles = 3 }],
    ['not published', s => { s.tearSheet = { schemaVersion: 1, status: 'not-published', reason: null } }],
    ['protocol unavailable', s => { s.tearSheet = { schemaVersion: 1, status: 'protocol-unavailable', reason: 'cross-sectional-population-required' } }],
    ['legacy Run', s => { delete s.tearSheet }],
    ['risk outcome', s => { s.tearSheet!.outcome = 'forward-realized-volatility' }],
    ['other declared count', s => { s.tearSheet!.quantiles = 4 }],
  ]
  for (const [name, edit] of cases) {
    const s = heroStudy()
    edit(s)
    assert.deepEqual(tearHeroSplits(s), [], name)
    assert.equal(renderToStaticMarkup(<FactorHero study={s} />), expected, name)
  }
  // Without group evidence (temporal scoring, or none published) the hero stays the Rank IC chart even beside a tear sheet.
  for (const edit of [(s: FactorDiagnostics) => { s.quantileEvidence.status = 'unavailable' }, (s: FactorDiagnostics) => { s.predictionUniverse.evaluationMode = 'single-asset-temporal' }]) {
    const s = heroStudy()
    edit(s)
    const html = renderToStaticMarkup(<FactorHero study={s} />)
    assert.equal(html, renderToStaticMarkup(<FactorHero study={legacy(s)} />))
    assert.doesNotMatch(html, /declared by the Study/)
  }
})

test('the test split is offered and drawn only once the shared audit gate opens', () => {
  const sealed = heroStudy()
  const html = renderToStaticMarkup(<FactorHero study={sealed} />)
  assert.doesNotMatch(html, /2099-|9\.877/)
  assert.deepEqual(tearHeroSplits(sealed), ['train', 'validation'])
  // With only a test path to draw, a sealed Study falls back to the tertile hero instead of exposing test values.
  const onlyTest = heroStudy()
  onlyTest.tearSheet!.splits!.train!.path = []
  onlyTest.tearSheet!.splits!.validation!.path = []
  assert.deepEqual(tearHeroSplits(onlyTest), [])
  assert.doesNotMatch(renderToStaticMarkup(<FactorHero study={onlyTest} />), /2099-|9\.877|declared by the Study/)
  // Gate open: the test option appears, but validation stays the default and no test value is drawn until chosen.
  const visible = heroStudy()
  visible.protocol.testRole = 'visible-diagnostic'
  assert.deepEqual(tearHeroSplits(visible), ['train', 'validation', 'test'])
  const open = renderToStaticMarkup(<FactorHero study={visible} />)
  assert.equal(combobox(open, 'Hero chart split').text, 'Validation')
  assert.doesNotMatch(open, /2099-|9\.877/)
  // A Run without its test audit keeps the gate shut even under a visible-diagnostic protocol.
  delete visible.summary.testAudit
  assert.deepEqual(tearHeroSplits(visible), ['train', 'validation'])
})

test('a null group or spread value is a gap in the line and a dash in the table, never zero', () => {
  const s = heroStudy()
  const path = s.tearSheet!.splits!.validation!.path
  path[1].groupCumulative[2] = null
  path[1].grossCumulative = null
  path[2].groupCumulative = path[2].groupCumulative.slice(0, 4)
  const html = renderToStaticMarkup(<FactorHero study={s} />)
  const cells = [...html.matchAll(/<tr><td class="mono">2024-02-02<\/td>([\s\S]*?)<\/tr>/g)][0][1]
  assert.deepEqual([...cells.matchAll(/<td class="r mono">([^<]*)<\/td>/g)].map(m => m[1]), ['1.400×', '1.410×', '—', '1.430×', '1.440×', '—'])
  // A missing fifth value in the last row is a dash too.
  assert.match(html, /<tr><td class="mono">2024-02-05<\/td>(<td class="r mono">[^<]*<\/td>){4}<td class="r mono">—<\/td>/)
  assert.doesNotMatch(html, /0\.000×/)
  const svg = plot(s, 5)
  const d = (name: string) => new RegExp(`<path data-series="${name}" d="([^"]*)"`).exec(svg)?.[1] ?? ''
  // Q3 restarts after its gap; Q1 is one unbroken run; Q5 stops before its missing last value.
  assert.equal(d('Q3').match(/M/g)?.length, 2)
  assert.equal(d('Q1').match(/M/g)?.length, 1)
  assert.equal(d('Q5').match(/[ML]/g)?.length, 2)
  // The spread's null splits it into two single-point runs, which draw nothing rather than a line through zero.
  assert.equal((svg.match(/data-testid="signed-curve"/g) ?? []).length, 0)
})

test('the ten-group hover readout stays inside the plot wherever its text-sized box fits', () => {
  const groups = Array.from({ length: 10 }, (_, q) => `Q${q + 1}: 1.234×`)
  const box = readoutLayout('2024-03-28 · Validation', 'Q10 − Q1 spread: 1.145×', groups)
  // Ten groups, pointer mid-plot: flipping left of the pointer alone would place the box at a negative x.
  for (const [W, px] of [[480, 250], [480, 70], [480, 460], [360, 180]]) {
    assert.ok(box.width <= W, `box ${box.width} wider than plot ${W}`)
    const x = readoutX(px, W, box.width)
    assert.ok(x >= 0 && x + box.width <= W, `W ${W}, pointer ${px}: x ${x}, width ${box.width}`)
  }
  const source = readFileSync(resolve(process.cwd(), 'studio-app/src/pages/TearGroupHero.tsx'), 'utf8')
  assert.match(source, /const bx = hover !== null \? readoutX\(x\(hover\), W, boxW\) : 0/)
})

test('the three-group hero readout (176 px) stays inside a narrow plot', () => {
  // W = 240, pointer at x = 120: flipping left of the pointer alone would place the box at x = -68.
  for (const [W, px] of [[200, 100], [240, 120], [300, 150], [320, 200], [480, 250], [480, 70], [480, 460]]) {
    const x = readoutX(px, W, 176)
    assert.ok(x >= 0 && x + 176 <= W, `W ${W}, pointer ${px}: x ${x}`)
  }
  assert.equal(readoutX(120, 240, 176), 0)
  // With room on the right the box sits right of the pointer; near the right margin it flips to its left, as before.
  assert.equal(readoutX(100, 600, 176), 112)
  assert.equal(readoutX(500, 600, 176), 312)
  const source = readFileSync(resolve(process.cwd(), 'studio-app/src/pages/GroupReturn.tsx'), 'utf8')
  assert.match(source, /const boxW = 176\r?\n/)
  assert.match(source, /const bx = hover !== null \? readoutX\(x\(t\[hover\]\), W, boxW\) : 0/)
})

test('Chinese copy names the declared count, the drawn split and the per-split restart', () => {
  setLanguage('zh')
  try {
    const html = renderToStaticMarkup(<FactorHero study={heroStudy(10)} />)
    for (const copy of ['10 个分组，由 Study 声明。当前绘制：验证集。每个划分的指数都从 1 重新开始；三分组曲线则跨划分连续累计。', '多空毛收益（Q10 减 Q1）', '证据划分', '主图的数据划分', '三分组多空 · 验证集 · 开发', '分组累计收益', '各分组复合增长倍数']) assert.ok(html.includes(copy), copy)
    assert.doesNotMatch(html, /declared by the Study|Evidence split|Long-short gross|Three-group/)
  } finally { setLanguage('en') }
})
