import { getLanguage, translate } from '../i18n'
import { differenceText } from '../pages/compare/comparisonCopy'
import { RUN_LETTERS, runKey, type Difference, type HistoryRun } from './runHistoryApi'

/**
 * A preview of Core's comparability rule (`autoquant/run_compare.py`: FIELDS, REQUIRED and `_missing_authority`) over the
 * `protocol` each history row already publishes. It explains a selection before the Core check answers; the Core
 * `run-compare` decision stays the final say and is shown unchanged.
 */
export const BASIS_FIELDS = ['objectKind', 'lane', 'study', 'datasetId', 'datasetHash', 'splitWindows', 'horizon', 'costModel', 'objective'] as const
export type BasisField = (typeof BASIS_FIELDS)[number]
export type BasisGap = { field: BasisField; reason: 'different' | 'missing' }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** Python truthiness of a JSON value: null, false, 0, '', [] and {} are all empty. */
const present = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isObj(v) ? Object.keys(v).length > 0 : !!v)

/** Python `==` on JSON values: dict keys compare as a set, not in order. */
function same(x: unknown, y: unknown): boolean {
  if (x === y) return true
  if (Array.isArray(x) || Array.isArray(y)) return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => same(v, y[i]))
  if (!isObj(x) || !isObj(y)) return false
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every(k => Object.hasOwn(y, k) && same(x[k], y[k]))
}

function missingAuthority(field: BasisField, value: unknown): boolean {
  // The cost model is optional, but an unknown cost contract never establishes a common baseline.
  if (field === 'costModel') return isObj(value) && value.unknown === true && Object.keys(value).length === 1
  if (!present(value)) return true
  if (field === 'splitWindows') return !isObj(value) || ['train', 'validation', 'test'].some(split => {
    const window = value[split]
    return !isObj(window) || !present(window.start) || !present(window.end)
  })
  if (field === 'horizon') return !isObj(value) || !present(value.primaryForwardBars)
  return false
}

/** Fields on which `run` cannot share `reference`'s evaluation authority, in Core's field order. */
export function basisGaps(reference: HistoryRun, run: HistoryRun): BasisGap[] {
  const a: Obj = reference.protocol ?? {}
  const b: Obj = run.protocol ?? {}
  return BASIS_FIELDS.flatMap((field): BasisGap[] => {
    const left = a[field] ?? null
    const right = b[field] ?? null
    if (missingAuthority(field, left) || missingAuthority(field, right)) return [{ field, reason: 'missing' }]
    return same(left, right) ? [] : [{ field, reason: 'different' }]
  })
}

/** "Only Runs that share A’s published evaluation baseline": the picked Runs always stay; with no reference nothing is hidden. */
export function keepOnBasis(reference: HistoryRun | undefined, picked: string[], on: boolean) {
  return (r: HistoryRun) => !on || !reference || picked.includes(runKey(r)) || !basisGaps(reference, r).length
}

/** The same field and reason words as Core's refusal ("Dataset hash (Different), Split windows (Missing)"). */
export const gapText = (gaps: BasisGap[]) => differenceText(gaps.map(g => ({ ...g, a: null, b: null }) as Difference))

const tr = (en: string, zh: string) => translate(getLanguage(), en, zh)

/**
 * The ≠ note on a row that cannot share the reference Run A's evaluation baseline. A field can be equal on both Runs and
 * still lack authority (an unknown cost model), so the note says "not on A’s baseline", never "differs".
 */
export const rowBasisNote = (gaps: BasisGap[]) => (gaps.length ? tr('Not on A’s evaluation baseline: {0}', '与 A 的评估基线不一致或缺失：{0}').replace('{0}', gapText(gaps)) : undefined)

/**
 * The early explanation for a selection, in reference order: empty when the published protocols establish a common
 * baseline. One selected Run names itself as the reference so the row marks have a meaning.
 */
export function basisHint(runs: HistoryRun[]): string {
  if (runs.length === 1) return tr('A is the reference Run. ≠ marks Runs that do not share A’s published evaluation baseline.', 'A 是参考运行。≠ 标出未与 A 共享已发布评估基线的运行。')
  const parts = runs.slice(1).flatMap((run, i) => {
    const gaps = basisGaps(runs[0], run)
    return gaps.length ? [`${RUN_LETTERS[i + 1]} — ${gapText(gaps)}`] : []
  })
  return parts.length ? tr('Published protocols do not establish a common evaluation baseline: {0}. Core’s check has the final say.', '已发布协议无法确立共同评估基线：{0}。以核心检查结果为准。').replace('{0}', parts.join('; ')) : ''
}
