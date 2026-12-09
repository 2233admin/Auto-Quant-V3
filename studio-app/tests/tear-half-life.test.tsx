import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLanguage } from '../src/i18n'
import { FactorTearSheet } from '../src/pages/FactorTearSheet'
import type { TearDelayHalfLife } from '../src/pages/tearSheetTypes'
import { olderRun, tearStudy } from './tearSheetFixture'

const record = (overrides: Partial<TearDelayHalfLife> = {}): TearDelayHalfLife => ({
  method: 'signal-delay-log-linear-exponential-block-bootstrap-v1', status: 'estimated', shape: 'decaying',
  confidence: .9, bootstrapSamples: 500, blockBars: 1, seed: 117, bars: 240,
  intervals: [{ delay: 0, lower: .0101, upper: .0122 }, { delay: 1, lower: .0031, upper: .0062 }],
  fit: { ic0: .0111, tauBars: 1.23, halfLifeBars: .8526, r2: 1, points: 2 },
  halfLifeBars: .8526, lowerBars: .61, upperBars: 1.37, finiteShare: 1, halfIcDelayBars: 0, ...overrides,
})

const withRecord = (value: TearDelayHalfLife | null | undefined) => {
  const study = tearStudy()
  for (const split of Object.values(study.tearSheet!.splits!)) split.delayHalfLife = value
  return study
}

test('the published half-life, interval, shape and half-IC window render after the signal-delay figure', () => {
  setLanguage('en')
  const html = renderToStaticMarkup(<FactorTearSheet study={withRecord(record())} />)
  assert.ok(html.includes('data-figure="tearDelayHalfLife"'))
  assert.ok(html.includes('0.9 bars'), 'half-life')
  assert.ok(html.includes('90% interval 0.6 bars – 1.4 bars'), 'interval')
  assert.ok(html.includes('≤ 0 bars late'), 'half-IC window')
  assert.ok(html.includes('R² 1.00'))
  // The interval columns join the signal-delay data table.
  assert.match(html, /<th>Interval low<\/th><th>Interval high<\/th>/)
  assert.ok(html.indexOf('data-figure="tearDelayHalfLife"') > html.indexOf('IC by signal delay'))
  assert.ok(html.indexOf('data-figure="tearDelayHalfLife"') < html.indexOf('<strong>Rank autocorrelation</strong>'))
})

test('unbounded upper bound, extrapolation and shapes without a half-life are stated', () => {
  setLanguage('en')
  const unbounded = renderToStaticMarkup(<FactorTearSheet study={withRecord(record({ upperBars: null, finiteShare: .8, halfLifeBars: 3.2 }))} />)
  assert.ok(unbounded.includes('unbounded'))
  assert.ok(unbounded.includes('beyond the largest tested delay (1)'))
  const noise = renderToStaticMarkup(<FactorTearSheet study={withRecord(record({ status: 'no-half-life', shape: 'noise', halfLifeBars: null, lowerBars: null, upperBars: null, finiteShare: null, halfIcDelayBars: null }))} />)
  assert.ok(noise.includes('Noise: no delay is significant'))
  assert.doesNotMatch(noise, /90% interval/)
  const short = renderToStaticMarkup(<FactorTearSheet study={withRecord(record({ status: 'short-sample', shape: 'short-sample', bars: 40, bootstrapSamples: 0, blockBars: null, fit: null, halfLifeBars: null, lowerBars: null, upperBars: null, finiteShare: null, halfIcDelayBars: null, intervals: [{ delay: 0, lower: null, upper: null }, { delay: 1, lower: null, upper: null }] }))} />)
  assert.ok(short.includes('Fewer than 60 bars'))
  assert.doesNotMatch(short, /Interval low/)
})

test('a version-2 Run shows the not-published line; a version-1 Run shows neither figure', () => {
  setLanguage('en')
  for (const value of [null, undefined]) {
    const html = renderToStaticMarkup(<FactorTearSheet study={withRecord(value)} />)
    assert.match(html, /data-figure="tearDelayHalfLife"><h3 class="h-small">Signal half-life [\s\S]*?<\/h3><p class="muted">Not published by this Run/)
  }
  const older = renderToStaticMarkup(<FactorTearSheet study={olderRun(withRecord(record()), 'null')} />)
  assert.doesNotMatch(older, /data-figure="tearDelayHalfLife"/)
})

test('Chinese labels', () => {
  setLanguage('zh')
  const html = renderToStaticMarkup(<FactorTearSheet study={withRecord(record())} />)
  assert.ok(html.includes('信号半衰期'))
  assert.ok(html.includes('半 IC 窗口'))
  setLanguage('en')
})

test('test-split half-life stays behind the test-audit gate', () => {
  setLanguage('en')
  const study = withRecord(record())
  study.tearSheet!.splits!.test!.delayHalfLife = record({ halfLifeBars: 7.777, fit: { ic0: .9, tauBars: 11.2, halfLifeBars: 7.777, r2: .9, points: 2 } })
  assert.doesNotMatch(renderToStaticMarkup(<FactorTearSheet study={study} />), /7\.8 bars/)
})
