import { uiText } from '../i18n'
import type { FactorDiagnostics, FactorSplit, RankSummary } from '../api'

export const SPLITS: FactorSplit[] = ['train', 'validation', 'test']
export const SPLIT_LABEL: Record<FactorSplit, string> = { get train() { return uiText('Train') }, get validation() { return uiText('Validation') }, get test() { return uiText('Test') } }
/** What each split is for, in the words the Run's protocol uses. */
export const SPLIT_ROLE: Record<FactorSplit, string> = {
  get train() { return uiText('training') },
  get validation() { return uiText('selection') },
  get test() { return uiText('visible audit') },
}

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** The HAC standard error of a mean IC: the published mean divided by the published HAC t statistic. */
export function hacStandardError(summary: RankSummary): number | null {
  const { meanRankIc: mean, hacTStatistic: t } = summary
  if (!finite(mean) || !finite(t) || t === 0) return null
  return Math.abs(mean / t)
}

export type RollingPoint = { t: number; ic: number; split: FactorSplit }
/** Which published per-timestamp IC a path point carries: `rankIcH{h}` or `pearsonIcH{h}` (autoquant/factor_explorer.py). */
export type IcMeasure = 'rank' | 'pearson'
const IC_POINT_KEY: Record<IcMeasure, string> = { rank: 'rankIcH', pearson: 'pearsonIcH' }

/** Whether the IC path publishes a finite `pearsonIcH{h}` for any of `horizons`. */
export const publishesPearsonPath = (diagnostics: FactorDiagnostics, horizons: readonly number[]) =>
  diagnostics.icPath.points.some(p => horizons.some(h => finite(p[`pearsonIcH${h}`] as number | null | undefined)))

/** The published per-timestamp IC samples of one horizon and measure, in time order. */
export function samplePoints(diagnostics: FactorDiagnostics, horizon: number, measure: IcMeasure = 'rank'): RollingPoint[] {
  const key = `${IC_POINT_KEY[measure]}${horizon}`
  const points: RollingPoint[] = []
  for (const p of diagnostics.icPath.points) {
    const value = p[key]
    const t = Date.parse(p.timestamp)
    if (typeof value === 'number' && Number.isFinite(value) && Number.isFinite(t)) points.push({ t, ic: value, split: p.split })
  }
  return points.sort((a, b) => a.t - b.t)
}

/**
 * Upper estimate of the drawn width, in px, of one line of 12px chart text (axis, group, split and value labels): a CJK
 * character is one em; any other is 0.6 em in the sans face (its widest measured Latin average is 0.56) and 0.64 em in
 * the mono face of value labels (measured 0.62).
 */
export function chartTextWidth(text: string, mono = false): number {
  let width = 0
  for (const ch of text) width += /[⺀-鿿豈-﫿＀-￯]/.test(ch) ? 12 : (mono ? 0.64 : 0.6) * 12
  return width
}

/**
 * The first variant (one line, or several stacked lines) whose every line fits `room` px, so a label is shortened or
 * dropped before it overprints its neighbour; null when none fits. Every value stays in the chart's data table.
 */
export function fitLabel(variants: (string | string[])[], room: number): string[] | null {
  for (const variant of variants) {
    const lines = Array.isArray(variant) ? variant : [variant]
    if (lines.every((line) => chartTextWidth(line) <= room)) return lines
  }
  return null
}

export function niceTicks(min: number, max: number, target = 5): number[] {
  const span = max - min || 1
  const raw = span / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow
  const ticks: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v)
  return ticks
}
