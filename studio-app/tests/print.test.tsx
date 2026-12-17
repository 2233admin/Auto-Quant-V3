import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrintHeader, printAction } from '../src/components/PrintAction'
import { CountupFace } from '../src/components/motion/AnimatedValue'
import { ActionRow } from '../src/components/workbench'
import { setLanguage } from '../src/i18n'
import { TearSheetPlot } from '../src/pages/TearSheetPlot'

// Issue #88: the Factor result page prints (or saves as PDF) through the browser's own print dialog.

const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')
const printCss = () => readFileSync(join(pkg, 'src/print.css'), 'utf8')

/** The rules inside `@media print`, comments removed, selector lists split at top-level commas. */
function paperRules(): { selectors: string[]; body: string }[] {
  const css = printCss().replace(/\/\*[\s\S]*?\*\//g, '')
  const start = css.indexOf('@media print {')
  assert.ok(start > 0, '@media print block')
  const inner = css.slice(css.indexOf('{', start) + 1, css.lastIndexOf('}'))
  return [...inner.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => {
    const selectors: string[] = []
    let depth = 0, current = ''
    for (const ch of head) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ',' && depth === 0) { selectors.push(current.trim()); current = '' } else current += ch
    }
    selectors.push(current.trim())
    return { selectors: selectors.map((s) => s.replace(/\s+/g, ' ')), body }
  })
}

const SCOPE = '.wb-shell:has(.print-header)'
/** App chrome and screen-only motion that every page may drop on paper: none of them holds page content. */
const GLOBAL_HIDES = new Set([
  '.skip', '.rail', '.top', '.tabbar', '.assistant-ask', '.assistant-drawer', '.jobdock', '.palette', ".wb-split[role='separator']",
  '.countup > .countup-frame', '.countup > .countup-reserve', '.mo-collapse:not([data-open])',
])

test('the print action shows a short label and keeps the full name for keyboard and screen-reader users', () => {
  for (const [language, label, name] of [['en', 'Print', 'Print / save as PDF'], ['zh', '打印', '打印 / 另存为 PDF']] as const) {
    setLanguage(language)
    try {
      const html = renderToStaticMarkup(<ActionRow secondary={[printAction()]} />)
      const button = /<button[^>]*>([^<]*)<\/button>/.exec(html)
      assert.ok(button, html)
      assert.equal(button[1], label, `${language}: visible label`)
      assert.ok(button[0].includes(`aria-label="${name}"`), `${language}: accessible name: ${html}`)
      const title = /title="([^"]*)"/.exec(button[0])?.[1] ?? ''
      assert.ok(title.startsWith(name), `${language}: tooltip starts with the full name: ${title}`)
    } finally { setLanguage('en') }
  }
})

test('the Chinese print label and its tooltip name the PDF option the same way', () => {
  const zh = JSON.parse(readFileSync(join(pkg, 'src/locales/zh-CN.json'), 'utf8')) as Record<string, string>
  setLanguage('zh')
  try {
    const action = printAction()
    const term = /另存为 PDF|存储为 PDF|存为 PDF/
    const named = term.exec(action.ariaLabel ?? '')?.[0]
    assert.ok(named, `accessible name names the PDF option: ${action.ariaLabel}`)
    const quoted = /“([^”]*)”/.exec(action.title ?? '')?.[1]
    assert.equal(quoted, named, `tooltip quotes the option the label names: ${action.title}`)
    assert.ok(!Object.values(zh).some((v) => /存储为 PDF|(?<!另)存为 PDF/.test(v)), 'one term for the PDF option across the catalogue')
  } finally { setLanguage('en') }
})

test('the print action opens the browser print dialog', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let calls = 0
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { print: () => { calls += 1 } } })
  try {
    printAction().onClick!()
  } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window }
  assert.equal(calls, 1)
})

test('the print-only header names the Run the sheet came from', () => {
  const identity = { project: 'demo-desk', runId: 'run-20261201T000000Z-abc123', studyId: 'study-momentum', inputHash: 'sha256:in42', studyHash: 'sha256:st42', sourceHash: 'sha256:src42' }
  const url = 'http://127.0.0.1:8873/#/factor?run=run-20261201T000000Z-abc123'
  const html = renderToStaticMarkup(<PrintHeader title="Factor evidence" identity={identity} url={url} />)
  assert.match(html, /class="print-header"/)
  for (const value of Object.values(identity)) assert.ok(html.includes(value), value)
  assert.ok(html.includes(url.replace(/&/g, '&amp;')), 'page address')
  for (const label of ['Project', 'Run', 'Study', 'Input hash', 'Study hash', 'Candidate source hash', 'Page address']) assert.ok(html.includes(`<dt>${label}</dt>`), label)

  setLanguage('zh')
  try {
    const zh = renderToStaticMarkup(<PrintHeader title="Factor evidence" identity={{ project: 'demo-desk', runId: 'run-1', studyId: 'study-1' }} url={url} />)
    assert.ok(zh.includes('<dt>页面地址</dt>'), zh)
    assert.ok(zh.includes('run-1') && zh.includes('study-1'))
    assert.ok(!zh.includes('sha256'), 'absent hashes print no row')
  } finally { setLanguage('en') }
})

test('the print stylesheet hides the app shell on paper and the Run header on screen', () => {
  const css = printCss()
  const start = css.indexOf('@media print {')
  assert.ok(start > 0, '@media print block')
  const screen = css.slice(0, start)
  assert.match(screen, /\.print-header\s*\{\s*display:\s*none;\s*\}/)
  const rules = paperRules()
  const shell = rules.find((r) => r.selectors.includes('.rail') && r.selectors.includes('.top'))
  assert.ok(shell && /display:\s*none !important/.test(shell.body), 'shell hidden in print')
  assert.ok(rules.some((r) => r.selectors.includes(`${SCOPE} .print-header`) && /display:\s*block !important/.test(r.body)), 'Run header shown on paper')
  assert.match(css, /@page\s*\{\s*margin:/)
  const main = readFileSync(join(pkg, 'src/main.tsx'), 'utf8')
  assert.ok(main.lastIndexOf("import './print.css'") > main.lastIndexOf("import './design/"), 'print.css loads after the screen layers')
  const factor = readFileSync(join(pkg, 'src/pages/Factor.tsx'), 'utf8')
  assert.ok(factor.includes('printAction()') && factor.includes('<PrintHeader'), 'Factor page wires the action and header')
})

test('on paper only a page that renders PrintHeader loses its controls; every other page keeps its buttons and links', () => {
  const offenders: string[] = []
  for (const { selectors, body } of paperRules()) {
    if (!/display:\s*none|visibility:\s*hidden/.test(body)) continue
    for (const selector of selectors) {
      if (selector.startsWith(`${SCOPE} `) || selector.startsWith(`${SCOPE}>`) || selector.startsWith(`${SCOPE} >`) || GLOBAL_HIDES.has(selector)) continue
      offenders.push(selector)
    }
  }
  assert.deepEqual(offenders, [], `Every print rule that hides something must start with "${SCOPE} " so only the page that opted in loses it; a page that did not opt in (Evolution's prompt names, wiki links) would print without the words inside its buttons. App chrome that holds no page content goes in GLOBAL_HIDES instead.`)
  // The selectors the review found unscoped are now scoped.
  const scoped = paperRules().flatMap((r) => r.selectors).filter((s) => s.startsWith(SCOPE))
  for (const name of ['.wb-link', '.linklike', "button:not([role='tab'])", 'select']) assert.ok(scoped.some((s) => s.includes(name)), `${name} hidden only under the scope`)
})

test('paper is black on white from the print block of tokens.css; the print stylesheet uses colour tokens, not literals', () => {
  const css = printCss().replace(/\/\*[\s\S]*?\*\//g, '')
  assert.deepEqual(css.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? [], [], 'print.css uses var(--…) only; a paper colour goes in the @media print block of src/design/tokens.css')
  const tokens = readFileSync(join(pkg, 'src/design/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const paper = /@media print \{\s*:root,\s*:root\[data-theme\] \{([^}]*)\}/.exec(tokens)
  assert.ok(paper, 'tokens.css holds one paper token block that wins over either theme')
  assert.match(paper[1], /--bg: #ffffff;/)
  assert.match(paper[1], /--text: #000000;/)
})

test('a count-up printed mid-count shows the value it counts to, never a frame or the previous value', () => {
  // Mid-count: the final span holds the new value; the reserve (the old, wider value) only holds the box.
  const html = renderToStaticMarkup(<CountupFace value="0.1305" frame="0.0993" reserve="0.0766" />)
  assert.match(html, /<span class="countup-final" aria-hidden="true">0\.1305<\/span>/)
  assert.match(html, /<span class="countup-reserve" aria-hidden="true">0\.0766<\/span>/)
  assert.match(html, /<span class="mo-sr">0\.1305<\/span>/)
  assert.match(renderToStaticMarkup(<CountupFace value="0.1305" frame={null} reserve="" />), /^<span class="countup"><span class="countup-final">0\.1305<\/span><\/span>$/)
  // Paper shows only the final span.
  const rules = paperRules()
  const hidden = rules.filter((r) => /display:\s*none/.test(r.body)).flatMap((r) => r.selectors)
  for (const part of ['.countup > .countup-frame', '.countup > .countup-reserve']) assert.ok(hidden.includes(part), `${part} hidden on paper`)
  assert.ok(rules.some((r) => r.selectors.includes('.countup > .countup-final') && /visibility:\s*visible !important/.test(r.body)), 'final span visible on paper')
})

test('the pane closing note, the Run warning, prints with the section before it', () => {
  const factor = readFileSync(join(pkg, 'src/pages/Factor.tsx'), 'utf8')
  assert.match(factor, /<p className="[^"]*\bfr-note\b[^"]*">\s*<DiagnosticText value=\{study\.warning\} \/>/, 'the note carries the fr-note hook')
  const rules = paperRules()
  // Chrome honours break-before: avoid only against a sibling: the tab wrappers give way so the sections and the note share one flow.
  assert.ok(rules.some((r) => r.selectors.includes(`${SCOPE} :is(.wb-tabs, .wb-tabpanel)`) && /display:\s*contents !important/.test(r.body)), 'tab wrappers flattened on paper')
  assert.ok(rules.some((r) => r.selectors.includes(`${SCOPE} .fr-note`) && /break-before:\s*avoid/.test(r.body) && /break-inside:\s*avoid/.test(r.body)), 'note kept with what precedes it')
})

test('the tear-sheet plot scales on paper: its svg carries a viewBox of its drawn size', () => {
  const html = renderToStaticMarkup(<TearSheetPlot width={640} height={185} labels={['a', 'b']} series={[{ name: 's', values: [1, 2] }]} />)
  assert.match(html, /<svg[^>]*viewBox="0 0 640 185"/)
  // ChartCard draws it as a direct child of .wb-chart-fill; that rule only scales an svg that has a viewBox.
  assert.ok(paperRules().some((r) => r.selectors.includes('.wb-chart-fill > svg') && /max-width:\s*100% !important/.test(r.body)), 'print scales the chart svg down to the paper column')
})
