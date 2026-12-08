import { Info } from '../components/Info'
import { type MetricId } from '../components/MetricExplanation'
import { Button, ButtonLink, Chip, Segmented } from '../components/ui'
import { translate, uiTemplate, uiText, useLanguage } from '../i18n'
import { useState, type ReactNode } from 'react'
import type { FactorCurveKind, FactorPoint, FactorSummary, ProjectSummary, SpreadPartition, StrategySummary } from '../api'
import { partitionLabel, splitLocalCurve } from '../components/spreadBasis'
import { utcDay } from '../format'
import { testVisible } from '../pages/testGate'
import { SignedValue } from '../components/workbench/SignedValue'
import { PageHeader } from '../components/ui/PageHeader'
import { signedNumber, signRole } from '../design/signConvention'
import type { Density, Sort } from './libraryView'
export { groupRows, meanOf, nextSort, sortRows, useLibraryView, type Sort } from './libraryView'
import './cards.css'
export const labels: Record<string, string> = { All: '全部', Supported: '支持', Inconclusive: '结论不明确', 'Not tested': '未测试', 'Could not be tested': '无法测试', Backtested: '已回测', Tuned: '已调优', Defined: '已定义', Development: '开发' }

export const FACTOR_FILTERS = ['All', 'Supported', 'Inconclusive', 'Not tested', 'Could not be tested'] as const
export function filterCounts<T>(rows: T[], filters: readonly string[], state: (r: T) => string) {
  return Object.fromEntries(filters.map(f => [f, f === 'All' ? rows.length : rows.filter(r => state(r) === f).length]))
}

/**
 * The library object type of a Project. A Project that publishes a Portfolio (strategy) projection is a strategy or a
 * multi-lane desk even when it also carries the Factor Study it inherited; only a Project with a Factor projection and
 * no strategy projection is a Factor object.
 */
export type LibraryKind = 'factor' | 'strategy'
export function libraryKind(p: Pick<ProjectSummary, 'library'>): LibraryKind | null {
  if (p.library?.strategy) return 'strategy'
  if (p.library?.factor) return 'factor'
  return null
}
export const isFactorProject = (p: Pick<ProjectSummary, 'library'>) => libraryKind(p) === 'factor'

const value = (v: number | null | undefined, digits: number, signed = false) => v == null ? '—' : `${signed && v >= 0 ? '+' : ''}${v.toFixed(digits)}`
export const factorMetricLine = (s: FactorSummary) => s.validation
  ? uiTemplate("Validation rank IC {0} · HAC t {1} · Trials {2}", [value(s.validation.meanRankIc, 3, true), value(s.validation.hacTStatistic, 1), s.trials])
  : uiTemplate("{0} · Trials {1}", [uiText(s.verdict), s.trials])
export const strategyMetricLine = (s: StrategySummary) => s.net
  ? uiTemplate("Net total return {0} · Net Sharpe {1} · Max drawdown {2}", [s.net.totalReturn == null ? '—' : value(s.net.totalReturn * 100, 2, true) + '%', value(s.net.sharpe, 2), s.net.maximumDrawdown == null ? '—' : value(s.net.maximumDrawdown * 100, 2) + '%'])
  : uiText("No Portfolio Run metrics yet")
export const factorPoints = (s: FactorSummary) => s.points.filter(p => p.split !== 'test' || testVisible(s.protocol, { testAudit: s.testAudit }))

export function LibraryTitle({ strategy = false, count }: { strategy?: boolean; count?: number }) {
  const title = uiText(strategy ? 'Strategies' : 'Factors')
  return <PageHeader icon={strategy ? 'strategies' : 'factors'} title={count === undefined ? title : `${title} (${count})`}
    description={uiText(strategy ? 'Build and backtest portfolios' : 'Manage factors and run analyses')} />
}

/**
 * Verdict, state or asset-class filter with counts. Reset appears only while a filter is set.
 * `display` names an option when its value is not a verdict or state word.
 */
export function LibraryFilter({ options, counts, selected, onSelect, onReset, label = 'Verdict', display }: { options: readonly string[]; counts: Record<string, number>; selected: string; onSelect: (value: string) => void; onReset?: () => void; label?: string; display?: (value: string) => string }) {
  const language = useLanguage()
  return <div className="library-facets">
    <Segmented className="library-filter" data-measure="filter" role="group" aria-label={uiTemplate("{0} filter", [uiText(label)])}>
      {options.map(f => <button className="ui-segment" type="button" key={f} aria-pressed={selected === f} onClick={() => onSelect(f)}>
        {display ? display(f) : language === 'zh' ? labels[f] ?? uiText(f) : f}<span>{counts[f]}</span>
      </button>)}
    </Segmented>
    {onReset && <Button variant="ghost" size="sm" className="library-reset" onClick={onReset}>{uiText("Reset filters")}</Button>}
  </div>
}

/** Accessible name of a factor's mini curve, shared by list rows and cards: named by its published groups when drawn split by split. */
export const factorCurveLabel = (partition?: SpreadPartition | null) => {
  const groups = splitLocalCurve(partition) ? partitionLabel(partition) : null
  return groups ? uiTemplate('{0} gross growth by split, permitted splits only', [groups]) : uiText("Latest Run long-short cumulative curve, permitted splits only")
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Index ranges `[first, last]` of consecutive points in the same split, in order. */
function splitRuns(splits: readonly string[]): [number, number][] {
  const runs: [number, number][] = []
  splits.forEach((s, i) => { if (i > 0 && s === splits[i - 1]) runs[runs.length - 1][1] = i; else runs.push([i, i]) })
  return runs
}

/** A compact chart kind: a Factor kind, or a Portfolio Run's `portfolio-net-growth` (`{timestamp,split,value}` net growth levels). */
export type CompactCurveKind = FactorCurveKind | 'portfolio-net-growth'

/**
 * Values a compact curve draws, in published order: growth levels, or for `rank-ic-by-horizon` the validation rank IC
 * of each horizon (one bar per horizon). Points without the field of their kind are skipped; nothing is derived.
 */
export function curveValues(points: readonly FactorPoint[], kind?: CompactCurveKind | null): number[] {
  return kind === 'rank-ic-by-horizon'
    ? points.flatMap(p => p.split === 'validation' && finite(p.meanRankIc) ? [p.meanRankIc] : [])
    : points.flatMap(p => finite(p.value) ? [p.value] : [])
}

/** True when a Factor curve of a known kind has enough points to draw: two levels for a line, one horizon for bars. */
export const factorCurveDrawable = (kind: CompactCurveKind | null | undefined, points: readonly FactorPoint[]) =>
  (kind === 'long-short-growth' || kind === 'rank-ic-by-horizon') && curveValues(points, kind).length >= (kind === 'rank-ic-by-horizon' ? 1 : 2)

/** True when a compact chart of any known kind has enough points: a Portfolio net growth line needs two levels. */
export const compactCurveDrawable = (kind: CompactCurveKind | null | undefined, points: readonly FactorPoint[]) =>
  kind === 'portfolio-net-growth' ? curveValues(points, kind).length >= 2 : factorCurveDrawable(kind, points)

/**
 * Validation sparkline. A growth line is drawn in the sign colour of its end value against `baseline` (the starting
 * level of the published curve, 1.0 for growth multiples), with a faint area under it. `rank-ic-by-horizon` draws one
 * bar per horizon around zero instead, each in the sign colour of its rank IC. Colours follow the Settings convention.
 * `splitLocal` levels restart at 1 in each split, so each split is its own line and no segment joins two splits.
 */
export function MiniCurve({ points, label, baseline = 1, kind, splitLocal = false }: { points: readonly FactorPoint[]; label: string; baseline?: number; kind?: CompactCurveKind | null; splitLocal?: boolean }) {
  const language = useLanguage()
  const values = curveValues(points, kind)
  const bars = kind === 'rank-ic-by-horizon'
  if (values.length < (bars ? 1 : 2)) return <span className="library-spark library-no-curve" data-measure="sparkline">{translate(language, 'No curve', '无曲线')}</span>
  if (bars) {
    const peak = Math.max(...values.map(Math.abs)) || 1
    const step = 104 / values.length, width = Math.max(1, step * 0.6)
    return <svg className="library-spark" data-measure="sparkline" data-curve={kind} viewBox="0 0 106 22" role="img" aria-label={label}>
      <line x1="0" x2="106" y1="11" y2="11" stroke="currentColor" strokeWidth=".5" opacity=".4" />
      {values.map((v, i) => { const h = Math.abs(v) / peak * 10; return <rect key={i} x={(1 + i * step + (step - width) / 2).toFixed(2)} y={(v >= 0 ? 11 - h : 11).toFixed(2)} width={width.toFixed(2)} height={h.toFixed(2)} fill="currentColor" data-sign={signRole(v)} /> })}
    </svg>
  }
  const low = Math.min(...values), high = Math.max(...values)
  const at = (v: number) => 21 - (v - low) / (high - low || 1) * 19
  const xAt = (i: number) => i * 104 / (values.length - 1)
  const coords = values.map((v, i) => `${xAt(i)},${at(v)}`)
  const sign = signRole(values[values.length - 1] - baseline)
  const runs = splitLocal ? splitRuns(points.flatMap(p => finite(p.value) ? [p.split] : [])) : []
  if (runs.length > 1) {
    return <svg className="library-spark" data-measure="sparkline" data-curve={kind ?? undefined} data-sign={sign} data-split-local="true" viewBox="0 0 106 22" role="img" aria-label={label}>
      {runs.map(([first, last]) => { const path = coords.slice(first, last + 1).join(' '); return <g key={first}>
        <polygon className="library-spark-area" points={`${xAt(first)},21 ${path} ${xAt(last)},21`} fill="currentColor" opacity=".1" stroke="none" />
        <polyline className="fx-draw" pathLength={1} points={path} fill="none" stroke="currentColor" strokeWidth="1.25" />
      </g> })}
    </svg>
  }
  const path = coords.join(' ')
  const area = `0,21 ${path} 104,21`
  return <svg className="library-spark" data-measure="sparkline" data-curve={kind ?? undefined} data-sign={sign} viewBox="0 0 106 22" role="img" aria-label={label}><polygon className="library-spark-area" points={area} fill="currentColor" opacity=".1" stroke="none" /><polyline className="fx-draw" pathLength={1} points={path} fill="none" stroke="currentColor" strokeWidth="1.25" /></svg>
}

/**
 * The compact chart of a Factor summary or history row, chosen by its `curveKind` before any axis: a long-short growth
 * line, or validation rank IC bars by horizon. No kind, an unknown kind or too few points draws nothing, not a box.
 * A growth line whose `partition` Core names is split-local: each split is drawn on its own.
 */
export function FactorSpark({ kind, points, partition }: { kind: CompactCurveKind | null | undefined; points: readonly FactorPoint[]; partition?: SpreadPartition | null }) {
  if (!factorCurveDrawable(kind, points)) return null
  return <MiniCurve kind={kind} points={points} splitLocal={kind === 'long-short-growth' && splitLocalCurve(partition)} label={kind === 'rank-ic-by-horizon' ? uiText('Validation rank IC by horizon') : factorCurveLabel(partition)} />
}

/**
 * A Run row's compact chart, branched on `curveKind` before any axis: a Portfolio net growth line (levels around 1.0),
 * else the Factor chart of its kind. No kind or too few points draws nothing.
 */
export function CompactSpark({ kind, points, partition }: { kind: CompactCurveKind | null | undefined; points: readonly FactorPoint[]; partition?: SpreadPartition | null }) {
  if (kind !== 'portfolio-net-growth') return <FactorSpark kind={kind} points={points} partition={partition} />
  if (!compactCurveDrawable(kind, points)) return null
  return <MiniCurve kind={kind} points={points} label={uiText('Net growth, train and validation only')} />
}

/** `r` right-aligns a metric column, which then carries its catalogue definition; `end` right-aligns a non-metric column. */
export type LibraryColumn = { key: string; label: string; className?: 'r' | 'end'; metric?: MetricId; sortable?: boolean }

export type LibrarySection = { id: string; heading?: { label: string; count: number; summary?: ReactNode }; rows: ReactNode }

/** Density and grouping controls of a library toolbar. */
export function LibraryViewControls({ density, onDensity, grouped, onGrouped }: { density: Density; onDensity: (d: Density) => void; grouped: boolean; onGrouped: (g: boolean) => void }) {
  return <div className="library-view" data-measure="view">
    <Segmented className="library-density" role="group" aria-label={uiText('Row density')}>
      {(['comfortable', 'compact'] as const).map(d => <button key={d} className="ui-segment" type="button" aria-pressed={density === d} onClick={() => onDensity(d)}>{d === 'comfortable' ? uiText('Comfortable') : uiText('Compact')}</button>)}
    </Segmented>
    <Button type="button" variant="quiet" className="library-group-toggle" aria-pressed={grouped} onClick={() => onGrouped(!grouped)}>{uiText('Group by verdict')}</Button>
  </div>
}

/** A sign-coloured mean in a group heading, for example "Mean IC +0.041". The sign glyph stays; colour is the sign role. */
export function GroupMean({ label, value, digits, unit = '' }: { label: string; value: number | null; digits: number; unit?: string }) {
  return <span className="library-group-mean">{label} <span className="library-group-value" data-sign={signRole(value)}>{signedNumber(value, digits, unit)}</span></span>
}

/**
 * One aligned list per library: a label-type header row (sortable columns are buttons), then one section per group, or a
 * single headingless section when grouping is off. A group heading is a collapsible row with its count and a summary.
 * `fadeKey` remounts the bodies so a filter switch cross-fades the new rows in.
 */
export function LibraryTable({ kind, columns, sections, footer, sort, onSort, density = 'comfortable', fadeKey = '' }: { kind: LibraryKind; columns: LibraryColumn[]; sections: LibrarySection[]; footer: ReactNode; sort?: Sort; onSort?: (key: string) => void; density?: Density; fadeKey?: string }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const flip = (id: string) => setCollapsed(prev => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next })
  return <div className={`library-list library-list--${kind}`} data-density={density} data-measure="grid" role="region" aria-label={uiText(kind === 'strategy' ? 'Strategies' : 'Factors')} tabIndex={0}>
    <table className="library-table">
      <thead><tr>{columns.map(c => <th key={c.key} scope="col" data-column={c.key} className={c.className} aria-sort={c.sortable && sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <span className="library-heading">
          {c.sortable && onSort ? <button type="button" className="library-sort" onClick={() => onSort(c.key)}>{uiText(c.label)}{sort?.key === c.key && <span aria-hidden="true" className="library-sort-mark">{sort.dir === 1 ? '▲' : '▼'}</span>}</button> : uiText(c.label)}
          {c.metric && <Info metric={c.metric} label={uiText(c.label)} align="end" />}
        </span></th>)}</tr></thead>
      {sections.map(sec => { const open = !collapsed.has(sec.id); return <tbody key={`${fadeKey}|${sec.id}`} className="library-body" data-group={sec.id}>
        {sec.heading && <tr className="library-group"><th scope="colgroup" colSpan={columns.length}><button type="button" aria-expanded={open} onClick={() => flip(sec.id)}><span className="library-group-caret" aria-hidden="true">{open ? '−' : '+'}</span><span className="library-group-name">{sec.heading.label}</span><span className="library-group-count">{sec.heading.count}</span>{sec.heading.summary}</button></th></tr>}
        {open && sec.rows}
      </tbody> })}
    </table>
    <p className="library-end" role="status">{footer}</p>
  </div>
}

/**
 * One library object as one row: name with its split/state line and optional tags, verdict or state, the focal metric
 * (the only number that may carry sign colour), the neutral numbers, an optional overlap line, the curve and the update
 * time.
 */
export function LibraryRow({ name, badge, metric, headline, secondary, numbers, points = [], curve, updated, href, strategy, description, overlap, go, actionLabel, actions, tags, check }: { name: string; badge: string; metric: string; secondary?: string; headline?: { value: number | null | undefined; label: string; digits: number; unit?: string }; numbers: ReactNode[]; points?: readonly FactorPoint[]; curve?: ReactNode; updated: string | null; href: string; strategy?: boolean; description?: string | null; overlap?: ReactNode; go: (href: string) => void; actionLabel?: string; /** More controls in the actions cell after the link, for example Archive. */ actions?: ReactNode; tags?: ReactNode; /** Under the name, for example the "Manifest only" data check. */ check?: ReactNode }) {
  const language = useLanguage()
  return <tr className="library-row" data-measure="card" aria-label={name} onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !(e.target as Element).closest('a,button,.info')) go(href) }}>
    <th scope="row" className="library-name">
      {strategy ? <div className="strategy-identity">
        <a href={href} title={description ? `${name} · ${description}` : name} translate="no">{name}</a>
        <span className="library-sub">{headline ? <><Chip size="xs" className="development-tag">{uiText('development')}</Chip> · {uiText('validation')}</> : secondary ?? uiText('No validation data')}</span>
      </div> : <>
        <a href={href} title={name} translate="no">{name}</a>
        <span className="library-sub">{headline ? <><Chip size="xs" className="development-tag">{uiText('development')}</Chip> · {uiText('validation')}</> : secondary ?? uiText('No validation data')}{tags}</span>
        {check}
      </>}
    </th>
    <td className="library-verdict" data-state={badge}>{language === 'zh' ? labels[badge] ?? badge : badge}</td>
    <td className="library-focal" data-sign-area="library-headline" title={metric}>{headline ? <SignedValue {...headline} focal /> : <span className="library-none">—</span>}</td>
    {numbers.map((n, i) => <td key={i} className="library-num">{n}</td>)}
    {!strategy && <td className="library-overlap">{overlap}</td>}
    <td className="library-curve">{curve !== undefined ? curve ?? <span className="library-none">—</span> : <MiniCurve points={points} label={strategy ? uiText("Net growth, train and validation only") : factorCurveLabel()} />}</td>
    <td className="library-updated" title={updated ?? uiText("No Run yet")}>{updated ? <time className="mono" dateTime={updated}>{utcDay(updated)}</time> : translate(language, 'Not run', '未运行')}</td>
    {actionLabel && <td className="library-row-action"><ButtonLink size="sm" variant="quiet" href={href} aria-label={`${actionLabel} · ${name}`}>{actionLabel}</ButtonLink>{actions}</td>}
  </tr>
}
