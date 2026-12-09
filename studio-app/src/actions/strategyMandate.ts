import type { StrategyConversion, StrategyMandate } from '../api'
import BOUNDS from './strategyMandateBounds.json'

/** The mandate form's starting point: the assets in order, a complete mandate and the suggested new desk id. */
export type MandateSeed = Pick<StrategyConversion, 'assets' | 'defaults' | 'suggestedProjectId'>

/**
 * The caller-owned strategy mandate as a form: every field Core's `aq project from-factor` accepts,
 * the bounds Core enforces (mirrored in strategyMandateBounds.json and probed against Core by
 * tests/test_strategy_mandate_bounds.py) and refusal messages worded as Core words them.
 */
export const MANDATE_BOUNDS = BOUNDS
export type Bi = { en: string; zh: string }
export type Role = StrategyMandate['positionRoles'][string]
export const ROLES: Role[] = ['long-only', 'short-only', 'two-sided', 'context-only']
export type Benchmark = 'equal-weight' | 'cash' | 'asset' | 'fixed-weights'
export type PolicyKey = keyof typeof BOUNDS.policy
export type Policy = Record<PolicyKey, string>
export type ScheduleKind = 'every-bars' | 'calendar-month-end'
export type Anchor = 'dataset-start' | 'session-start'
export const SCHEDULE_KINDS = BOUNDS.decisionScheduleKinds as ScheduleKind[]
export const ANCHORS = BOUNDS.decisionAnchors as Anchor[]
/** Mandate facts beyond the scalar policy: decision schedule, per-asset caps and caller-set benchmark weights (form text). */
export type MandateExtras = { scheduleKind: ScheduleKind; anchor: Anchor; assetCaps: Record<string, string>; benchmarkWeights: Record<string, string> }
export const NO_EXTRAS: MandateExtras = { scheduleKind: 'every-bars', anchor: 'dataset-start', assetCaps: {}, benchmarkWeights: {} }
export type MandateForm = { newId: string; question: string; roles: Record<string, Role>; benchmark: Benchmark; policy: Policy; extras: MandateExtras }
/** Keys: newProject, question, direction, a policy key, benchmarkWeights, cap:<symbol>, weight:<symbol>. */
export type MandateErrors = Record<string, Bi>

type Bound = { min: number; minInclusive: boolean; max?: number; integer?: boolean }

export const POLICY_FIELDS: Record<PolicyKey, { label: Bi; unit: Bi; help: Bi | string }> = {
  bars: { label: { en: 'Decision cadence (every N bars)', zh: '决策频率（每 N 根 K 线）' }, unit: { en: 'bars', zh: '根 K 线' },
    help: 'Ordinary rebalances may trade every N bars, counted from the anchor. Risk or constraint repairs may trade between scheduled decisions.' },
  baseCostBps: { label: { en: 'Cost model: linear cost per traded notional', zh: '成本模型：按成交名义金额线性计费' }, unit: { en: 'bps', zh: '基点' },
    help: { en: 'Charged on every traded notional; 1 bp = 0.01%.', zh: '对每笔成交名义金额计费；1 个基点 = 0.01%。' } },
  noTradeOneWay: { label: { en: 'No-trade band (one-way weight)', zh: '不交易带（单边权重）' }, unit: { en: 'fraction of NAV', zh: '占净值比例' },
    help: { en: 'An ordinary rebalance trades the whole book only when its one-way turnover (half the sum of absolute weight changes from the drifted book) reaches this value; below it the drifted book is kept, though risk and constraint repairs can still trade.', zh: '只有当整个组合相对漂移后持仓的单边换手（各资产权重变化绝对值之和的一半）达到该值时，才执行常规调仓；低于该值时保留漂移后的持仓，但风险与约束修复仍可能交易。' } },
  grossLimit: { label: { en: 'Risk policy: gross exposure limit', zh: '风险政策：总敞口上限' }, unit: { en: '× NAV', zh: '倍净值' },
    help: { en: 'Sum of absolute weights the Portfolio may hold; 1 means fully invested without leverage.', zh: '组合可持有的权重绝对值之和；1 表示满仓且不加杠杆。' } },
  maxAbsWeight: { label: { en: 'Risk policy: maximum weight per asset', zh: '风险政策：单资产最大权重' }, unit: { en: 'fraction of NAV', zh: '占净值比例' },
    help: { en: 'Absolute weight cap for every tradable asset: at most the gross limit, or half of it when both long and short positions are allowed.', zh: '每个可交易资产的权重绝对值上限：不超过总敞口上限；同时允许多空时不超过其一半。' } },
  annualizedVolatilityCeiling: { label: { en: 'Risk policy: annualized volatility ceiling', zh: '风险政策：年化波动率上限' }, unit: { en: 'fraction (0.15 = 15%)', zh: '比例（0.15 = 15%）' },
    help: { en: 'Core scales exposure down when trailing covariance volatility exceeds this ceiling; it never scales up.', zh: '滚动协方差波动率超过该上限时 Core 降低敞口，从不放大。' } },
  referenceNav: { label: { en: 'Reference NAV for capacity evidence', zh: '容量证据的参考净值' }, unit: { en: 'dataset currency', zh: '数据集计价货币' },
    help: { en: 'Notional Core uses for capacity evidence (trade size against trailing dollar volume).', zh: 'Core 计算容量证据时使用的名义资金（成交额相对滚动成交金额）。' } },
}

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
/** A plain decimal or exponent literal; blank, hex, Infinity and NaN are not numbers here. */
export function parseNumber(text: string): number | null {
  const value = text.trim()
  if (!DECIMAL.test(value)) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
const sent = (text: string) => parseNumber(text) ?? Number.NaN
export const assetText = (values: Record<string, string>, symbol: string): string => Object.hasOwn(values, symbol) ? values[symbol] : ''
const filled = (values: Record<string, string>, symbols: string[]) => symbols.filter(s => assetText(values, s).trim() !== '')

/** Direction follows the confirmed roles exactly as Core checks it; it is shown, never chosen silently. */
export function directionFor(roles: Record<string, Role>): StrategyMandate['direction'] | null {
  const values = Object.values(roles)
  const long = values.some(r => r === 'long-only' || r === 'two-sided')
  const short = values.some(r => r === 'short-only' || r === 'two-sided')
  return long && short ? 'long-short' : long ? 'long' : short ? 'short' : null
}

/** Builds the caller mandate only from the visible form; `callerConfirmed` mirrors the explicit checkbox. */
export function mandateFrom(question: string, roles: Record<string, Role>, benchmark: Benchmark, benchmarkAsset: string, policy: Policy, confirmed: boolean, extras: MandateExtras = NO_EXTRAS): StrategyMandate {
  const symbols = Object.keys(roles)
  const tradable = symbols.filter(s => roles[s] !== 'context-only')
  const equal = Object.fromEntries(tradable.map(s => [s, 1 / tradable.length]))
  const caps = Object.fromEntries(filled(extras.assetCaps, symbols).map(s => [s, sent(extras.assetCaps[s])]))
  const weights = Object.fromEntries(filled(extras.benchmarkWeights, symbols).map(s => [s, sent(extras.benchmarkWeights[s])]))
  return {
    schemaVersion: 1, kind: 'autoquant-strategy-mandate', question: question.trim(),
    direction: directionFor(roles) ?? 'long', positionRoles: roles,
    benchmarkPolicy: benchmark === 'cash' ? { kind: 'cash', symbol: null } : benchmark === 'asset' ? { kind: 'asset', symbol: benchmarkAsset } : { kind: 'fixed-weights', weights: benchmark === 'fixed-weights' ? weights : equal },
    portfolioPolicy: {
      grossLimit: sent(policy.grossLimit), maxAbsWeight: sent(policy.maxAbsWeight), assetMaxAbsWeights: caps, annualizedVolatilityCeiling: sent(policy.annualizedVolatilityCeiling),
      baseCostBps: sent(policy.baseCostBps), noTradeOneWay: sent(policy.noTradeOneWay), referenceNav: sent(policy.referenceNav),
      decisionSchedule: extras.scheduleKind === 'calendar-month-end' ? { kind: 'calendar-month-end' } : { kind: 'every-bars', bars: sent(policy.bars), anchor: extras.anchor },
    },
    callerConfirmed: confirmed,
  }
}

/** Core's displayed starting values as form text; nothing here is confirmed until the caller ticks the box. */
export function formDefaults(d: StrategyMandate, assets: string[]): { policy: Policy; benchmark: Benchmark; benchmarkAsset: string; extras: MandateExtras } {
  const p = d.portfolioPolicy
  const s = p.decisionSchedule
  const text = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([symbol, value]) => [symbol, String(value)]))
  const b = d.benchmarkPolicy
  const tradable = assets.filter(symbol => d.positionRoles[symbol] !== 'context-only')
  const equal = b.kind === 'fixed-weights' && tradable.length > 0 && Object.keys(b.weights).length === tradable.length && tradable.every(symbol => Object.hasOwn(b.weights, symbol) && Math.abs(b.weights[symbol] - 1 / tradable.length) <= 1e-12)
  return {
    policy: { grossLimit: String(p.grossLimit), maxAbsWeight: String(p.maxAbsWeight), annualizedVolatilityCeiling: String(p.annualizedVolatilityCeiling), baseCostBps: String(p.baseCostBps), noTradeOneWay: String(p.noTradeOneWay), referenceNav: String(p.referenceNav), bars: String(s.kind === 'every-bars' ? s.bars : 1) },
    benchmark: b.kind === 'cash' ? 'cash' : b.kind === 'asset' ? 'asset' : equal ? 'equal-weight' : 'fixed-weights',
    benchmarkAsset: b.kind === 'asset' ? b.symbol : assets[assets.length - 1] ?? '',
    extras: { scheduleKind: s.kind, anchor: s.kind === 'every-bars' ? s.anchor : 'dataset-start', assetCaps: text(p.assetMaxAbsWeights),
      benchmarkWeights: b.kind === 'fixed-weights' ? text(b.weights) : Object.fromEntries(tradable.map(symbol => [symbol, String(1 / tradable.length)])) },
  }
}

const QUESTION_CONTROL = BOUNDS.question.controlCodePoints
const QUESTION_STRIPPED = new Set(BOUNDS.question.strippedCodePoints)
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 12 })
const inBound = (value: number, b: Bound, max = b.max ?? Infinity) => (b.minInclusive ? value >= b.min : value > b.min) && value <= max
/** "0 < x ≤ 2": the bound as Core enforces it, with an optional tighter upper limit. */
export function rangeText(b: Bound, max = b.max): string {
  return `${fmt(b.min)} ${b.minInclusive ? '≤' : '<'} x${max === undefined ? '' : ` ≤ ${fmt(max)}`}`
}

/** The upper limit Core applies to maxAbsWeight for these roles and this gross limit, or null while the gross limit is invalid. */
export function maxAbsWeightLimit(policy: Policy, roles: Record<string, Role>): number | null {
  const gross = parseNumber(policy.grossLimit)
  if (gross === null || !inBound(gross, BOUNDS.policy.grossLimit)) return null
  return Math.min(BOUNDS.policy.maxAbsWeight.max, gross * (directionFor(roles) === 'long-short' ? BOUNDS.policy.maxAbsWeight.bothSidesFactor : 1))
}

/** The preview may be requested only after the explicit confirmation and with no refusal left. */
export function canPreview(confirmed: boolean, errors: MandateErrors): boolean {
  return confirmed && Object.keys(errors).length === 0
}

/** Client-side refusals, worded as Core's refusals, so an out-of-bound fact never reaches the preview. */
export function validateMandate(form: MandateForm): MandateErrors {
  const errors: MandateErrors = {}
  const { policy, roles, extras } = form
  const symbols = Object.keys(roles)
  if (!new RegExp(BOUNDS.newProjectPattern).test(form.newId)) {
    errors.newProject = { en: 'newProject must contain lowercase letters, digits and dashes (start with a letter or digit, at most 64 characters).', zh: '新研究台标识只能包含小写字母、数字和连字符（以字母或数字开头，最多 64 个字符）。' }
  }
  // The payload sends the trimmed question; Core refuses a control character anywhere in it and a character
  // Python's strip() removes at either end (after trim() that leaves, for example, a trailing U+0085).
  const question = form.question.trim()
  const codes = [...question].map(ch => ch.codePointAt(0) ?? 0)
  const length = codes.length
  const control = codes.some(code => QUESTION_CONTROL.some(([low, high]) => code >= low && code <= high))
    || (length > 0 && (QUESTION_STRIPPED.has(codes[0]) || QUESTION_STRIPPED.has(codes[length - 1])))
  if (control || length < BOUNDS.question.minLength || length > BOUNDS.question.maxLength) {
    const { minLength: min, maxLength: max } = BOUNDS.question
    errors.question = control
      ? { en: `question must be ${min} to ${max} plain characters. Remove line breaks and control characters.`, zh: `策略问题须为 ${min} 到 ${max} 个纯文本字符，请删除换行和控制字符。` }
      : { en: `question must be ${min} to ${max} plain characters. It has ${length}.`, zh: `策略问题须为 ${min} 到 ${max} 个纯文本字符，当前为 ${length} 个。` }
  }
  if (!directionFor(roles)) errors.direction = { en: 'At least one asset must be tradable.', zh: '至少需要一个可交易资产。' }
  for (const key of Object.keys(BOUNDS.policy) as PolicyKey[]) {
    if (key === 'bars' && extras.scheduleKind !== 'every-bars') continue
    const b: Bound = BOUNDS.policy[key]
    const value = parseNumber(policy[key])
    if (b.integer) {
      if (value === null || !Number.isInteger(value) || !inBound(value, b)) errors[key] = { en: `Every-bars schedule bars must be an integer from ${fmt(b.min)} to ${fmt(b.max ?? Infinity)}`, zh: `每 N 根 K 线调仓的 N 必须是 ${fmt(b.min)} 到 ${fmt(b.max ?? Infinity)} 的整数` }
    } else if (value === null) {
      errors[key] = { en: `${key} must be a finite number`, zh: `${key} 必须是有限数值` }
    } else if (!inBound(value, b)) {
      errors[key] = { en: `${key} is outside its supported bound (${rangeText(b)})`, zh: `${key} 超出支持范围（${rangeText(b)}）` }
    }
  }
  const limit = maxAbsWeightLimit(policy, roles)
  const cap = parseNumber(policy.maxAbsWeight)
  if (!errors.maxAbsWeight && cap !== null && limit !== null && cap > limit) {
    errors.maxAbsWeight = directionFor(roles) === 'long-short'
      ? { en: `maxAbsWeight exceeds the permitted directional side budget: at most ${fmt(limit)}, half of grossLimit, because both long and short positions are allowed.`, zh: `maxAbsWeight 超出允许的单边预算：同时允许多空时最多为总敞口上限的一半，即 ${fmt(limit)}。` }
      : { en: `maxAbsWeight exceeds the permitted directional side budget: at most grossLimit, ${fmt(limit)}.`, zh: `maxAbsWeight 超出允许的单边预算：最多等于总敞口上限 ${fmt(limit)}。` }
  }
  const capLimit = errors.maxAbsWeight ? null : cap
  for (const symbol of filled(extras.assetCaps, symbols)) {
    const value = parseNumber(extras.assetCaps[symbol])
    if (value === null) errors[`cap:${symbol}`] = { en: 'Asset caps must be finite numbers', zh: '单资产上限必须是有限数值' }
    else if (roles[symbol] === 'context-only') errors[`cap:${symbol}`] = { en: 'A context-only asset cannot receive a position cap', zh: '仅作参考的资产不能设置持仓上限' }
    else if (!inBound(value, BOUNDS.assetCap, capLimit ?? Infinity)) errors[`cap:${symbol}`] = { en: `Per-asset caps must be positive and no greater than maxAbsWeight (${rangeText(BOUNDS.assetCap, capLimit ?? undefined)})`, zh: `单资产上限必须为正且不超过 maxAbsWeight（${rangeText(BOUNDS.assetCap, capLimit ?? undefined)}）` }
  }
  if (form.benchmark === 'fixed-weights') {
    const b = BOUNDS.benchmarkWeight
    const entered = filled(extras.benchmarkWeights, symbols)
    const values = entered.map(symbol => [symbol, parseNumber(extras.benchmarkWeights[symbol])] as const)
    for (const [symbol, value] of values) {
      if (value === null || !inBound(value, b)) errors[`weight:${symbol}`] = { en: 'Every funded benchmark weight must be finite and in (0, 1]', zh: '每个基准权重必须是 (0, 1] 区间内的有限数值' }
    }
    if (!entered.length) errors.benchmarkWeights = { en: 'Fixed-weight benchmark weights must be a non-empty object: enter at least one weight.', zh: '固定权重基准至少需要填写一个权重。' }
    else if (values.every(([symbol]) => !errors[`weight:${symbol}`])) {
      const sum = values.reduce((total, [, value]) => total + (value ?? 0), 0)
      if (Math.abs(sum - b.sum) > b.sumTolerance) errors.benchmarkWeights = { en: `Fixed-weight benchmark weights must sum to ${fmt(b.sum)}. They sum to ${fmt(sum)}.`, zh: `固定权重基准的权重之和必须为 ${fmt(b.sum)}，当前为 ${fmt(sum)}。` }
    }
  }
  return errors
}
