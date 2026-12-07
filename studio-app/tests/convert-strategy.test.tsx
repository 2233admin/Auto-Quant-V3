import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { StrategyMandate, StrategyRoute } from '../src/api'
import { setLanguage } from '../src/i18n'
import { BuildStrategyAction } from '../src/actions/BuildStrategyAction'
import { ConvertStrategyDialog, sentMandate, type ConversionPreview } from '../src/actions/ConvertStrategyDialog'
import { MandateSummary } from '../src/actions/MandateSummary'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { MANDATE_BOUNDS, NO_EXTRAS, formDefaults, mandateFrom, validateMandate, type MandateForm, type Policy } from '../src/actions/strategyMandate'
import type { WorkspaceSummary } from '../src/api'

const ASSETS = ['AAPL', 'MSFT', 'SPY']
const defaults: StrategyMandate = {
  schemaVersion: 1, kind: 'autoquant-strategy-mandate', question: 'Does the inherited Factor survive costs?', direction: 'long',
  positionRoles: { AAPL: 'long-only', MSFT: 'long-only', SPY: 'long-only' },
  benchmarkPolicy: { kind: 'fixed-weights', weights: { AAPL: 1 / 3, MSFT: 1 / 3, SPY: 1 / 3 } },
  portfolioPolicy: { grossLimit: 1, maxAbsWeight: 0.3, assetMaxAbsWeights: {}, annualizedVolatilityCeiling: 0.15, baseCostBps: 10, noTradeOneWay: 0.05, referenceNav: 1e6, decisionSchedule: { kind: 'every-bars', bars: 1, anchor: 'dataset-start' } },
  callerConfirmed: false,
}
const conversion = (mandate: StrategyMandate = defaults) => ({
  sourceRunId: 'run-anchor', sourceHash: 'a'.repeat(64), inheritedSourceTrials: 3, sourceFamilies: [], assets: ASSETS, predictionAssets: ASSETS,
  datasetPackage: 'staging/pkg/dataset.json', observations: 260, rlLaneSufficient: true, suggestedProjectId: 'source-strategy', defaultsNotice: 'n', defaults: mandate,
}) as NonNullable<StrategyRoute['conversion']>
const bootstrap = { enabled: true, token: 't', tokenHeader: 'X', catalog: '/c' }
const dialog = (mandate?: StrategyMandate) => renderToStaticMarkup(<ConvertStrategyDialog bootstrap={bootstrap} projectId="source" conversion={conversion(mandate)} onClose={() => {}} onDone={() => {}} />)
const policy: Policy = { grossLimit: '1', maxAbsWeight: '0.3', annualizedVolatilityCeiling: '0.15', baseCostBps: '10', noTradeOneWay: '0.05', referenceNav: '1000000', bars: '1' }
const form = (over: Partial<MandateForm> = {}): MandateForm => ({ newId: 'source-strategy', question: 'Does it survive costs?', roles: { AAPL: 'long-only', MSFT: 'long-only', SPY: 'long-only' }, benchmark: 'equal-weight', policy, extras: NO_EXTRAS, ...over })
const only = (over: Partial<MandateForm>) => validateMandate(form(over))

test('Core displayed starting values round-trip unchanged into the payload', () => {
  const start = formDefaults(defaults, ASSETS)
  assert.equal(start.benchmark, 'equal-weight')
  const sent = mandateFrom(defaults.question, defaults.positionRoles, start.benchmark, start.benchmarkAsset, start.policy, true, start.extras)
  assert.deepEqual(sent, { ...defaults, callerConfirmed: true })
  assert.deepEqual(validateMandate({ newId: 'x-strategy', question: defaults.question, roles: defaults.positionRoles, benchmark: start.benchmark, policy: start.policy, extras: start.extras }), {})
})

test('every exposed mandate field round-trips into the action payload', () => {
  const roles = { AAPL: 'two-sided', MSFT: 'short-only', SPY: 'context-only' } as const
  const all: Policy = { grossLimit: '1.5', maxAbsWeight: '0.7', annualizedVolatilityCeiling: '0.2', baseCostBps: '12.5', noTradeOneWay: '0.03', referenceNav: '250000', bars: '21' }
  const extras = { scheduleKind: 'every-bars', anchor: 'session-start', assetCaps: { AAPL: '0.5', MSFT: '', SPY: '' }, benchmarkWeights: { AAPL: '0.25', MSFT: '', SPY: '0.75' } } as const
  const m = mandateFrom('  Does the pair survive costs?  ', roles, 'fixed-weights', 'SPY', all, true, extras)
  // The payload is JSON on the wire; nothing may be lost or turned into null.
  assert.deepEqual(JSON.parse(JSON.stringify(m)), {
    schemaVersion: 1, kind: 'autoquant-strategy-mandate', question: 'Does the pair survive costs?', direction: 'long-short', positionRoles: roles,
    benchmarkPolicy: { kind: 'fixed-weights', weights: { AAPL: 0.25, SPY: 0.75 } },
    portfolioPolicy: { grossLimit: 1.5, maxAbsWeight: 0.7, assetMaxAbsWeights: { AAPL: 0.5 }, annualizedVolatilityCeiling: 0.2, baseCostBps: 12.5, noTradeOneWay: 0.03, referenceNav: 250000, decisionSchedule: { kind: 'every-bars', bars: 21, anchor: 'session-start' } },
    callerConfirmed: true,
  })
  assert.deepEqual(validateMandate(form({ roles, benchmark: 'fixed-weights', policy: all, extras })), {})
  const monthEnd = mandateFrom('Does it survive costs?', defaults.positionRoles, 'cash', 'SPY', { ...policy, bars: 'ignored' }, true, { ...NO_EXTRAS, scheduleKind: 'calendar-month-end' })
  assert.deepEqual(monthEnd.portfolioPolicy.decisionSchedule, { kind: 'calendar-month-end' })
  assert.deepEqual(monthEnd.benchmarkPolicy, { kind: 'cash', symbol: null })
  assert.deepEqual(validateMandate(form({ policy: { ...policy, bars: 'ignored' }, extras: { ...NO_EXTRAS, scheduleKind: 'calendar-month-end' } })), {})
  assert.deepEqual(mandateFrom('Does it survive costs?', defaults.positionRoles, 'asset', 'MSFT', policy, true).benchmarkPolicy, { kind: 'asset', symbol: 'MSFT' })
  // Exactly Core's mandate and policy keys (mirrored and checked against Core by tests/test_strategy_mandate_bounds.py).
  assert.deepEqual(Object.keys(m).sort(), MANDATE_BOUNDS.mandateKeys)
  assert.deepEqual(Object.keys(m.portfolioPolicy).sort(), MANDATE_BOUNDS.portfolioPolicyKeys)
})

test('out-of-bound policy values are refused client-side with Core wording in both languages', () => {
  for (const [key, bound] of Object.entries(MANDATE_BOUNDS.policy) as [keyof Policy, { min: number; minInclusive: boolean; max: number }][]) {
    const wide = key === 'maxAbsWeight' ? { grossLimit: '2' } : {}
    const over = only({ policy: { ...policy, ...wide, [key]: String(bound.max * 1.5 + 1) } })[key]
    assert.ok(over, `${key} above its bound`)
    if (key === 'bars') assert.equal(over.en, 'Every-bars schedule bars must be an integer from 1 to 252')
    else assert.match(over.en, new RegExp(`^${key} is outside its supported bound`))
    assert.match(over.zh, /[㐀-鿿]/)
    assert.equal(!!only({ policy: { ...policy, ...wide, [key]: String(bound.min) } })[key], !bound.minInclusive, `${key} at its lower bound`)
    assert.equal(!!only({ policy: { ...policy, ...wide, [key]: String(bound.max) } })[key], false, `${key} at its upper bound`)
    assert.equal(only({ policy: { ...policy, [key]: '' } })[key]?.en, key === 'bars' ? 'Every-bars schedule bars must be an integer from 1 to 252' : `${key} must be a finite number`)
  }
  assert.ok(only({ policy: { ...policy, bars: '2.5' } }).bars, 'bars must be an integer, never truncated')
  assert.match(only({ policy: { ...policy, grossLimit: '1', maxAbsWeight: '1.2' } }).maxAbsWeight.en, /^maxAbsWeight exceeds the permitted directional side budget: at most grossLimit, 1\./)
  const both = { AAPL: 'long-only', MSFT: 'short-only', SPY: 'context-only' } as const
  assert.match(only({ roles: both, policy: { ...policy, maxAbsWeight: '0.6' } }).maxAbsWeight.en, /side budget: at most 0\.5, half of grossLimit/)
  assert.equal(only({ roles: both, policy: { ...policy, maxAbsWeight: '0.5' } }).maxAbsWeight, undefined)
})

test('caps, benchmark weights, question, id and roles are refused with Core wording', () => {
  const caps = (assetCaps: Record<string, string>, roles = form().roles) => only({ roles, extras: { ...NO_EXTRAS, assetCaps } })
  assert.match(caps({ AAPL: '0.31' })['cap:AAPL'].en, /^Per-asset caps must be positive and no greater than maxAbsWeight \(0 < x ≤ 0\.3\)/)
  assert.ok(caps({ AAPL: '0' })['cap:AAPL'])
  assert.equal(caps({ AAPL: 'abc' })['cap:AAPL'].en, 'Asset caps must be finite numbers')
  assert.equal(caps({ SPY: '0.1' }, { AAPL: 'long-only', MSFT: 'long-only', SPY: 'context-only' })['cap:SPY'].en, 'A context-only asset cannot receive a position cap')
  assert.deepEqual(caps({ AAPL: '0.3', MSFT: '' }), {})
  const weights = (benchmarkWeights: Record<string, string>) => only({ benchmark: 'fixed-weights', extras: { ...NO_EXTRAS, benchmarkWeights } })
  assert.equal(weights({ AAPL: '0', SPY: '1' })['weight:AAPL'].en, 'Every funded benchmark weight must be finite and in (0, 1]')
  assert.ok(weights({ AAPL: '1.01' })['weight:AAPL'])
  assert.match(weights({ AAPL: '0.5', SPY: '0.4' }).benchmarkWeights.en, /^Fixed-weight benchmark weights must sum to 1\. They sum to 0\.9\./)
  assert.match(weights({}).benchmarkWeights.en, /^Fixed-weight benchmark weights must be a non-empty object/)
  assert.deepEqual(weights({ AAPL: String(1 / 3), MSFT: String(1 / 3), SPY: String(1 / 3) }), {})
  assert.match(only({ question: 'Too few' }).question.en, /^question must be 8 to 500 plain characters\. It has 7\./)
  assert.match(only({ question: 'q'.repeat(501) }).question.en, /It has 501/)
  assert.match(only({ question: 'Line one is\nline two' }).question.en, /Remove line breaks/)
  assert.equal(only({ question: '  12345678  ' }).question, undefined, 'the payload trims the question first')
  assert.match(only({ newId: 'Bad_Id' }).newProject.en, /^newProject must contain lowercase letters, digits and dashes/)
  assert.ok(only({ newId: 'a'.repeat(65) }).newProject)
  assert.equal(only({ roles: { AAPL: 'context-only', MSFT: 'context-only', SPY: 'context-only' } }).direction.en, 'At least one asset must be tradable.')
})

test('the dialog shows every field with unit, Core bound and help, and blocks preview on any refusal', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = dialog()
    for (const text of language === 'en'
      ? [/Decision schedule/, /Cadence anchor/, /Session start \(intraday\)/, /Calendar month end/, /Position cap/, /Fixed weights you set/, /maximum weight per asset/, /Reference NAV for capacity evidence/, /bps/, /Core bound:/, /0 ≤ x ≤ 1,000/, /0 &lt; x ≤ 1,000,000,000,000/, /1 ≤ x ≤ 252/, /no top-N selection, weighting scheme, minimum holding period or stop rule/]
      : [/决策时间表/, /频率锚点/, /持仓上限/, /自定义固定权重/, /容量证据的参考净值/, /Core 范围：/, /没有前 N 名选股、加权方式、最短持有期或止损规则/]) assert.match(html, text)
    assert.doesNotMatch(html, /aria-invalid/)
    assert.match(html, /disabled="">(Preview command|预览命令)/)
    // The quality-gate facts stay in front of the form.
    assert.ok(html.indexOf('run-anchor') < html.indexOf('<fieldset'))
    const bad = dialog({ ...defaults, portfolioPolicy: { ...defaults.portfolioPolicy, baseCostBps: 1001, assetMaxAbsWeights: { AAPL: 0.4 } } })
    assert.equal(bad.match(/aria-invalid="true"/g)?.length, 2)
    assert.match(bad, language === 'en' ? /baseCostBps is outside its supported bound \(0 ≤ x ≤ 1,000\)/ : /baseCostBps 超出支持范围（0 ≤ x ≤ 1,000）/)
    assert.match(bad, language === 'en' ? /Per-asset caps must be positive and no greater than maxAbsWeight/ : /单资产上限必须为正且不超过 maxAbsWeight/)
    assert.match(bad, language === 'en' ? /2 field\(s\) must be corrected before the preview/ : /还有 2 处需要修正才能预览/)
    const custom = dialog({ ...defaults, benchmarkPolicy: { kind: 'fixed-weights', weights: { SPY: 1 } }, portfolioPolicy: { ...defaults.portfolioPolicy, decisionSchedule: { kind: 'calendar-month-end' } } })
    assert.match(custom, /<option value="fixed-weights" selected="">/)
    assert.match(custom, language === 'en' ? /Benchmark weight/ : /基准权重/)
    assert.match(custom, /value="1"/)
    assert.match(custom, language === 'en' ? /calendar-month-end requires a V1 daily XNYS regular-session package/ : /calendar-month-end 需要 V1 日线 XNYS/)
    assert.doesNotMatch(custom, language === 'en' ? /Cadence anchor/ : /频率锚点/)
  }
  setLanguage('en')
})

test('the confirm step shows the complete mandate exactly as Core echoed the sent params', () => {
  const sent = mandateFrom('Does the pair survive costs?', { AAPL: 'two-sided', MSFT: 'short-only', SPY: 'context-only' }, 'fixed-weights', 'SPY',
    { grossLimit: '1.5', maxAbsWeight: '0.7', annualizedVolatilityCeiling: '0.2', baseCostBps: '12.5', noTradeOneWay: '0.03', referenceNav: '250000', bars: '21' }, true,
    { scheduleKind: 'every-bars', anchor: 'session-start', assetCaps: { AAPL: '0.5' }, benchmarkWeights: { AAPL: '0.25', SPY: '0.75' } })
  const preview = { params: { newProject: 'desk', mandate: sent }, mandate: { ...sent, question: 'not the sent copy' } } as unknown as ConversionPreview
  assert.equal(sentMandate(preview), sent)
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = renderToStaticMarkup(<MandateSummary mandate={sentMandate(preview)} />)
    for (const value of ['Does the pair survive costs?', 'long-short', 'AAPL two-sided · MSFT short-only · SPY context-only', 'fixed-weights', 'AAPL 0.25 · SPY 0.75', 'every-bars · bars 21 · anchor session-start', '12.5', '0.03', '1.5', '0.7', '0.2', '250000', 'AAPL 0.5', 'true']) assert.ok(html.includes(value), value)
    assert.match(html, language === 'en' ? /Reference NAV for capacity evidence/ : /容量证据的参考净值/)
  }
  setLanguage('en')
  const none = renderToStaticMarkup(<MandateSummary mandate={{ ...sent, portfolioPolicy: { ...sent.portfolioPolicy, assetMaxAbsWeights: {}, decisionSchedule: { kind: 'calendar-month-end' } } }} />)
  assert.match(none, /None: every tradable asset uses the maximum weight per asset/)
  assert.match(none, />calendar-month-end</)
})

test('read-only Studio explains the action is unavailable and opens no mandate form', () => {
  const route = { mode: 'convert', reasonCode: 'convertible', reason: 'r', display: 'aq project from-factor ws source <new-strategy-id> --mandate <caller-confirmed-mandate.json> --json', conversion: conversion() } as StrategyRoute
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hash: '', search: '' }, addEventListener() {}, removeEventListener() {} } })
  try {
    for (const language of ['en', 'zh'] as const) {
      setLanguage(language)
      for (const html of [renderToStaticMarkup(<BuildStrategyAction projectId="source" route={route} />),
        renderToStaticMarkup(<ActionsProvider workspace={{ projects: [] } as unknown as WorkspaceSummary} routeKey="k" go={() => {}} refresh={() => {}}><BuildStrategyAction projectId="source" route={route} /></ActionsProvider>)]) {
        assert.match(html, language === 'en' ? /Read-only session: actions are off\. Start Studio with --allow-actions/ : /只读会话：操作已关闭。请使用 --allow-actions 启动 Studio/)
        assert.match(html, /disabled=""/)
        assert.match(html, /aq project from-factor/)
        assert.doesNotMatch(html, /<fieldset|<input/)
      }
    }
  } finally {
    setLanguage('en')
    if (previous) Object.defineProperty(globalThis, 'window', previous); else delete (globalThis as { window?: unknown }).window
  }
})
