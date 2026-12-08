import { Checkbox } from '../components/ui'
export function PredictionAssetCheckbox({ asset, checked, onChange }: {
  asset: string; checked: boolean; onChange: (selected: boolean) => void
}) {
  return <label><Checkbox aria-label={asset} value={asset} checked={checked} onChange={e => onChange(e.target.checked)} /><span translate="no">{asset}</span></label>
}
