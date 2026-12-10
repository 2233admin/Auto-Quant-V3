import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderGallery, summarize } from '../scripts/gallery-page.mjs'

const widths = [1440, 900, 800]
const manifest = {
  createdAt: '2026-12-10T03:00:00.000Z',
  target: 'http://localhost:5181',
  lang: 'zh-CN',
  theme: 'dark',
  widths,
  routes: [
    {
      id: 'shell', title: 'Shell', query: null, problems: [], unreached: [],
      surfaces: [
        { id: 'palette', label: '搜索', kind: 'surface', shots: { 1440: { file: 'shell/palette@1440.png' }, 900: { file: 'shell/palette@900.png' } } },
      ],
    },
    {
      id: 'factors', title: '因子库', query: '?view=factors', problems: [],
      unreached: [{ key: 'main dialog.adialog "归档因子"', widths: [1440, 900] }],
      surfaces: [
        { id: 'page', label: '因子库', kind: 'page', shots: { 1440: { file: 'factors/page@1440.png' }, 900: { file: 'factors/page@900.png' }, 800: { file: 'factors/page@800.png' } } },
        { id: 'factor-filter', label: '筛选与排序', kind: 'surface', shots: { 1440: { file: 'factors/factor-filter@1440.png' }, 900: { file: 'factors/factor-filter@900.png', problem: 'did not close (Escape, then the trigger again)' } } },
        { id: 'help-a1b2c3', label: '关于冻结的问题', kind: 'help', shots: { 1440: { file: 'factors/help-a1b2c3@1440.png' } } },
      ],
    },
    {
      id: 'runs', title: '运行记录', query: '?view=runs', problems: [{ width: 800, problem: 'still loading after 15 s' }], unreached: [],
      surfaces: [
        { id: 'page', label: '运行记录', kind: 'page', shots: { 1440: { file: 'runs/page@1440.png' } } },
        { id: 'run-columns', label: '列', kind: 'surface', shots: { 1440: { problem: 'did not open within 3 s' }, 900: { note: 'opener disabled: Read-only session' } } },
      ],
    },
  ],
}

const html = renderGallery(manifest)
const sectionOf = (id: string) => {
  const start = html.indexOf(`<section class="route" id="r-${id}">`)
  assert.ok(start >= 0, `section for ${id}`)
  return html.slice(start, html.indexOf('</section>', start))
}

test('the summary counts real routes, secondary surfaces, screenshots, unreached surfaces and failures', () => {
  assert.deepEqual(summarize(manifest), { routes: 2, surfaces: 4, screenshots: 9, unreached: 1, failures: 3 })
  for (const [term, value] of [['路由', 2], ['次级界面', 4], ['截图', 9], ['未打开的界面', 1], ['失败', 3]] as const) {
    assert.match(html, new RegExp(`<dt>${term}</dt><dd>${value}</dd>`))
  }
})

test('routes are grouped in manifest order, shell first, each listing its surfaces in the index', () => {
  const order = ['shell', 'factors', 'runs'].map((id) => html.indexOf(`id="r-${id}"`))
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), 'sections in order')
  const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'))
  assert.match(nav, /href="#r-factors">因子库<\/a> <small class="rid">factors<\/small> <span class="badge">1<\/span><ol><li><a href="#s-factors--factor-filter">factor-filter<\/a>/)
  assert.ok(nav.indexOf('#s-factors--factor-filter') < nav.indexOf('#s-factors--help-a1b2c3'))
  assert.ok(!nav.includes('#s-factors--page'), 'the page itself is not listed as a surface')
  assert.ok(sectionOf('factors').includes('id="s-factors--factor-filter"'))
})

test('every screenshot is linked by the relative path the manifest gives, never an absolute one', () => {
  const sources = [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1])
  assert.equal(sources.length, 9)
  assert.ok(sources.includes('factors/factor-filter@900.png'))
  assert.ok(sources.every((src) => !/^([a-z]+:|\/)/i.test(src)), sources.join(', '))
  assert.match(html, /<a class="thumb" href="shell\/palette@1440.png"><img src="shell\/palette@1440.png"/)
  assert.doesNotMatch(html, /<(link|script)[^>]+(src|href)="http/, 'no external assets')
  assert.match(html, /<html lang="zh-CN">/)
})

test('a surface row has one cell per width, in order, and says where it was not shown', () => {
  const row = sectionOf('factors').match(/<div class="surface" id="s-factors--factor-filter">.*?<\/div><\/div>/s)?.[0] ?? ''
  assert.deepEqual([...row.matchAll(/<figcaption>(\d+)<\/figcaption>/g)].map((m) => Number(m[1])), widths)
  assert.match(row, /未显示<\/div><figcaption>800/)
  assert.match(row, /class="shot is-failed".*did not close \(Escape, then the trigger again\)/s)
  assert.match(sectionOf('factors'), /<code>help-a1b2c3<\/code> <span class="tag">帮助<\/span>/)
})

test('unreached surfaces and failures are listed at the top and beside their route, escaped', () => {
  const top = html.slice(html.indexOf('<section class="summary">'), html.indexOf('</section>'))
  assert.match(top, /<ul class="all-unreached"><li><a href="#r-factors">因子库<\/a> <small class="rid">factors<\/small> <code>main dialog.adialog &quot;归档因子&quot;<\/code> <span class="widths">1440, 900<\/span>/)
  assert.match(top, /<ul class="all-failures">.*runs.*800: still loading after 15 s.*run-columns.*1440: did not open within 3 s/s)
  assert.match(sectionOf('factors'), /<h3>未打开的界面<\/h3><ul><li><code>main dialog.adialog &quot;归档因子&quot;<\/code>/)
  assert.ok(!sectionOf('runs').includes('未打开的界面'))
  assert.match(sectionOf('runs'), /opener disabled: Read-only session/)
})
