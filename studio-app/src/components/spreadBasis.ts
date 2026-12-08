import type { SpreadAnnualization, SpreadPartition } from '../api'
import { uiTemplate, uiText } from '../i18n'

/** "Q5−Q1" from the published group names, null when Core names none (older Cores). */
export function partitionLabel(p: SpreadPartition | null | undefined): string | null {
  return p?.long && p?.short ? `${p.long}−${p.short}` : null
}

/** The validation spread's name: "Validation Q5−Q1 spread" from Core's group names, else the long-short spread as before. */
export function spreadTitle(p: SpreadPartition | null | undefined): string {
  const groups = partitionLabel(p)
  return groups ? uiTemplate('Validation {0} spread', [groups]) : uiText('Validation long-short spread')
}

/**
 * True when a long-short curve's levels restart at 1 in each split, so it is drawn split by split: Core's `compounding`
 * when published; from older Cores, exactly when the curve names its groups.
 */
export const splitLocalCurve = (p: SpreadPartition | null | undefined) =>
  typeof p?.compounding === 'string' ? p.compounding === 'split-local' : partitionLabel(p) !== null

/**
 * The tooltip of an annualized spread figure: the Study's frozen bars per year, or Core's reason the figure is null.
 * Undefined when Core publishes no annualization (older Cores), which keeps today's cells.
 */
export function annualizationNote(a: SpreadAnnualization | null | undefined): string | undefined {
  if (!a?.status) return undefined
  if (a.status === 'declared') return typeof a.periodsPerYear === 'number' ? uiTemplate('{0} bars per year', [a.periodsPerYear]) : undefined
  if (a.status === 'not-declared') return uiText('Bars per year not declared')
  if (a.status === 'not-return-outcome') return uiText('Outcome is not a return')
  return a.status
}
