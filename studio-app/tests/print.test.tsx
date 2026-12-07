import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrintHeader, printAction } from '../src/components/PrintAction'
import { ActionRow } from '../src/components/workbench'
import { setLanguage } from '../src/i18n'

// Issue #88: the Factor result page prints (or saves as PDF) through the browser's own print dialog.

const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')

test('the print action renders as a result-bar button in English and Chinese', () => {
  for (const [language, label] of [['en', 'Print / save as PDF'], ['zh', '打印 / 存为 PDF']] as const) {
    setLanguage(language)
    try {
      const html = renderToStaticMarkup(<ActionRow secondary={[printAction()]} />)
      assert.match(html, /<button/)
      assert.ok(html.includes(label), `${language}: ${html}`)
    } finally { setLanguage('en') }
  }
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
  const css = readFileSync(join(pkg, 'src/print.css'), 'utf8')
  const start = css.indexOf('@media print {')
  assert.ok(start > 0, '@media print block')
  const screen = css.slice(0, start)
  const paper = css.slice(start)
  assert.match(screen, /\.print-header\s*\{\s*display:\s*none;\s*\}/)
  const shell = paper.match(/^\s*\.skip, \.rail, \.top, \.tabbar,[^{]*\{\s*display:\s*none !important;\s*\}/m)
  assert.ok(shell, 'shell hidden in print')
  assert.match(paper, /\.print-header\s*\{\s*display:\s*block !important;/)
  assert.match(paper, /@page\s*\{\s*margin:/)
  const main = readFileSync(join(pkg, 'src/main.tsx'), 'utf8')
  assert.ok(main.lastIndexOf("import './print.css'") > main.lastIndexOf("import './design/"), 'print.css loads after the screen layers')
  const factor = readFileSync(join(pkg, 'src/pages/Factor.tsx'), 'utf8')
  assert.ok(factor.includes('printAction()') && factor.includes('<PrintHeader'), 'Factor page wires the action and header')
})
