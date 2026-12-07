import { coreWord, uiTemplate, uiText, uiValue } from '../../i18n'
import type { RunRow } from '../../api'
import { num, when } from '../../format'
import { primaryMetricLabel } from '../compare/comparisonMetrics'

/** Labels carry the headline number so the choice is informed; the value is the immutable Run id. */
export function runLabel(run: RunRow): string {
  return `${when(run.startedAt)} · ${uiTemplate('Candidate {0}', [coreWord(run.subject.kind)])} · ${primaryMetricLabel(run.primaryMetric)} ${num(run.primaryValue, 4)} · ${uiText(run.status)}`
}

/** `compact`: timestamp and status only. The headline number then sits in the page's stat chips, not in the option text. */
export function RunSelect({ label, runs, value, onChange, allowEmpty, bar, compact }: { label: string; runs: RunRow[]; value: string | undefined; onChange: (id: string) => void; allowEmpty?: boolean; bar?: boolean; compact?: boolean }) {
  const ordered = [...runs].sort((x, y) => y.startedAt.localeCompare(x.startedAt))
  return (
    <label className={bar ? 'runsel runsel--bar' : 'runsel'}>
      <span className={bar ? 'sr-only' : 'runsel-label'}>{uiValue(label)}</span>
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        {(allowEmpty || !value) && <option value="">{uiText("Choose a Run…")}</option>}
        {value && !ordered.some((run) => run.id === value) && <option value={value}>{uiText("Not a Run of this Project")}</option>}
        {ordered.map((run) => (
          <option key={run.id} value={run.id}>
            {compact ? uiTemplate("{0} UTC · {1}", [when(run.startedAt), uiText(run.status)]) : runLabel(run)}
          </option>
        ))}
      </select>
    </label>
  )
}
