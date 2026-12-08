import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'

// test:ui starts each bundled test from the repository root. Run the real CLI
// in a disposable Studio source tree so the examples never enter the app.
const cli = resolve('studio-app/scripts/check-styles.mjs')
function check(files: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), 'studio-styles-'))
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(cwd, 'src', name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, source)
    }
    const result = spawnSync(process.execPath, [cli], { cwd, encoding: 'utf8' })
    assert.ifError(result.error)
    return { status: result.status, output: result.stderr + result.stdout }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('the style guard accepts shared tokens, proper owners, and desktop media rules', () => {
  const result = check({
    'design/tokens.css': ':root { --ink: #aabbccdd; --shade: rgba(0,0,0,.3); --accent: oklch(50% 0 0); }',
    'components/ui/ui.css': '.ui-chip { height: var(--control-xs); } .ui-button { min-height: var(--control-md); }',
    'print.css': '@media print { .sheet { color: var(--ink) !important; } }',
    'motion/motion.css': '@media screen and (prefers-reduced-motion: reduce) { @supports (display: grid) { .panel { animation: none !important; } } }',
    'pages/page.css': `/* #root, .ui-button { height: 7px !important; color: #fff; } */
      @media (max-width: 1024px) { .panel { border-radius: var(--radius-card) var(--radius-card) 0 0; } }
      .help { border-radius: 50%; } .panel button { min-height: var(--control-sm); }
      .ui-select > svg, .ui-button::after, .panel:has(button) { height: 12px; }
      #fff, #rooted { content: 'rgb(0 0 0) #abc !important'; filter: url(#abc); }`,
    'components/ui/Select.tsx': 'const select = <select />',
    'components/ui/DateField.tsx': 'const date = <input type="datetime-local" className="btn legacy-example" />',
    'pages/Page.tsx': `const text = '<select className="btn old" />'; // <input type="date" />
      const page = <><Select /><DateRange precision="date" /><Button className="btn-toolbar" /></>`,
  })
  assert.equal(result.status, 0, result.output)
})

test('the style guard reports offending lines and repairs, including in similarly named files', () => {
  const result = check({
    'pages/page.css': `.card { border-radius: 7px; }
      .card { border-radius: var(--radius-tile, 9px); }
      .ok,
      #root > .card { padding: 0; }
      .panel :is(.ui-select, .ui-date-input) { height: var(--control-md); }
      .panel button:hover { min-height: 25px; }
      @media screen and
        (max-width: 1023.5px) { .card { margin: 0; } }
      .card { --pa-old: var(--ink); }
      .card { color: var(--pa-ink); }
      .card { background: linear-gradient(var(--ink),
        oklch(45% 0 0)); }
      .card { --wash: var(--ink, RGB(1 2 3)); }`,
    'components/ui/ui.css': '.ui-button { height: 17px; }',
    'pages/tokens.css': '.card { color: #abc; }\n.card { border-radius: 6px; }',
    'print.css': '.card { color: #abcd !important; }\n.card { border: 1px solid rgba(1,2,3,.5); }',
    'pages/print.css': '.card { color: var(--ink) !important; }',
    'motion/motion.css': `.one { transition: none !important; }
      @media not (prefers-reduced-motion: reduce) { .two { animation: none !important; } }
      @media (prefers-reduced-motion: reduce), screen { .three { animation: none !important; } }`,
    'components/motion/motion.css': '@media (prefers-reduced-motion: reduce) { .card { animation: none !important; } }',
    'design/tokens.css': '@media (max-width: 900px) { :root { --ink: #aabbcc; } }',
    'components/ui/Other.tsx': 'const native = <select />',
    'pages/Select.tsx': `const view = <>
      <select></select>
      <button className="abtn abtn--quiet" />
      <button className={'extra btn'} />
      <input type='date' />
      <input type={"datetime-local"} />
      </>`,
    'theme.ts': 'document.body.style.setProperty("--pa-ink", value)',
  })
  assert.equal(result.status, 1, result.output)
  const diagnostics = result.output.trim().split(/\r?\n/)
  function at(path: string, line: number, repair: RegExp) {
    const message = diagnostics.find(d => d.startsWith(`src/${path}:${line}:`))
    assert.ok(message, `expected ${path}:${line} in:\n${result.output}`)
    assert.match(message, repair)
  }
  at('pages/page.css', 1, /--radius-card\/tile\/option\/icon\/pill/)
  at('pages/page.css', 2, /--radius-/)
  at('pages/page.css', 4, /#root/)
  at('pages/page.css', 5, /ui\.css/)
  at('pages/page.css', 6, /--control-/)
  at('pages/page.css', 8, /1024/)
  at('pages/page.css', 9, /--pa-/)
  at('pages/page.css', 10, /--pa-/)
  at('pages/page.css', 12, /tokens\.css/)
  at('pages/page.css', 13, /tokens\.css/)
  at('components/ui/ui.css', 1, /--control-/)
  at('pages/tokens.css', 1, /tokens\.css/)
  at('pages/tokens.css', 2, /--radius-/)
  at('print.css', 1, /tokens\.css/)
  at('print.css', 2, /tokens\.css/)
  at('pages/print.css', 1, /!important/)
  for (const line of [1, 2, 3]) at('motion/motion.css', line, /!important/)
  at('components/motion/motion.css', 1, /!important/)
  at('design/tokens.css', 1, /1024/)
  at('components/ui/Other.tsx', 1, /Select/)
  at('pages/Select.tsx', 2, /Select/)
  at('pages/Select.tsx', 3, /Button/)
  at('pages/Select.tsx', 4, /Button/)
  at('pages/Select.tsx', 5, /DateField/)
  at('pages/Select.tsx', 6, /DateTimeField/)
  at('theme.ts', 1, /--pa-/)
})

test('only PageHeader may use legacy header classes', () => {
  for (const name of ['pg-head', 'library-title', 'wb-title-card', 'rp-lhead']) {
    const code = `<header className={'other ${name}'} />`
    const result = check({ 'components/ui/Other.tsx': code, 'components/ui/PageHeader.tsx': code })
    assert.equal(result.status, 1)
    assert.match(result.output, /Other\.tsx:1: Use <PageHeader>/)
    assert.doesNotMatch(result.output, /PageHeader\.tsx:/)
  }
})

test('native checkboxes belong to the UI library', () => {
  const code = `<input type={'checkbox'} />`
  const result = check({ 'pages/Other.tsx': code, 'components/ui/Checkbox.tsx': code })
  assert.equal(result.status, 1)
  assert.match(result.output, /Other\.tsx:1: Use <Checkbox>/)
  assert.doesNotMatch(result.output, /Checkbox\.tsx:/)
})

test('retired decoration classes are disallowed even in shared components', () => {
  const result = check({ 'components/ui/Marks.tsx': '<b className="mk" />;\n<i className={on ? "aux mkw" : "metric"} />' })
  assert.equal(result.status, 1)
  for (const line of [1, 2]) assert.match(result.output, new RegExp(`Marks\\.tsx:${line}: Remove the retired`))
})
