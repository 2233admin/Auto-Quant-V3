import type { ProjectSnapshot } from '../../api'
import { uiText } from '../../i18n'
import { routeHref } from '../../route'
import { PageHeader } from '../../components/ui/PageHeader'
import { RunSelect } from '../run/RunSelect'
import { compareUrl, MAX_COMPARE, MIN_COMPARE, useRead, type HistoryRun } from '../../library/runHistoryApi'
import { EvidenceInvalidBadge, evidenceInvalid } from '../../library/runColumns'
import '../../library/runHistory.css'
import type { ProtocolComparison } from './ProtocolDifferences'
import { compareReason, runLabel } from './comparisonCopy'
import { compareSlots, slotsRoute, type Picks, type Slot } from './compareRoute'
import { ComparisonResults, ProtocolFacts } from './ComparisonResults'
import '../run/run.css'
import './compare.css'

/** One block per compared Run: letter, Project and Study, id, and the evidence-invalid badge with its cause when Core marks it. */
export function RunIdentities({ runs }: { runs: HistoryRun[] }) {
  return <div className="cmp-identities">{runs.map((r, i) => {
    const invalid = evidenceInvalid(r)
    return <div key={i}><strong>{runLabel(i)}</strong><p translate="no">{r.project.name} · {r.studyId}</p><p className="mono small">{r.id}</p>{invalid && <p><EvidenceInvalidBadge diagnostic={invalid} /></p>}</div>
  })}</div>
}

export function ComparePage({ project, go, ...picks }: Picks & { project: ProjectSnapshot; go: (href: string) => void }) {
  const slots = compareSlots(project.id, picks)
  const chosen = slots.filter((s): s is Required<Slot> => !!s.run)
  const url = chosen.length >= MIN_COMPARE && chosen.length <= MAX_COMPARE ? compareUrl(chosen) : undefined
  const read = useRead<ProtocolComparison>(url)
  const set = (index: number, run: string) => go(routeHref(slotsRoute(project.id, slots.map((s, i) => i === index ? { project: project.id, run: run || undefined } : s))))
  // Show the next empty picker only after every earlier slot is filled.
  const visible = slots.slice(0, Math.min(MAX_COMPARE, Math.max(MIN_COMPARE, chosen.length + 1)))
  return <div className="pg">
    <PageHeader
      title={uiText('Compare Runs')}
      description={uiText('Read-only development evidence.')}
      back={{ label: uiText('Run history'), href: routeHref({ view: 'runs' }) }}
    />
    <div className="cmp-pick">
      {visible.map((s, i) => s.project !== project.id
        ? <p key={i} className="mono small">{runLabel(i)}: {s.project} / {s.run}</p>
        : <RunSelect key={i} bar label={runLabel(i)} runs={project.runs} value={s.run} allowEmpty={i >= MIN_COMPARE} onChange={id => set(i, id)} />)}
    </div>
    <p className="basis small" role={read?.error ? 'alert' : 'status'}>{compareReason(chosen.length, read?.data, read?.error)}</p>
    {read?.data && <>
      <RunIdentities runs={read.data.runs} />
      {read.data.status === 'comparable' && chosen.length === 2 && chosen.every(s => s.project === project.id) && <p className="small"><a href={routeHref({ view: 'chart', id: project.id, run: chosen[0].run, b: chosen[1].run })}>{uiText('Price and signal side by side')}</a></p>}
      <ComparisonResults comparison={read.data} />
      <ProtocolFacts comparison={read.data} />
    </>}
  </div>
}
