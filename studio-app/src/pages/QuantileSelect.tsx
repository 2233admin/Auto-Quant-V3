import { uiTemplate, uiText } from '../i18n'
import { Info } from '../components/Info'
import { DEFAULT_QUANTILES, QUANTILE_CHOICES } from './ideaEditor'

/**
 * The tear-sheet group count of a new idea. It is frozen with the Study; Core and the server check it. `choices` are the
 * counts the server publishes for the chosen package (`groupsSupported.choices`), else the older fixed list; `reason` is
 * the server's reason when groups are unsupported, and disables the select.
 */
export function QuantileSelect({ value, onChange, choices, reason }: { value: number; onChange: (next: number) => void; choices?: readonly number[] | null; reason?: string | null }) {
  const counts = [...new Set([...(choices ?? QUANTILE_CHOICES), value])].sort((a, b) => a - b)
  return (
    <>
      <label className="afield"><span>{uiText("Tear-sheet groups")}<Info label={uiText("About tear-sheet groups")}><p>{uiText("Frozen with the Study. Needs at least one prediction asset per group.")}</p></Info></span>
        <select aria-label={uiText("Tear-sheet groups")} className="fe-input" value={value} disabled={!!reason} onChange={(e) => onChange(Number(e.target.value))}>
          {counts.map((count) => <option key={count} value={count}>{uiTemplate(count === DEFAULT_QUANTILES ? '{0} groups (default)' : '{0} groups', [count])}</option>)}
        </select>
        {reason && <small className="muted">{reason}</small>}
      </label>
    </>
  )
}
