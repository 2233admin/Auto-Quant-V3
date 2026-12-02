import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// Studio is desktop-only (principal, 2026-12-02: "我们不需要手机版本"). The test runner bundles this file elsewhere, so
// paths are taken from the working directory (the package, or the repository root above it).
const pkg = existsSync(join(process.cwd(), 'scripts/cls-audit.cjs')) ? process.cwd() : join(process.cwd(), 'studio-app')

test('the Panda layer has no rule for a phone width', () => {
  const css = readFileSync(join(pkg, 'src/design/panda-align.css'), 'utf8')
  const narrow = [...css.matchAll(/@media[^{]*max-width:\s*(\d+)px/g)].filter((m) => Number(m[1]) < 1024).map((m) => m[0])
  assert.deepEqual(narrow, [], 'Studio has no phone layout; drop the rule instead of adding a phone-width media query')
})

test('the layout-shift audit only runs at desktop width', () => {
  const script = readFileSync(join(pkg, 'scripts/cls-audit.cjs'), 'utf8')
  const viewports = /const VIEWPORTS = (\[.*\])/.exec(script)
  assert.ok(viewports, 'scripts/cls-audit.cjs must declare VIEWPORTS on one line')
  for (const [name, width] of JSON.parse(viewports[1].replace(/'/g, '"')) as [string, number, number][]) {
    assert.ok(width >= 1280, `viewport ${name} is ${width}px wide; audit Studio at desktop width only (>= 1280px)`)
  }
})
