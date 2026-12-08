import { combobox, comboboxes } from './choiceMarkup'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { StrategyMandate, StrategyRoute } from '../src/api'
import { setLanguage } from '../src/i18n'
import { BuildStrategyAction } from '../src/actions/BuildStrategyAction'
import { ConversionReview, ConvertStrategyDialog, sentMandate, type ConversionPreview } from '../src/actions/ConvertStrategyDialog'
import { MandateSummary } from '../src/actions/MandateSummary'
import { ActionsProvider } from '../src/actions/ActionsContext'
import { MANDATE_BOUNDS, NO_EXTRAS, POLICY_FIELDS, canPreview, formDefaults, mandateFrom, validateMandate, type MandateForm, type Policy, type PolicyKey } from '../src/actions/strategyMandate'
import type { WorkspaceSummary } from '../src/api'

const ASSETS = ['AAPL', 'MSFT', 'SPY']
const defaults: StrategyMandate = {
  schemaVersion: 1, kind: 'autoquant-strategy-mandate', question: 'Does the inherited Factor survive costs?', direction: 'long',
  positionRoles: { AAPL: 'long-only', MSFT: 'long-only', SPY: 'long-only' },
  benchmarkPolicy: { kind: 'fixed-weights', weights: { AAPL: 1 / 3, MSFT: 1 / 3, SPY: 1 / 3 } },
  portfolioPolicy: { grossLimit: 1, maxAbsWeight: 0.3, assetMaxAbsWeights: {}, annualizedVolatilityCeiling: 0.15, baseCostBps: 10, noTradeOneWay: 0.05, referenceNav: 1e6, decisionSchedule: { kind: 'every-bars', bars: 1, anchor: 'dataset-start' } },
  callerConfirmed: false,
}
const conversion = (mandate: StrategyMandate = defaults, assets = Object.keys(mandate.positionRoles)) => ({
  sourceRunId: 'run-anchor', sourceHash: 'a'.repeat(64), inheritedSourceTrials: 3, sourceFamilies: [], assets, predictionAssets: assets,
  datasetPackage: 'staging/pkg/dataset.json', observations: 260, rlLaneSufficient: true, suggestedProjectId: 'source-strategy', defaultsNotice: 'n', defaults: mandate,
}) as NonNullable<StrategyRoute['conversion']>
const bootstrap = { enabled: true, token: 't', tokenHeader: 'X', catalog: '/c' }
const dialog = (mandate?: StrategyMandate) => renderToStaticMarkup(<ConvertStrategyDialog bootstrap={bootstrap} projectId="source" conversion={conversion(mandate)} onClose={() => {}} onDone={() => {}} />)
const policy: Policy = { grossLimit: '1', maxAbsWeight: '0.3', annualizedVolatilityCeiling: '0.15', baseCostBps: '10', noTradeOneWay: '0.05', referenceNav: '1000000', bars: '1' }
const form = (over: Partial<MandateForm> = {}): MandateForm => ({ newId: 'source-strategy', question: 'Does it survive costs?', roles: { AAPL: 'long-only', MSFT: 'long-only', SPY: 'long-only' }, benchmark: 'equal-weight', policy, extras: NO_EXTRAS, ...over })
const only = (over: Partial<MandateForm>) => validateMandate(form(over))
/** The opening tag of the control with this id. */
const control = (html: string, id: string) => html.match(new RegExp(`<(?:input|button|textarea)\\b[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? ''
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]
const assetInput = (html: string, label: string) => (html.match(/<input\b[^>]*>/g) ?? []).find(tag => attr(tag, 'aria-label') === label) ?? ''
const plain = (markup: string) => markup.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** Every dt of a rendered definition list mapped to the plain text of its dd. */
const rows = (html: string) => Object.fromEntries([...html.matchAll(/<dt>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, dt, dd]) => [plain(dt), plain(dd)]))
const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')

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
  // Core refuses a character Python's strip() removes at either end; trim() leaves U+0085 (NEL) and U+001C to U+001F there.
  for (const edge of ['\u0085', '\u001c', '\u001f']) {
    const code = `U+${edge.codePointAt(0)!.toString(16).padStart(4, '0')}`
    assert.match(only({ question: `Does it survive costs?${edge}` }).question?.en ?? '', /Remove line breaks and control characters/, `trailing ${code}`)
    assert.match(only({ question: ` ${edge}Does it survive costs?` }).question?.en ?? '', /Remove line breaks and control characters/, `leading ${code}`)
  }
  assert.equal(only({ question: 'Does it\u0085survive costs?' }).question, undefined, 'Core accepts an interior U+0085')
  assert.equal(only({ question: 'Does it\u0080survive\u009fcosts?' }).question, undefined, 'Core accepts other C1 characters')
  assert.equal(only({ question: '\ufeffDoes it survive costs?\u3000' }).question, undefined, 'trim() removes them before sending')
  assert.equal(only({ question: '  12345678  ' }).question, undefined, 'the payload trims the question first')
  assert.match(only({ newId: 'Bad_Id' }).newProject.en, /^newProject must contain lowercase letters, digits and dashes/)
  assert.ok(only({ newId: 'a'.repeat(65) }).newProject)
  assert.equal(only({ roles: { AAPL: 'context-only', MSFT: 'context-only', SPY: 'context-only' } }).direction.en, 'At least one asset must be tradable.')
})

test('the question check refuses exactly what Core refuses of the trimmed text it sends', () => {
  // tests/test_strategy_mandate_bounds.py proves these two lists are Core's rule for every code point.
  const { controlCodePoints, strippedCodePoints } = MANDATE_BOUNDS.question
  const isControl = (code: number) => controlCodePoints.some(([low, high]) => code >= low && code <= high)
  const refused = (question: string) => !!only({ question }).question
  for (const code of [...Array.from({ length: 0x3001 }, (_, code) => code), 0xfeff, 0x10000, 0x10ffff]) {
    const char = String.fromCodePoint(code)
    // At either end, trim() drops a character before sending; one it keeps is refused if Core strips or refuses it.
    const edge = char.trim() !== '' && (isControl(code) || strippedCodePoints.includes(code))
    assert.equal(refused(`Plain ${char} question`), isControl(code), `inside U+${code.toString(16)}`)
    assert.equal(refused(`${char}Plain question`), edge, `start U+${code.toString(16)}`)
    assert.equal(refused(`Plain question${char}`), edge, `end U+${code.toString(16)}`)
  }
})

test('preview is allowed only after the confirmation and with no refusal left', () => {
  assert.equal(canPreview(true, validateMandate(form())), true)
  assert.equal(canPreview(false, validateMandate(form())), false)
  assert.equal(canPreview(true, validateMandate(form({ policy: { ...policy, grossLimit: '' } }))), false)
  assert.equal(canPreview(true, validateMandate(form({ question: 'Does it survive costs?\u0085' }))), false)
  assert.equal(canPreview(true, validateMandate(form({ benchmark: 'fixed-weights', extras: { ...NO_EXTRAS, benchmarkWeights: { AAPL: '0.5', SPY: '0.4' } } }))), false)
})

test('the dialog shows every field with unit, Core bound and help, and starts with the preview disabled', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = dialog()
    for (const text of language === 'en'
      ? [/Decision schedule/, /Cadence anchor/, /Position cap/, /maximum weight per asset/, /Reference NAV for capacity evidence/, /bps/, /Core bound:/, /0 ≤ x ≤ 1,000/, /0 &lt; x ≤ 1,000,000,000,000/, /1 ≤ x ≤ 252/, /no top-N selection, weighting scheme, minimum holding period or stop rule/]
      : [/决策时间表/, /频率锚点/, /持仓上限/, /容量证据的参考净值/, /Core 范围：/, /没有前 N 名选股、加权方式、最短持有期或止损规则/]) assert.match(html, text)
    assert.doesNotMatch(html, /aria-invalid/)
    const previewLabel = language === 'en' ? 'Preview command' : '预览命令'
    assert.match(html, new RegExp(`<button\\b[^>]* disabled=""[^>]*>${previewLabel}</button>`))
    // The quality-gate facts stay in front of the form; the source may be intraday, so no bar frequency is claimed.
    assert.ok(html.indexOf('run-anchor') < html.indexOf('<fieldset'))
    assert.match(html, language === 'en' ? /260 bars, proven identical by hash/ : /260 根 K 线，哈希证明完全相同/)
    assert.doesNotMatch(html, /daily bars|根日线/)
    assert.match(html, language === 'en' ? /reaches this value; below it the drifted book is kept, though risk and constraint repairs can still trade/ : /低于该值时保留漂移后的持仓，但风险与约束修复仍可能交易/)
    assert.match(html, language === 'en'
      ? /id="convert-help-bars">Ordinary rebalances may trade every N bars, counted from the anchor\. Risk or constraint repairs may trade between scheduled decisions\./
      : /id="convert-help-bars">从锚点起，每隔 N 根 K 线可进行常规调仓。若需降低风险或修正违反约束的持仓，也可能在两次计划决策之间交易。/)
    const bad = dialog({ ...defaults, portfolioPolicy: { ...defaults.portfolioPolicy, baseCostBps: 1001, assetMaxAbsWeights: { AAPL: 0.4 } } })
    assert.equal(bad.match(/aria-invalid="true"/g)?.length, 2)
    assert.match(bad, language === 'en' ? /baseCostBps is outside its supported bound \(0 ≤ x ≤ 1,000\)/ : /baseCostBps 超出支持范围（0 ≤ x ≤ 1,000）/)
    assert.match(bad, language === 'en' ? /Per-asset caps must be positive and no greater than maxAbsWeight/ : /单资产上限必须为正且不超过 maxAbsWeight/)
    assert.match(bad, language === 'en' ? /2 field\(s\) must be corrected before the preview/ : /还有 2 处需要修正才能预览/)
    const custom = dialog({ ...defaults, benchmarkPolicy: { kind: 'fixed-weights', weights: { SPY: 0.6, AAPL: 0.4 } }, portfolioPolicy: { ...defaults.portfolioPolicy, decisionSchedule: { kind: 'calendar-month-end' } } })
    assert.equal(comboboxes(custom).find(box => box.attr('id') === 'convert-field-benchmark')?.text, language === 'en' ? 'Fixed weights you set' : '自定义固定权重')
    assert.equal(comboboxes(custom).find(box => box.attr('id') === 'convert-field-scheduleKind')?.text, language === 'en' ? 'Calendar month end' : '每个自然月末')
    const intraday = dialog({ ...defaults, portfolioPolicy: { ...defaults.portfolioPolicy, decisionSchedule: { kind: 'every-bars', bars: 1, anchor: 'session-start' } } })
    assert.equal(comboboxes(intraday).find(box => box.attr('id') === 'convert-field-anchor')?.text, language === 'en' ? 'Session start (intraday)' : '交易时段开盘（日内）')
    assert.match(custom, language === 'en' ? /Benchmark weight/ : /基准权重/)
    // Core's displayed starting weights prefill the matching weight inputs.
    const weight = (symbol: string) => custom.match(new RegExp(`<input[^>]*aria-label="${symbol} ${language === 'en' ? 'benchmark weight' : '基准权重'}"[^>]*>`))?.[0] ?? ''
    assert.equal(attr(weight('SPY'), 'value'), '0.6')
    assert.equal(attr(weight('AAPL'), 'value'), '0.4')
    assert.equal(attr(weight('MSFT'), 'value'), '')
    assert.match(custom, language === 'en' ? /calendar-month-end requires a V1 daily XNYS regular-session package/ : /calendar-month-end 需要 V1 日线 XNYS/)
    assert.doesNotMatch(custom, language === 'en' ? /Cadence anchor/ : /频率锚点/)
  }
  setLanguage('en')
})

test('a label names its control by the caption alone; unit, help, bound and refusal describe it', () => {
  const html = dialog({ ...defaults, portfolioPolicy: { ...defaults.portfolioPolicy, baseCostBps: 1001 } })
  for (const [, attributes, inner] of html.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
    assert.doesNotMatch(inner, /convert-(help|unit|invalid)|Core bound/, `label ${plain(inner)}`)
    if (/\bfor="/.test(attributes)) assert.doesNotMatch(inner, /</, `label ${plain(inner)} holds only its caption`)
  }
  const captions: Record<string, string> = { newProject: 'New research desk id', question: 'Strategy question', benchmark: 'Benchmark', scheduleKind: 'Decision schedule', anchor: 'Cadence anchor' }
  for (const key of Object.keys(POLICY_FIELDS) as PolicyKey[]) captions[key] = POLICY_FIELDS[key].label.en
  for (const [key, caption] of Object.entries(captions)) {
    assert.ok(html.includes(`<label for="convert-field-${key}">${escapeHtml(caption)}</label>`), `${key} label`)
    assert.ok(control(html, `convert-field-${key}`), `${key} control`)
  }
  for (const key of Object.keys(POLICY_FIELDS) as PolicyKey[]) {
    const described = (attr(control(html, `convert-field-${key}`), 'aria-describedby') ?? '').split(' ')
    assert.deepEqual(described, [`convert-unit-${key}`, `convert-help-${key}`, ...(key === 'baseCostBps' ? ['convert-err-baseCostBps'] : [])], key)
    assert.ok(html.includes(`<span class="convert-unit" id="convert-unit-${key}">${escapeHtml(POLICY_FIELDS[key].unit.en)}</span>`), `${key} unit`)
    assert.match(html, new RegExp(`<span class="convert-help" id="convert-help-${key}">[^<]*Core bound:`), `${key} help and bound`)
  }
  assert.equal(attr(control(html, 'convert-field-baseCostBps'), 'aria-invalid'), 'true')
  assert.match(html, /<span class="convert-invalid" id="convert-err-baseCostBps">baseCostBps is outside its supported bound/)
  assert.equal(attr(control(html, 'convert-field-question'), 'aria-describedby'), 'convert-help-question')
  for (const key of ['scheduleKind', 'anchor']) assert.equal(attr(control(html, `convert-field-${key}`), 'aria-describedby'), `convert-help-${key}`)
  for (const symbol of ASSETS) assert.equal(attr(html.match(new RegExp(`<input[^>]*aria-label="${symbol} position cap"[^>]*>`))?.[0] ?? '', 'aria-describedby'), 'convert-help-assetCaps')
  assert.match(html, /<p class="small muted" id="convert-help-assetCaps">Position cap:/)
})

test('distinct asset caps describe their own refusal even when the symbols differ only by punctuation', () => {
  const html = dialog({ ...defaults, positionRoles: { 'BRK.B': 'long-only', BRK_B: 'context-only' }, benchmarkPolicy: { kind: 'cash', symbol: null },
    portfolioPolicy: { ...defaults.portfolioPolicy, assetMaxAbsWeights: { 'BRK.B': 0.4, BRK_B: 0.1 } } })
  const ids = new Set<string>()
  for (const [symbol, reason] of [['BRK.B', 'Per-asset caps must be positive'], ['BRK_B', 'A context-only asset cannot receive a position cap']]) {
    const input = assetInput(html, `${symbol} position cap`)
    assert.equal(attr(input, 'aria-invalid'), 'true')
    const id = attr(input, 'aria-describedby')?.split(' ').find(value => value.startsWith('convert-err-'))
    assert.ok(id, symbol)
    assert.equal(html.split(`id="${id}"`).length - 1, 1, symbol)
    assert.ok(html.includes(`id="${id}">${reason}`), symbol)
    ids.add(id)
  }
  assert.equal(ids.size, 2)
})

test('prototype-named assets keep missing fields blank and validate and send their own entries', () => {
  const roles = { constructor: 'long-only', toString: 'long-only' } as const
  const mandate: StrategyMandate = { ...defaults, positionRoles: roles, benchmarkPolicy: { kind: 'fixed-weights', weights: { toString: 1 } },
    portfolioPolicy: { ...defaults.portfolioPolicy, assetMaxAbsWeights: { constructor: 0.2 } } }
  const html = dialog(mandate)
  assert.doesNotMatch(html, /aria-invalid/)
  assert.equal(attr(assetInput(html, 'constructor position cap'), 'value'), '0.2')
  assert.equal(attr(assetInput(html, 'toString position cap'), 'value'), '')
  assert.equal(attr(assetInput(html, 'constructor benchmark weight'), 'value'), '')
  assert.equal(attr(assetInput(html, 'toString benchmark weight'), 'value'), '1')
  const start = formDefaults(mandate, Object.keys(roles))
  const payload = mandateFrom(mandate.question, roles, start.benchmark, start.benchmarkAsset, start.policy, true, start.extras)
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), { ...mandate, callerConfirmed: true })
  const bad = only({ roles, extras: { ...start.extras, assetCaps: { constructor: '0.4' } } })
  assert.match(bad['cap:constructor'].en, /no greater than maxAbsWeight/)
})

test('direction and benchmark-sum refusals mark and describe the controls they concern', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const untradable = dialog({ ...defaults, positionRoles: { AAPL: 'context-only', MSFT: 'context-only', SPY: 'context-only' } })
    for (const symbol of ASSETS) {
      const role = combobox(untradable, symbol).tag
      assert.equal(attr(role, 'aria-invalid'), 'true', `${symbol} role`)
      assert.equal(attr(role, 'aria-describedby'), 'convert-err-direction', `${symbol} role`)
    }
    assert.match(untradable, language === 'en' ? /id="convert-err-direction">At least one asset must be tradable\./ : /id="convert-err-direction">至少需要一个可交易资产。/)

    const short = dialog({ ...defaults, benchmarkPolicy: { kind: 'fixed-weights', weights: { AAPL: 0.5, SPY: 0.4 } } })
    assert.match(short, language === 'en' ? /id="convert-err-benchmarkWeights">Fixed-weight benchmark weights must sum to 1\. They sum to 0\.9\./ : /id="convert-err-benchmarkWeights">固定权重基准的权重之和必须为 1，当前为 0\.9。/)
    const benchmark = control(short, 'convert-field-benchmark')
    assert.equal(attr(benchmark, 'aria-invalid'), 'true')
    assert.equal(attr(benchmark, 'aria-describedby'), 'convert-help-benchmark convert-err-benchmarkWeights')
    for (const symbol of ASSETS) {
      const weight = short.match(new RegExp(`<input[^>]*aria-label="${symbol} ${language === 'en' ? 'benchmark weight' : '基准权重'}"[^>]*>`))?.[0] ?? ''
      assert.equal(attr(weight, 'aria-invalid'), 'true', `${symbol} weight`)
      assert.equal(attr(weight, 'aria-describedby'), 'convert-help-benchmark convert-err-benchmarkWeights', `${symbol} weight`)
    }
    assert.equal(short.match(/aria-invalid="true"/g)?.length, ASSETS.length + 1)
    assert.match(short, language === 'en' ? /1 field\(s\) must be corrected before the preview/ : /还有 1 处需要修正才能预览/)
  }
  setLanguage('en')
})

const sent = mandateFrom('Does the pair survive costs?', { AAPL: 'two-sided', MSFT: 'short-only', SPY: 'context-only' }, 'fixed-weights', 'SPY',
  { grossLimit: '1.5', maxAbsWeight: '0.7', annualizedVolatilityCeiling: '0.2', baseCostBps: '12.5', noTradeOneWay: '0.03', referenceNav: '250000', bars: '21' }, true,
  { scheduleKind: 'every-bars', anchor: 'session-start', assetCaps: { AAPL: '0.5' }, benchmarkWeights: { AAPL: '0.25', SPY: '0.75' } })
const preview: ConversionPreview = {
  actionId: 'strategy.build', project: 'source', params: { newProject: 'desk', mandate: sent },
  argv: ['aq', 'project', 'from-factor', 'ws', 'source', 'desk'], display: 'aq project from-factor ws source desk --mandate .autoquant/mandates/desk.json --json',
  commandHash: 'c'.repeat(64), writes: 'Creates the research desk.', trial: { n: 4, m: 4, inheritedSourceTrials: 3 }, requiresSecondConfirm: true, timeoutSeconds: 600,
  mandate: { ...sent, question: 'not the sent copy' }, mandateSha256: 'f'.repeat(64),
  conversion: { newProject: 'desk', sourceRunId: 'run-anchor', sourceHash: 'a'.repeat(64), datasetPackage: 'staging/pkg/dataset.json', observations: 260, rlLaneSufficient: true, callerProvidedFields: ['question'] },
}

test('the confirm step shows the complete mandate exactly as Core echoed the sent params', () => {
  assert.equal(sentMandate(preview), sent)
  const scalars: Partial<Record<PolicyKey, string>> = { baseCostBps: '12.5', noTradeOneWay: '0.03', grossLimit: '1.5', maxAbsWeight: '0.7', annualizedVolatilityCeiling: '0.2', referenceNav: '250000' }
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = renderToStaticMarkup(<MandateSummary mandate={sentMandate(preview)} />)
    const label = (en: string, zh: string) => language === 'en' ? en : zh
    // Every row, each value under its own label: a missing, extra or mislabelled row fails.
    assert.deepEqual(rows(html), {
      [label('Strategy question', '策略问题')]: 'Does the pair survive costs?',
      [label('Direction', '方向')]: 'long-short',
      [label('Position roles', '持仓角色')]: 'AAPL two-sided · MSFT short-only · SPY context-only',
      [label('Benchmark', '基准')]: 'fixed-weights · AAPL 0.25 · SPY 0.75',
      [label('Decision schedule', '决策时间表')]: 'every-bars · bars 21 · anchor session-start',
      ...Object.fromEntries((Object.keys(scalars) as PolicyKey[]).map(key => [POLICY_FIELDS[key].label[language], `${scalars[key]} ${POLICY_FIELDS[key].unit[language]}`])),
      [label('Per-asset position caps', '单资产持仓上限')]: 'AAPL 0.5',
      [label('Caller confirmed', '调用方已确认')]: 'true',
    })
    assert.match(html, language === 'en' ? /Reference NAV for capacity evidence/ : /容量证据的参考净值/)
  }
  setLanguage('en')
  const none = renderToStaticMarkup(<MandateSummary mandate={{ ...sent, portfolioPolicy: { ...sent.portfolioPolicy, assetMaxAbsWeights: {}, decisionSchedule: { kind: 'calendar-month-end' } } }} />)
  assert.match(none, /None: every tradable asset uses the maximum weight per asset/)
  assert.match(none, />calendar-month-end</)
})

test('the confirm step renders the sent mandate, its JSON and the SHA-256 Core records, then asks again', () => {
  for (const language of ['en', 'zh'] as const) {
    setLanguage(language)
    const html = renderToStaticMarkup(<ConversionReview preview={preview} second={false} onSecond={() => {}} />)
    assert.ok(html.includes(renderToStaticMarkup(<MandateSummary mandate={sent} />)), 'the summary of the sent mandate')
    assert.ok(html.includes(`<pre class="cmd mono" translate="no">${escapeHtml(JSON.stringify(sent, null, 2))}</pre>`), 'the sent mandate as JSON')
    assert.doesNotMatch(html, /not the sent copy/)
    assert.match(html, new RegExp(`${language === 'en' ? 'records its SHA-256:' : '并记录其 SHA-256：'}(<!-- -->)? <span class="mono" translate="no">${'f'.repeat(64)}</span>`))
    assert.ok(html.includes(`<pre class="cmd mono" translate="no">${escapeHtml(preview.display)}</pre>`), 'the exact command')
    assert.ok(html.includes('c'.repeat(64)), 'the command hash')
    assert.match(html, language === 'en' ? /continues 3 counted source trials; its first Portfolio evaluation will be trial 4\./ : /延续 3 次已计数的源码试验；其首次组合评估将是第 4 次试验/)
    assert.match(html, /<input\b[^>]*type="checkbox"[^>]*aria-checked="false"/)
  }
  setLanguage('en')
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
