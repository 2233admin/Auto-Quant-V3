import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FactorDiagnostics } from '../src/api'
import { setLanguage } from '../src/i18n'
import { IcOverTime, Quantiles } from '../src/pages/FactorCharts'
import { chartTextWidth } from '../src/pages/factorMath'
import { readoutLayout } from '../src/pages/TearGroupHero'

// English chart labels overprinted at 1440px (measured in Edge): "Low group" / "Middle group" under neighbouring quantile
// bars, and "Validation · selection" / "Test · visible audit" over the split windows of the IC-over-time chart. The charts
// render at 760px server-side (useChartWidth's first value), where both collisions occur with the demo Run's proportions.

const DAY = 864e5
const T0 = Date.UTC(2024, 0, 2)
const at = (i: number) => new Date(T0 + i * 3 * DAY).toISOString()

/** A long train window, then validation and test windows of a sixth of the path each, as in the demo Run. */
function chartStudy(): FactorDiagnostics {
  const points = Array.from({ length: 120 }, (_, i) => ({ timestamp: at(i), split: i < 80 ? 'train' : i < 100 ? 'validation' : 'test', rankIcH1: Math.sin(i) / 4 }))
  const summary = { meanRankIc: 0.08 }
  return {
    run: { id: 'run-labels' },
    protocol: {
      primaryHorizon: 1, horizons: [1], testRole: 'visible-diagnostic', semantics: {},
      splits: { splits: { train: { start: at(0), end: at(79) }, validation: { start: at(80), end: at(99) }, test: { start: at(100), end: at(119) } } },
    },
    summary: { validation: summary, testAudit: summary },
    predictionUniverse: { evaluationMode: 'cross-sectional', predictionAssets: ['A', 'B', 'C', 'D', 'E', 'F'] },
    horizonProfile: [{ horizon: 1, train: summary, validation: summary, test: summary }],
    icPath: { points, sampledRows: 120, totalRows: 120, sampling: 'every-row' },
    quantileEvidence: { status: 'available' },
    quantileSummary: (['train', 'validation', 'test'] as const).map((split, k) => ({ split, horizon: 1, low: -0.001 * (k + 1), middle: 0.0004, high: 0.002, highMinusLow: 0.003, monotonicity: 1, observations: 60 })),
  } as unknown as FactorDiagnostics
}

type Label = { x: number; y: number; text: string }
const texts = (html: string, cls: string): Label[] =>
  [...html.matchAll(new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)" text-anchor="middle" class="${cls}">([^<]*)</text>`, 'g'))].map(([, x, y, text]) => ({ x: Number(x), y: Number(y), text }))

/** Centred labels on one baseline, left to right, keep a gap of at least `gap` px between neighbours. */
function assertSpaced(labels: Label[], gap: number, what: string) {
  const rows = new Map<number, Label[]>()
  for (const l of labels) rows.set(l.y, [...(rows.get(l.y) ?? []), l])
  for (const row of rows.values()) {
    const sorted = [...row].sort((a, b) => a.x - b.x)
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]]
      const room = b.x - a.x - (chartTextWidth(a.text) + chartTextWidth(b.text)) / 2
      assert.ok(room >= gap, `${what}: "${a.text}" and "${b.text}" leave ${room.toFixed(1)}px between them`)
    }
  }
}

test('quantile bar names shorten instead of overprinting their neighbours', () => {
  const groupName = /^(Low|Middle|High)( group)?$|^[低中高]组?$/
  try {
    for (const [language, expected] of [['en', ['Low', 'Middle', 'High']], ['zh', ['低组', '中组', '高组']]] as const) {
      setLanguage(language)
      const names = texts(renderToStaticMarkup(<Quantiles study={chartStudy()} />), 'ax').filter((l) => groupName.test(l.text))
      assert.equal(names.length, 9, `${language}: three names under each of three splits`)
      assert.deepEqual([...new Set(names.map((l) => l.text))], [...expected], `${language}: the form that fits`)
      assertSpaced(names, 6, language)
    }
  } finally { setLanguage('en') }
})

test('IC-over-time split labels stay inside their window: one line, else stacked, else the name alone', () => {
  try {
    for (const [language, expected] of [
      ['en', [['Train · training'], ['Validation', 'selection'], ['Test', 'visible audit']]],
      ['zh', [['训练集 · 训练'], ['验证集 · 选择'], ['测试集', '可见审计']]],
    ] as const) {
      setLanguage(language)
      const html = renderToStaticMarkup(<IcOverTime study={chartStudy()} />)
      const windows = [...html.matchAll(/<g><rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*>(?:<\/rect>)?((?:<text[^>]*class="grp"[^>]*>[^<]*<\/text>)*)<\/g>/g)]
        .map(([, x, width, inner]) => ({ x: Number(x), width: Number(width), lines: texts(inner, 'grp') }))
      assert.deepEqual(windows.map((w) => w.lines.map((l) => l.text)), expected.map((e) => [...e]), language)
      for (const w of windows) {
        for (const line of w.lines) {
          const half = chartTextWidth(line.text) / 2
          assert.ok(line.x - half >= w.x && line.x + half <= w.x + w.width, `${language}: "${line.text}" inside its window`)
          assert.ok(line.y >= 13, `${language}: "${line.text}" is not cut by the top edge`)
        }
        if (w.lines.length === 2) assert.ok(w.lines[1].y - w.lines[0].y >= 17, `${language}: stacked lines one text box apart`)
      }
    }
  } finally { setLanguage('en') }
})

test('the N-group hover readout keeps every line inside its box and out of the next column', () => {
  for (const [header, spread] of [['2024-12-20 · Validation', 'Long-short gross: 1.151×'], ['2024-12-20 · 验证集', '多空毛收益: 1.151×']]) {
    for (const n of [5, 10]) {
      const groups = Array.from({ length: n }, (_, q) => `Q${n - q}: ${(1 + q / 100).toFixed(3)}×`)
      const box = readoutLayout(header, spread, groups)
      const extent = box.lines.map((l) => ({ ...l, right: l.x + chartTextWidth(l.text, l.kind !== 'header') }))
      for (const l of extent) {
        assert.ok(l.x >= 0 && l.right <= box.width, `${n} groups: "${l.text}" inside the box (${l.right.toFixed(1)} of ${box.width.toFixed(1)})`)
        assert.ok(l.y - 12 >= 0 && l.y + 4 <= box.height, `${n} groups: "${l.text}" inside the box vertically`)
      }
      for (const a of extent) for (const b of extent) {
        if (a === b || Math.abs(a.y - b.y) >= 14) continue
        assert.ok(a.right <= b.x || b.right <= a.x, `${n} groups: "${a.text}" and "${b.text}" share a line and overlap`)
      }
      assert.equal(extent.filter((l) => l.kind === 'group').length, n)
    }
  }
})
