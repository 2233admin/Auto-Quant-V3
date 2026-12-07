import { uiText } from '../i18n'

/** The bounds Core and the Studio server apply to a Study's declared bars per year (`judge.periods_per_year`). */
export const PERIODS_PER_YEAR_MINIMUM = 1
export const PERIODS_PER_YEAR_MAXIMUM = 525600

export type BarsPerYear = { ok: true; value: number | null } | { ok: false; reason: string }

/** Read the optional field: empty is valid and means nothing is declared; otherwise a plain decimal inside Core's bounds. */
export function parseBarsPerYear(text: string): BarsPerYear {
  const trimmed = text.trim()
  if (!trimmed) return { ok: true, value: null }
  const value = /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isFinite(value) || value < PERIODS_PER_YEAR_MINIMUM || value > PERIODS_PER_YEAR_MAXIMUM) {
    return { ok: false, reason: 'Bars per year must be a number from 1 to 525600, or empty.' }
  }
  return { ok: true, value }
}

/** The intake preview addition: nothing for an empty or invalid field, so an undeclared Study keeps its original bytes. */
export function barsPerYearParam(text: string): { periodsPerYear?: number } {
  const parsed = parseBarsPerYear(text)
  return parsed.ok && parsed.value !== null ? { periodsPerYear: parsed.value } : {}
}

/**
 * Optional bars per year of a new idea, beside its tear-sheet group count. It is frozen with the Study and only adds
 * diagnostic annualized figures; the caller owns the number and Core never infers it.
 */
export function BarsPerYearField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const parsed = parseBarsPerYear(value)
  return (
    <>
      <label className="afield">{uiText("Bars per year (optional)")}
        <input aria-label={uiText("Bars per year (optional)")} className="fe-input" type="text" inputMode="decimal" value={value} aria-invalid={parsed.ok ? undefined : true} onChange={(e) => onChange(e.target.value)} />
      </label>
      <p className="small muted">{uiText("You own this number; Core never infers it. A 24/7 hourly series has 8760 bars per year, a 24/7 daily series 365, an exchange daily series roughly 240 to 252 depending on the market. Leave it empty for no annualized figures.")}</p>
      {!parsed.ok && <p className="sig small" role="alert">{uiText("Bars per year must be a number from 1 to 525600, or empty.")}</p>}
    </>
  )
}
