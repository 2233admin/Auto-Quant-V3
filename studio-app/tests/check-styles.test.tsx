import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

// `pnpm check:styles` (scripts/check-styles.cjs): every colour, spacing step, type size and corner comes from
// src/design/tokens.css. Each sample below is a stylesheet the lint is given on the command line.
const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')
const dir = mkdtempSync(join(tmpdir(), 'check-styles-'))
after(() => rmSync(dir, { recursive: true, force: true }))

function lint(name: string, css: string) {
  const file = join(dir, name)
  writeFileSync(file, css)
  const run = spawnSync(process.execPath, [join(pkg, 'scripts/check-styles.cjs'), file], { encoding: 'utf8' })
  return { status: run.status, out: run.stdout + run.stderr }
}

test('a stylesheet that only references tokens passes', () => {
  const { status, out } = lint('ok.css', `
.card { padding: var(--space-3) var(--space-4); gap: var(--space-2); margin: 0 auto; border: 1px solid var(--pa-border);
  border-radius: var(--radius-float); background: var(--pa-card); color: var(--text); font: var(--type-body); }
.card small { font-size: var(--size-label); line-height: var(--leading-label); }
.seg { padding: 1px; gap: 1px; }
.dot { border-radius: 50%; }
.topo { mask-image: linear-gradient(to bottom, transparent, black 40%); }
.row { --edge: var(--line-strong); }
`)
  assert.equal(status, 0, out)
  assert.match(out, /styles ok/)
})

const failing: [rule: string, css: string, fix: RegExp][] = [
  ['literal colour', '.a { color: #ffffff; }', /literal colour; use a colour token/],
  ['literal colour in a gradient', '.a { background: linear-gradient(90deg, transparent, rgb(255 255 255 / 0.4)); }', /literal colour; use a colour token/],
  ['colour kept in a local custom property', '.a { --shade: rgb(0 0 0 / 50%); }', /add it to src\/design\/tokens\.css/],
  ['off-scale spacing', '.a { padding: 6px var(--space-2); }', /off-scale spacing 6px; use var\(--space-1\|2\|3\|4\|6\|8\)/],
  ['literal type size', '.a { font-size: 13px; }', /literal type size; use a type token/],
  ['literal line height', '.a { line-height: 18px; }', /literal type size; use a type token/],
  ['literal sizes beside a font-family token', '.a { font: 400 11px/16px var(--font-sans); }', /literal type size; use a type token/],
  ['rounded corner', '.a { border-radius: 999px; }', /corners are square .*var\(--radius-control\)/],
  ['token redefined outside tokens.css', ':root { --space-2: 10px; }', /redefines the design token --space-2; change it in src\/design\/tokens\.css/],
]

for (const [rule, css, fix] of failing) {
  test(`${rule} fails the lint and the message says how to fix it`, () => {
    const { status, out } = lint('bad.css', `/* sample */\n${css}\n`)
    assert.equal(status, 1, out)
    assert.match(out, /bad\.css:2 /, 'names the file and line')
    assert.match(out, fix)
    assert.match(out, /1 style problem\(s\)/)
  })
}
