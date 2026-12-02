import { uiText, uiTemplate } from '../../i18n'
import { MAX_COMPARE, MIN_COMPARE, RUN_LETTERS, type Comparison, type Difference } from '../../library/runHistoryApi'

const FIELDS: Record<string, string> = {
  objectKind: 'Object kind', lane: 'Lane', study: 'Study protocol', datasetId: 'Dataset id',
  datasetHash: 'Dataset hash', splitWindows: 'Split windows', horizon: 'Research horizon',
  costModel: 'Cost model', objective: 'Objective', runId: 'Run identity', sourceHash: 'Candidate source hash',
}
export const fieldLabel = (field: string) => uiText(FIELDS[field] ?? field)
export const reasonLabel = (reason: string) => uiText(reason === 'missing' ? 'Missing' : reason === 'same-run' ? 'Same Run' : 'Different')
export const differenceText = (differences: Difference[]) => differences.map(d => `${fieldLabel(d.field)} (${reasonLabel(d.reason)})`).join(', ')

export function compareReason(count: number, decision?: Comparison, error?: string): string {
  if (count < MIN_COMPARE || count > MAX_COMPARE) return uiText('Select two to four Runs to compare.')
  if (error) return uiTemplate('Could not verify comparison: {0}', [error])
  if (!decision) return uiText('Checking comparability…')
  if (decision.status === 'comparable') return count === 2
    ? uiText('Same evaluation baseline. Delta is subject minus baseline; validation only.')
    : uiTemplate('Same evaluation baseline for all {0} Runs; validation only. Best and worst mark each row for display; there is no overall winner.', [count])
  return uiTemplate('Not comparable: {0}', [decision.runDifferences.filter(r => r.differences.length)
    .map(r => `${RUN_LETTERS[r.run]} — ${differenceText(r.differences)}`).join('; ')])
}

/** Preserve a sign glyph on every finite delta, including exact zero. */
export const deltaText = (value: number | null, digits = 4) => value === null ? '—' : `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(digits)}`

/** Picker and column names; the first Run is the reference. */
export const runLabel = (index: number) => [uiText('Baseline (A)'), uiText('Subject (B)'), uiText('Subject (C)'), uiText('Subject (D)')][index] ?? RUN_LETTERS[index]
