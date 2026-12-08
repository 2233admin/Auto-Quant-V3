import type { DatasetChoice } from '../actions/ideaApi'
import { getLanguage } from '../i18n'
import { assetClassLabel, MIXED_CLASSES } from '../library/factorFacets'

export type DatasetGroup = { key: string; label: string; datasets: DatasetChoice[] }

/**
 * Staged packages grouped by their declared asset class (`assetClass`, when the server publishes it; `mixed` when the
 * assets declare different classes) and base interval (`frequency`), in the server's order. Nothing is inferred from a
 * name or ticker. Every listed package stays selectable, whatever its interval.
 */
export function datasetGroups(datasets: readonly DatasetChoice[]): DatasetGroup[] {
  const groups = new Map<string, DatasetGroup>()
  for (const d of datasets) {
    const declared = d.assetClass ? assetClassLabel(d.assetClass === 'mixed' ? MIXED_CLASSES : d.assetClass, getLanguage()) : null
    const parts = [declared, d.frequency || null].filter((p): p is string => !!p)
    const key = JSON.stringify([d.assetClass ?? null, d.frequency ?? null])
    const group = groups.get(key) ?? { key, label: parts.join(' · ') || '—', datasets: [] }
    group.datasets.push(d)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** A package's option text: id and provider, then its declared venue and market calendar when published. */
export const datasetLabel = (d: DatasetChoice) => [d.id, d.provider, d.venue, d.market?.calendar].filter(Boolean).join(' · ')

/** The options of a staged-dataset select, one `<optgroup>` per asset class and base interval. */
export function DatasetOptions({ datasets }: { datasets: readonly DatasetChoice[] }) {
  return <>{datasetGroups(datasets).map(g => <optgroup key={g.key} label={g.label}>
    {g.datasets.map(d => <option key={d.path} value={d.path}>{datasetLabel(d)}</option>)}
  </optgroup>)}</>
}

/** The URL parameter that carries a dataset chosen in the New factor dialog to the new Project's page. */
export const DATASET_PARAM = 'dataset'
export const datasetSuffix = (path: string) => (path ? `&${DATASET_PARAM}=${encodeURIComponent(path)}` : '')
/** The chosen package from `search`, when the server lists it. */
export function presetDataset(search: string, datasets: readonly DatasetChoice[]): string {
  const wanted = new URLSearchParams(search).get(DATASET_PARAM)
  return wanted && datasets.some(d => d.path === wanted) ? wanted : ''
}
