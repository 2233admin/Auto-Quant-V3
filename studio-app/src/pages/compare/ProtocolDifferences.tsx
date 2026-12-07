import { uiTemplate, uiText } from '../../i18n'
import type { Comparison } from '../../library/runHistoryApi'
import { runLabel } from './comparisonCopy'
import { shortHash } from './protocolFacts'

type Value = string | number | string[] | null
type Pair = { path: string; a: Value; b: Value }[]
// The pair endpoint publishes a flat list. The set endpoint publishes one list (or null) per subject, even for two Runs.
type Report = Pair | (Pair | null)[]
export type ProtocolComparison = Comparison & { protocolDifferences?: Report | null }

const fields: Record<string, string> = {
  'dataset.time_range.start': 'Start date', 'dataset.time_range.end': 'End date',
  'judge.quantiles': 'Tear-sheet groups', 'judge.periods_per_year': 'Bars per year',
  'research_horizon.primaryForwardBars': 'Primary horizon',
  'judge.cross_section.method': 'Cross-section method', 'judge.cross_section.table.path': 'Cross-section table file',
  'judge.cross_section.table.sha256': 'Cross-section table fingerprint', 'judge.cross_section.universe.name': 'Universe',
  'judge.cross_section.universe.coverage': 'Membership coverage', 'judge.cross_section.universe.membership': 'Membership during the window',
  'judge.cross_section.exclude': 'Exclusions', 'judge.cross_section.min_listed_days': 'Listing age (calendar days)',
  'judge.cross_section.winsorize_tail_bps': 'Winsorize each bar (tail per side)', 'judge.cross_section.neutralize.groups': 'Group demeaning',
}
const exclusions: Record<string, string> = {
  suspended: 'Suspended', 'special-treatment': 'Special treatment', 'limit-locked': 'Limit-locked (caller table)',
  'newly-listed': 'Newly listed', 'one-price-bar': 'One-price bars (high equals low)',
}

function displayValue(path: string, value: Value | undefined) {
  if (value === undefined) return uiText('Not available')
  if (value === null) return uiText('Not declared')
  if (Array.isArray(value)) return value.map(v => exclusions[v] ? uiText(exclusions[v]) : uiTemplate('Recorded value: {0}', [v])).join(' · ')
  switch (path) {
    case 'judge.cross_section.table.sha256': return <span title={String(value)}>{uiTemplate('SHA-256: {0}', [shortHash(value)])}</span>
    case 'judge.cross_section.table.path': return uiTemplate('File: {0}', [value])
    case 'judge.cross_section.universe.name': return uiTemplate('Universe: {0}', [value])
    case 'judge.cross_section.neutralize.groups': return uiTemplate('Label set: {0}', [value])
    case 'judge.cross_section.method': if (value === 'declared-cross-section-v1') return uiText('Declared cross-section (version 1)'); break
    case 'judge.cross_section.universe.coverage':
      if (value === 'complete') return uiText('Dataset holds all members')
      if (value === 'partial') return uiText('Dataset holds a subset')
      break
    case 'judge.cross_section.universe.membership':
      if (value === 'changes-in-window') return uiText('Membership changes during the window')
      if (value === 'constant-in-window') return uiText('Membership stays constant during the window')
      break
    case 'judge.cross_section.winsorize_tail_bps': return uiTemplate('{0} per side', [`${Number(value) / 100}%`])
    case 'judge.quantiles': return uiTemplate('{0} groups', [value])
    case 'research_horizon.primaryForwardBars': return uiTemplate('{0} bars', [value])
    case 'dataset.time_range.start': case 'dataset.time_range.end': case 'judge.periods_per_year': case 'judge.cross_section.min_listed_days': return value
  }
  return uiTemplate('Recorded value: {0}', [value])
}

const isFlatPair = (report: Report): report is Pair => report.every(entry => entry !== null && !Array.isArray(entry))

export function ProtocolDifferences({ comparison }: { comparison: ProtocolComparison }) {
  const { runs, protocolDifferences: report } = comparison
  const grouped = report == null ? [] : isFlatPair(report) ? [report] : report
  const pairs = runs.slice(1).map((_, i) => report?.length === 0 ? [] : grouped[i] ?? null)
  const available = pairs.every(pair => pair !== null)
  const rows = new Map<string, (Value | undefined)[]>()
  pairs.forEach((pair, i) => pair?.forEach(({ path, a, b }) => {
    // An omitted field matches A only in a pair Core actually compared. A null pair says nothing about its subject.
    const values = rows.get(path) ?? [a, ...pairs.map(p => p === null ? undefined : a)]
    values[i + 1] = b
    rows.set(path, values)
  }))
  return <section><h2>{uiText('Protocol differences')}</h2>
    {report === undefined ? <p className="small muted">{uiText('This comparison did not report protocol differences.')}</p>
      : rows.size === 0 && available ? <p>{uiText('No protocol difference was found between these Runs')}</p>
      : pairs.map((pair, i) => pair === null
        ? <p key={i} className="small muted">{uiTemplate('Protocol differences are unavailable between {0} and {1}.', [runLabel(0), runLabel(i + 1)])}</p>
        : !rows.size && <p key={i}>{uiTemplate('No protocol difference was found between {0} and {1}.', [runLabel(0), runLabel(i + 1)])}</p>)}
    {rows.size > 0 && <div className="tablewrap"><table className="tbl cmp" aria-label={uiText('Protocol differences')}>
      <thead><tr><th scope="col">{uiText('Field')}</th>{runs.map((_, i) => <th key={i} scope="col">{runLabel(i)}</th>)}</tr></thead>
      <tbody>{Array.from(rows, ([path, values]) => <tr key={path}>
        <th scope="row">{fields[path] ? uiText(fields[path]) : uiTemplate('Protocol setting: {0}', [path])}</th>
        {values.map((value, i) => <td key={i}>{displayValue(path, value)}</td>)}
      </tr>)}</tbody>
    </table></div>}
  </section>
}
