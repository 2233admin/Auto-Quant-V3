import type { StrategyConversion, StrategyLineage, StrategyMandate } from '../../api'
import { directionFor, ROLES, type MandateSeed, type Role } from '../../actions/strategyMandate'

type DeskMandate = NonNullable<StrategyLineage['mandate']>
type Policy = StrategyMandate['portfolioPolicy']
const SCALARS = ['grossLimit', 'maxAbsWeight', 'annualizedVolatilityCeiling', 'baseCostBps', 'noTradeOneWay', 'referenceNav'] as const

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const numbers = (v: unknown): v is Record<string, number> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(finite)
const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as string[]).includes(v)

function benchmarkOf(b: DeskMandate['benchmarkPolicy'] | undefined): StrategyMandate['benchmarkPolicy'] | null {
  if (!b) return null
  if (b.kind === 'cash') return { kind: 'cash', symbol: null }
  if (b.kind === 'asset' && typeof b.symbol === 'string') return { kind: 'asset', symbol: b.symbol }
  if (b.kind === 'fixed-weights' && numbers(b.weights)) return { kind: 'fixed-weights', weights: { ...b.weights } }
  return null
}

function scheduleOf(s: Policy['decisionSchedule'] | undefined): Policy['decisionSchedule'] | null {
  if (s?.kind === 'calendar-month-end') return { kind: 'calendar-month-end' }
  if (s?.kind === 'every-bars' && Number.isInteger(s.bars) && (s.anchor === 'dataset-start' || s.anchor === 'session-start')) return { kind: 'every-bars', bars: s.bars, anchor: s.anchor }
  return null
}

/**
 * The conversion dialog's starting values taken from this desk's recorded mandate (Core `lineage_summary`: question,
 * roles, benchmark, the whole portfolio policy). A fact the snapshot does not publish (older servers omit the question)
 * keeps the source route's own Core default. Nothing is confirmed here.
 */
export function deskConversion(source: StrategyConversion, desk: DeskMandate | null | undefined, newProject: string): StrategyConversion {
  const d = source.defaults
  const roles: Record<string, Role> = Object.fromEntries(source.assets.map((symbol) => {
    const role = desk?.positionRoles?.[symbol]
    return [symbol, isRole(role) ? role : d.positionRoles[symbol] ?? 'long-only']
  }))
  const p = desk?.portfolioPolicy
  const policy: Policy = { ...d.portfolioPolicy, assetMaxAbsWeights: { ...d.portfolioPolicy.assetMaxAbsWeights } }
  for (const key of SCALARS) {
    const value = p?.[key]
    if (finite(value)) policy[key] = value
  }
  const caps = p?.assetMaxAbsWeights
  if (numbers(caps)) policy.assetMaxAbsWeights = { ...caps }
  policy.decisionSchedule = scheduleOf(p?.decisionSchedule) ?? d.portfolioPolicy.decisionSchedule
  const question = desk?.question
  const defaults: StrategyMandate = {
    ...d, question: typeof question === 'string' && question.trim() ? question : d.question, direction: directionFor(roles) ?? d.direction, positionRoles: roles,
    benchmarkPolicy: benchmarkOf(desk?.benchmarkPolicy ?? undefined) ?? d.benchmarkPolicy, portfolioPolicy: policy, callerConfirmed: false,
  }
  return { ...source, defaults, suggestedProjectId: newProject }
}

/**
 * `strategy.fork` keeps this desk's request, so its form starts from this desk's own published mandate alone. Null when a
 * role, the benchmark or a portfolio-policy fact is missing or malformed; a missing question stays blank for the owner.
 */
export function forkSeed(desk: DeskMandate | null | undefined, newProject: string): MandateSeed | null {
  const entries = Object.entries(desk?.positionRoles ?? {})
  if (!desk || !entries.length || !entries.every(([, role]) => isRole(role))) return null
  const roles = Object.fromEntries(entries) as Record<string, Role>
  const p = desk.portfolioPolicy
  const benchmark = benchmarkOf(desk.benchmarkPolicy ?? undefined)
  const schedule = scheduleOf(p?.decisionSchedule)
  const direction = directionFor(roles)
  if (!p || !benchmark || !schedule || !direction || !SCALARS.every(key => finite(p[key])) || !numbers(p.assetMaxAbsWeights)) return null
  const policy = { ...Object.fromEntries(SCALARS.map(key => [key, p[key]])), assetMaxAbsWeights: { ...p.assetMaxAbsWeights }, decisionSchedule: schedule } as Policy
  const question = typeof desk.question === 'string' ? desk.question : ''
  return {
    assets: entries.map(([symbol]) => symbol), suggestedProjectId: newProject,
    defaults: { schemaVersion: 1, kind: 'autoquant-strategy-mandate', question, direction, positionRoles: roles, benchmarkPolicy: benchmark, portfolioPolicy: policy, callerConfirmed: false },
  }
}

/** A fresh desk id next to this one: `desk-2`, `desk-3`… (a trailing number counts on), never one already `taken`. */
export function nextDeskId(desk: string, taken: readonly string[] = []): string {
  const match = /^(.*?)-(\d+)$/.exec(desk)
  const base = match ? match[1] : desk
  for (let n = match ? Number(match[2]) + 1 : 2; ; n++) {
    const suffix = `-${n}`
    const id = `${base.slice(0, 64 - suffix.length).replace(/-+$/, '')}${suffix}`
    if (id !== desk && !taken.includes(id)) return id
  }
}
