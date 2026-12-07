import type { ProjectSummary } from '../api'
import { getLanguage, translate } from '../i18n'

type Language = ReturnType<typeof getLanguage>

/**
 * Search text and asset-class facet of one Factor library row. Both read only what the library projection publishes
 * (`autoquant/studio_library.py`): the Project summary, the factor summary and the bound `request.json` that projection
 * copies verbatim. Nothing is inferred from names and no statistic is computed. Core copies the request without
 * re-validating it, so every request field is type-checked here before use.
 */

type DeclaredAsset = { symbol: string; assetClass: string | null }

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const field = (value: unknown, key: string): unknown => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : [])

function declaredAssets(request: unknown): DeclaredAsset[] {
  const assets = field(request, 'assets')
  if (!Array.isArray(assets)) return []
  return assets.flatMap((asset) => {
    const symbol = field(asset, 'symbol'), assetClass = field(asset, 'assetClass')
    return isText(symbol) ? [{ symbol, assetClass: isText(assetClass) ? assetClass : null }] : []
  })
}

const predictionAssets = (request: unknown): string[] => texts(field(field(request, 'factorPolicy'), 'predictionAssets'))
const requestOf = (p: ProjectSummary): unknown => p.library?.factor?.request ?? null

/** Core's research-request asset classes (`ASSET_CLASSES` in `autoquant/briefs.py`), in tab order. */
export const ASSET_CLASSES = ['equity', 'fund', 'index', 'future', 'forex', 'crypto', 'other'] as const
/** The declared assets span more than one class. */
export const MIXED_CLASSES = ':mixed'
/** No bound request, or a request that declares no asset class. */
export const UNDECLARED_CLASS = ':undeclared'

const CLASS_LABELS: Record<string, [string, string]> = {
  equity: ['Equity', '股票'], fund: ['Fund', '基金'], index: ['Index', '指数'], future: ['Futures', '期货'],
  forex: ['Forex', '外汇'], crypto: ['Crypto', '加密资产'], other: ['Other', '其他'],
  [MIXED_CLASSES]: ['Mixed', '多类别'], [UNDECLARED_CLASS]: ['Undeclared', '未声明'], All: ['All', '全部'],
}

/** Tab and badge text of an asset-class value; a value outside Core's list is shown as published. */
export const assetClassLabel = (value: string, language: Language) => {
  const label = CLASS_LABELS[value]
  return label ? translate(language, label[0], label[1]) : value
}

/**
 * The declared asset class of the factor's prediction population, or of every declared asset when the request names no
 * population: the single class, `MIXED_CLASSES` when they differ, `UNDECLARED_CLASS` when none is declared. Context-only
 * inputs outside the population do not decide the class.
 */
export function assetClassOf(p: ProjectSummary): string {
  const request = requestOf(p)
  const assets = declaredAssets(request)
  const population = new Set(predictionAssets(request))
  const scoped = population.size ? assets.filter((a) => population.has(a.symbol)) : assets
  const classes = new Set(scoped.flatMap((a) => (a.assetClass ? [a.assetClass] : [])))
  if (classes.size === 0) return UNDECLARED_CLASS
  return classes.size === 1 ? [...classes][0] : MIXED_CLASSES
}

/**
 * Tabs for the asset-class facet: `All`, then Core's classes that occur, any other published value, `Mixed` and
 * `Undeclared`. Empty when no row declares a class, so a library without declared classes shows no extra tabs.
 */
export function assetClassOptions(rows: readonly ProjectSummary[]): string[] {
  const present = new Set(rows.map(assetClassOf))
  if (![...present].some((c) => c !== UNDECLARED_CLASS)) return []
  const known: readonly string[] = ASSET_CLASSES
  const other = [...present].filter((c) => !known.includes(c) && c !== MIXED_CLASSES && c !== UNDECLARED_CLASS).sort()
  return ['All', ...known.filter((c) => present.has(c)), ...other, ...[MIXED_CLASSES, UNDECLARED_CLASS].filter((c) => present.has(c))]
}

/**
 * Lower-cased text the factor search covers: name, Project id, question, expression, Project description, request title
 * and hypotheses, declared asset symbols, prediction assets and the asset class in English and Chinese. Fields are joined
 * by newlines so a query never matches across two fields. Boilerplate request text (decision context, constraints) is
 * left out because it is the same for every factor a template creates.
 */
export function factorSearchText(p: ProjectSummary): string {
  const factor = p.library?.factor
  const request = requestOf(p)
  const assetClass = assetClassOf(p)
  const classes = assetClass === UNDECLARED_CLASS ? [] : [assetClass.replace(/^:/, ''), assetClassLabel(assetClass, 'en'), assetClassLabel(assetClass, 'zh')]
  return [
    p.name, p.id, factor?.question, factor?.expression, p.description,
    field(request, 'title'), ...texts(field(request, 'hypotheses')),
    ...declaredAssets(request).map((a) => a.symbol), ...predictionAssets(request), ...classes,
  ].filter(isText).join('\n').toLowerCase()
}

/** True when the trimmed, case-insensitive query occurs in one searched field; an empty query matches every row. */
export function matchesSearch(text: string, query: string): boolean {
  const needle = query.trim().toLowerCase()
  return !needle || text.includes(needle)
}
