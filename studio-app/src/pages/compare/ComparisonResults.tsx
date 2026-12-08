import { Chip } from '../../components/ui'
import type { ReactNode } from 'react'
import { uiTemplate, uiText } from '../../i18n'
import { num } from '../../format'
import { bi, metricEntry } from '../../metrics/catalogue'
import { MetricInfo } from '../../components/MetricInfo'
import { Info } from '../../components/Info'
import { signRole } from '../../design/signConvention'
import { RUN_LETTERS, type Comparison } from '../../library/runHistoryApi'
import { comparisonMetrics, type MetricRow } from './comparisonMetrics'
import { deltaText, differenceText, runLabel } from './comparisonCopy'
import { ComparisonCharts } from './ComparisonCharts'
import { highlighted, hiddenTestNote, protocolFactRows, type FactValue } from './protocolFacts'
import { ProtocolDifferences, type ProtocolComparison } from './ProtocolDifferences'
import { CopyButton } from '../../actions/CopyButton'
import { Collapse } from '../../components/motion/Collapse'
import { useState } from 'react'

export function ComparisonResults({ comparison: c }: { comparison: ProtocolComparison }) {
  return <>
    <ProtocolDifferences comparison={c} />
    {c.status !== 'comparable' && <RefusalReasons comparison={c} />}
    <TrialCount comparison={c} />
    {c.status === 'comparable' && <ComparableMetrics comparison={c} />}
  </>
}

function ComparableMetrics({ comparison: c }: { comparison: Comparison }) {
  const rows = comparisonMetrics(c)
  const audit = rows.filter(r => r.scope === 'test-audit')
  return <>
    <MetricTable rows={rows.filter(r => r.scope !== 'test-audit')} count={c.runs.length} info={c.runs.length > 2 ? <Info label={uiText('About best and worst')}>{uiText('Best and worst mark each row by its declared direction for display only. There is no overall winner or combined score; selection stays with the validation Judge.')}</Info> : undefined} />
    <ComparisonCharts comparison={c} />
    {audit.length > 0 && <details><summary>{uiText('Test audit')}</summary><MetricTable rows={audit} count={c.runs.length} /></details>}
  </>
}

const directionText = (direction: MetricRow['direction']) => direction === 'higher' ? uiText('Higher is better') : direction === 'lower' ? uiText('Lower is better') : uiText('No direction')

function MetricTable({ rows, count, info }: { rows: MetricRow[]; count: number; info?: ReactNode }) {
  const runs = Array.from({ length: count }, (_, i) => i)
  return <div className="tablewrap"><table className="tbl cmp cmp-metrics" aria-label={uiText('Headline metrics')}>
      <thead><tr><th>{uiText('Measure')}{info}</th>{runs.map(i => <th key={i} className="r">{runLabel(i)}</th>)}{count === 2 && <th className="r">{uiText('Delta (B - A)')}</th>}</tr></thead>
      <tbody>{rows.map(r => {
        const delta = count === 2 && r.values[0] !== null && r.values[1] !== null ? r.values[1] - r.values[0] : null
        return <tr key={`${r.scope}/${r.metric}`} data-core-metric={r.metric}>
          <th scope="row">{uiText(r.scopeLabel)} · {bi(metricEntry(r.id).label)} <MetricInfo id={r.id} /><span className="cmp-direction small muted">{directionText(r.direction)}</span></th>
          {runs.map(i => <td key={i} className="r num">{num(r.values[i] ?? null, 4)}{r.best.includes(i) && <Chip className="cmp-mark" data-mark="best" size="xs">{uiText('best')}</Chip>}{r.worst.includes(i) && <Chip className="cmp-mark" data-mark="worst" size="xs">{uiText('worst')}</Chip>}</td>)}
          {count === 2 && <td className="r num"><span className={r.focal ? 'signed-value type-value-focal' : undefined} data-sign={r.focal ? signRole(delta) : undefined}>{deltaText(delta)}</span></td>}
        </tr>
      })}</tbody>
    </table></div>
}

/** Desk-wide trial count behind the compared question, from the Core trial-family ledger. */
export function TrialCount({ comparison: c }: { comparison: Comparison }) {
  const families = c.trialFamilies?.families ?? []
  const unresolved = c.trialFamilies?.unresolvedRuns ?? c.runs.map((_, i) => i)
  const letters = (runs: number[]) => runs.map(i => RUN_LETTERS[i]).join(', ')
  return <aside className="cmp-trials small" aria-label={uiText('Desk trial count')}>
    {families.map((f, i) => <p key={f.id}><strong className="type-value">{uiTemplate('{0} desk trials', [f.deskTrialCount])}</strong> {uiTemplate('in family {0} behind Runs {1}', [f.id, letters(f.runs)])}{i === 0 && <Info label={uiText('About desk trials')}>{uiText('Distinct candidate sources tried on this question across the desk (an upper bound); more trials make a best row less surprising.')}</Info>}</p>)}
    {unresolved.length > 0 && <p className="muted">{uiTemplate('Desk trial count unavailable for Runs {0}.', [letters(unresolved)])}</p>}
  </aside>
}

/** Refusal: for every subject Run, exactly which authority fields differ from the reference Run A. */
export function RefusalReasons({ comparison: c }: { comparison: Comparison }) {
  if (c.status === 'comparable') return null
  return <section><h2>{uiText('Why these Runs are not compared')}</h2><div className="tablewrap"><table className="tbl cmp cmp-refusal" aria-label={uiText('Differing fields per Run')}>
    <thead><tr><th>{uiText('Run')}</th><th>{uiText('Differs from Baseline (A) in')}</th></tr></thead>
    <tbody>{c.runDifferences.map(r => <tr key={r.run} className={r.differences.length ? 'cmp-different' : undefined} data-run={RUN_LETTERS[r.run]}>
      <th scope="row">{runLabel(r.run)}</th>
      <td>{r.differences.length ? differenceText(r.differences) : uiText('Same evaluation authority')}</td>
    </tr>)}</tbody>
  </table></div></section>
}

/** One readable row per protocol fact; differing rows are highlighted and expand to every complete value. */
export function ProtocolFacts({ comparison: c, initiallyOpen = [] }: { comparison: Comparison; initiallyOpen?: string[] }) {
  const rows = protocolFactRows(c)
  const [open, setOpen] = useState(() => new Set(initiallyOpen))
  const toggle = (key: string) => setOpen(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next })
  return <section><h2>{uiText('Protocol facts')}</h2><div className="tablewrap"><table className="tbl cmp cmp-facts" aria-label={uiText('Protocol facts')}>
    <thead><tr><th>{uiText('Field')}</th>{c.runs.map((_, i) => <th key={i}>{runLabel(i)}</th>)}<th>{uiText('State')}</th></tr></thead>
    <tbody>{rows.flatMap(row => {
      const hot = highlighted(row)
      const expanded = hot && open.has(row.key)
      const id = `fact-${row.key.replace(/\W/g, '-')}`
      const head = hot
        ? <button type="button" className="cmp-fact-toggle" aria-expanded={expanded} aria-controls={id} onClick={() => toggle(row.key)}><span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {row.label}</button>
        : row.label
      const out = [<tr key={row.key} className={hot ? 'cmp-different' : undefined} data-fact={row.key}>
        <th scope="row">{head}</th>
        {row.values.map((value, i) => <FactCell key={i} value={value} identityLabel={row.key === 'study.id' || row.key === 'datasetId' ? row.label : undefined} note={row.key === 'splitWindows' ? hiddenTestNote(c, i) : undefined} />)}
        <td>{uiText(row.state)}</td>
      </tr>]
      if (hot) out.push(<tr key={`${row.key}/full`} className="cmp-different cmp-fact-full"><td colSpan={row.values.length + 2}>
        <Collapse open={expanded} id={id}><dl className="cmp-fact-values">
          {row.values.flatMap((value, i) => [<dt key={`t${i}`}>{runLabel(i)} · {row.label}</dt>, <dd key={`d${i}`}><pre translate="no" title={value.full}>{value.hash ? uiTemplate('SHA-256: {0}', [value.text]) : value.full}</pre></dd>])}
        </dl></Collapse>
      </td></tr>)
      return out
    })}</tbody>
  </table></div></section>
}

function FactCell({ value, identityLabel, note }: { value: FactValue; identityLabel?: string; note?: string }) {
  const title = note ? `${value.full}\n${note}` : value.full
  return <td className="cmp-fact"><span className="cmp-fact-line">
    <span className={value.hash ? 'cmp-fact-text mono' : 'cmp-fact-text'} title={title} translate="no">{identityLabel ? `${identityLabel}: ${value.text}` : value.hash ? uiTemplate('SHA-256: {0}', [value.text]) : value.text}</span>
    {value.hash && <CopyButton text={value.full} label={uiText('Copy hash')} />}
  </span></td>
}
