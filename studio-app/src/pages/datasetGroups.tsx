import type { DatasetChoice } from '../actions/ideaApi'
import { uiValue } from '../i18n'

export type DatasetGroup = { key: string; label: string; datasets: DatasetChoice[] }

/**
 * Staged packages grouped by asset class (when the server publishes it) and base interval (`frequency`), in the server's
 * order. Every listed package stays selectable, whatever its interval.
 */
export function datasetGroups(datasets: readonly DatasetChoice[]): DatasetGroup[] {
  const groups = new Map<string, DatasetGroup>()
  for (const d of datasets) {
    const parts = [d.assetClass ? uiValue(d.assetClass) : null, d.frequency || null].filter((p): p is string => !!p)
    const key = JSON.stringify([d.assetClass ?? null, d.frequency ?? null])
    const group = groups.get(key) ?? { key, label: parts.join(' · ') || '—', datasets: [] }
    group.datasets.push(d)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** The options of a staged-dataset select, one `<optgroup>` per asset class and base interval. */
export function DatasetOptions({ datasets }: { datasets: readonly DatasetChoice[] }) {
  return <>{datasetGroups(datasets).map(g => <optgroup key={g.key} label={g.label}>
    {g.datasets.map(d => <option key={d.path} value={d.path}>{d.id} · {d.provider}</option>)}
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
