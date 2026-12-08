import type { ProjectSummary } from '../api'
import { getLanguage, translate } from '../i18n'
import { FACTOR_FILTERS } from './LibraryCards'
import { facetRows } from './libraryView'

type Language = ReturnType<typeof getLanguage>

/**
 * Search text, asset-class facet and toolbar selection of the Factor library rows. They read only what the library
 * projection publishes (`autoquant/studio_library.py`): the Project summary, the factor summary and the bound
 * `request.json` that projection copies verbatim. Nothing is inferred from names and no statistic is computed. Core copies
 * the request without re-validating it, so every request field is type-checked here before use.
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

// A Map, not an object literal: a published value such as `constructor` must never resolve an inherited key.
const CLASS_LABELS = new Map<string, readonly [string, string]>([
  ['equity', ['Equity', '股票']], ['fund', ['Fund', '基金']], ['index', ['Index', '指数']], ['future', ['Futures', '期货']],
  ['forex', ['Forex', '外汇']], ['crypto', ['Crypto', '加密资产']], ['other', ['Other', '其他']],
  [MIXED_CLASSES, ['Mixed', '多类别']], [UNDECLARED_CLASS, ['Undeclared', '未声明']], ['All', ['All', '全部']],
])

/** Tab and badge text of an asset-class value; a value outside Core's list is shown as published. */
export const assetClassLabel = (value: string, language: Language) => {
  const label = CLASS_LABELS.get(value)
  return label ? translate(language, label[0], label[1]) : value
}

/**
 * The declared asset class of the factor's prediction population, or of every declared asset when the request names no
 * population: the single class, `MIXED_CLASSES` when they differ, `UNDECLARED_CLASS` when any member of that population
 * declares no class (a partial declaration is not a declaration). Context-only inputs outside the population do not
 * decide the class.
 */
export const assetClassOf = (p: ProjectSummary): string => assetClassOfRequest(requestOf(p))

/** `assetClassOf` for any bound Research Request (`library.factor.request` or `library.strategy.request`, same shape). */
export function assetClassOfRequest(request: unknown): string {
  const assets = declaredAssets(request)
  const population = new Set(predictionAssets(request))
  const scoped = population.size ? assets.filter((a) => population.has(a.symbol)) : assets
  const listed = new Set(scoped.map((a) => a.symbol))
  if (!scoped.length || scoped.some((a) => a.assetClass === null) || [...population].some((s) => !listed.has(s))) return UNDECLARED_CLASS
  const classes = new Set(scoped.flatMap((a) => (a.assetClass === null ? [] : [a.assetClass])))
  return classes.size === 1 ? [...classes][0] : MIXED_CLASSES
}

/**
 * Tabs for the asset-class facet: `All`, then Core's classes that occur, any other published value, `Mixed` and
 * `Undeclared`. Empty when no row declares a class, so a library without declared classes shows no extra tabs.
 */
export function assetClassOptions(rows: readonly ProjectSummary[], of: (p: ProjectSummary) => string = assetClassOf): string[] {
  const present = new Set(rows.map(of))
  if (![...present].some((c) => c !== UNDECLARED_CLASS)) return []
  const known: readonly string[] = ASSET_CLASSES
  const other = [...present].filter((c) => !known.includes(c) && c !== MIXED_CLASSES && c !== UNDECLARED_CLASS).sort()
  return ['All', ...known.filter((c) => present.has(c)), ...other, ...[MIXED_CLASSES, UNDECLARED_CLASS].filter((c) => present.has(c))]
}

/**
 * Lower-cased text the factor search covers: name, Project id, question, expression, Project description, request title
 * and hypotheses, declared asset symbols, prediction assets, the asset class in English and Chinese, and the dataset id
 * of the latest Run. Fields are joined by newlines so a query never matches across two fields. Boilerplate request text
 * (decision context, constraints) is left out because it is the same for every factor a template creates.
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
    field(factor?.dataset, 'id'),
  ].filter(isText).join('\n').toLowerCase()
}

/** True when the trimmed, case-insensitive query occurs in one searched field; an empty query matches every row. */
export function matchesSearch(text: string, query: string): boolean {
  const needle = query.trim().toLowerCase()
  return !needle || text.includes(needle)
}

/** The latest Run's published validation summary a row may show: none when the factor could not be tested. */
export const factorValidation = (p: ProjectSummary) => {
  const factor = p.library?.factor
  return factor?.validation && factor.verdict !== 'Could not be tested' ? factor.validation : null
}
/** Split filter value of a row. */
export const factorSplit = (p: ProjectSummary) => (factorValidation(p) ? 'Development' : 'No validation data')

/** What the library toolbar selects: free-text query, split, verdict tab and asset-class tab. */
export type FactorSelection = { query: string; split: string; verdict: string; assetClass: string }
export const NO_SELECTION: FactorSelection = { query: '', split: 'All', verdict: 'All', assetClass: 'All' }

/** Search text, asset class and asset-class tabs of every factor row, computed once per workspace payload. */
export type FactorIndex = { rows: readonly ProjectSummary[]; text: Map<ProjectSummary, string>; classOf: Map<ProjectSummary, string>; classOptions: string[] }
export function indexFactors(rows: readonly ProjectSummary[]): FactorIndex {
  return { rows, text: new Map(rows.map((p) => [p, factorSearchText(p)])), classOf: new Map(rows.map((p) => [p, assetClassOf(p)])), classOptions: assetClassOptions(rows) }
}

/**
 * Rows the library shows for one selection (cards and list share them), the verdict and asset-class tab counts, the
 * asset class in effect and whether the selection narrows the list. Each tab counts what selecting it would show. A
 * selected asset class that is no longer a tab (a refresh removed its last factor, or no factor declares a class any
 * more) does not filter: the class in effect falls back to All, so no filter applies without a pressed tab.
 */
export function selectFactors(index: FactorIndex, selection: FactorSelection) {
  const assetClass = index.classOptions.includes(selection.assetClass) ? selection.assetClass : 'All'
  const matching = index.rows.filter((p) => (selection.split === 'All' || factorSplit(p) === selection.split) && matchesSearch(index.text.get(p) ?? '', selection.query))
  const facets = facetRows(matching, [
    { options: FACTOR_FILTERS, selected: selection.verdict, of: (p) => p.library?.factor?.verdict ?? '' },
    { options: index.classOptions, selected: assetClass, of: (p) => index.classOf.get(p) ?? UNDECLARED_CLASS },
  ])
  const [verdictCounts, classCounts] = facets.counts
  const filtered = selection.verdict !== 'All' || assetClass !== 'All' || selection.split !== 'All' || selection.query !== ''
  return { shown: facets.shown, verdictCounts, classCounts, assetClass, filtered }
}
