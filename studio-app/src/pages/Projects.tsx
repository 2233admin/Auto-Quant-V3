import { uiTemplate, uiText, uiValue } from '../i18n'
import { useMemo, useState, type ReactNode } from 'react'
import type { ProjectSnapshot, ProjectSummary, WorkspaceSummary } from '../api'
import { ManifestCheck } from '../components/DataCheck'
import { Empty } from '../components/States'
import { pickIntegrity } from '../components/TrialCounter'
import { Glyph } from '../design/icons'
import { plural, when } from '../format'
import { sortIdeas } from '../ideas'
import { DataTable, type Col } from '../library/DataTable'
import { useAllProjects, type Loaded } from '../library/data'
import { Notice } from '../Notice'
import { routeHref } from '../route'
import { NewIdeaDialog } from './NewIdeaDialog'
import './ideas.css'

type Row = { p: ProjectSummary; snap: ProjectSnapshot | null; loading: boolean }

function rowOf(p: ProjectSummary, loaded: Loaded | undefined): Row {
  return { p, snap: loaded?.project ?? null, loading: loaded ? loaded.state === 'loading' : true }
}

/**
 * One line per research line of the Project, as its library cards publish it: each Factor Study's development verdict,
 * then each Portfolio Study's lifecycle state. A lane with several Studies names each Study.
 */
function LaneVerdicts({ p }: { p: ProjectSummary }) {
  const factors = p.library?.factors ?? [], strategies = p.library?.strategies ?? []
  const named = (count: number, name: string | null | undefined, id: string) => count > 1 ? <> · <span translate="no">{name || id}</span></> : null
  if (!factors.length && !strategies.length) return <span className="faint">{uiText("No factor or strategy line")}</span>
  return <span className="idea-lanes">
    {factors.map(f => <span key={`factor/${f.studyId}`} className="idea-lane" data-lane="factor" data-state={f.verdict}>{uiText("Factor")}{named(factors.length, f.studyName, f.studyId)}: {uiValue(f.verdict)}</span>)}
    {strategies.map(s => <span key={`strategy/${s.studyId}`} className="idea-lane" data-lane="strategy" data-state={s.state}>{uiText("Strategy")}{named(strategies.length, s.studyName, s.studyId)}: {uiValue(s.state)}</span>)}
  </span>
}

const hrefOf = (r: Row) => r.p.studies.length === 1 && r.p.studies[0].id === 'ohlcv-factor-quality' ? `${routeHref({ view: 'factor', id: r.p.id })}&idea=1` : routeHref({ view: 'project', id: r.p.id })

/** Home, called "Ideas": one Project is one idea. Status strip on top, then one row per Project. */
export function Projects({ workspace, freshness, error, go }: { workspace: WorkspaceSummary; freshness: ReactNode; error: string | null; go: (href: string) => void }) {
  const [creating, setCreating] = useState(false)
  const projects = workspace.projects
  const all = useAllProjects(workspace)
  const rows = useMemo(() => {
    const byId = new Map(all.map((l) => [l.summary.id, l]))
    return sortIdeas(projects).map((p) => rowOf(p, byId.get(p.id)))
  }, [projects, all])

  const cols: Col<Row>[] = [
    {
      id: 'name',
      label: uiText("Idea"),
      rowHeader: true,
      render: (r) => (
        <>
          <a href={hrefOf(r)} translate="no">{r.p.name}</a>
          <span className="faint small">
            <span className="mono" translate="no">{r.p.id}</span>
            {!r.p.valid && (
              <span className="idea-flag">
                <Glyph kind="error" signal />
                <span className="sig">{uiText("Needs attention")}</span>
              </span>
            )}
          </span>
          <ManifestCheck projectId={r.p.id} marketData={r.p.marketData} />
        </>
      ),
    },
    {
      id: 'verdict',
      label: uiText("Verdict"),
      title: uiText("Each Factor Study's development verdict and each Portfolio Study's state, as the libraries show them."),
      render: (r) => <LaneVerdicts p={r.p} />,
    },
    {
      id: 'metric',
      label: uiText("Original question"),
      render: (r) => {
        const question = r.snap?.agentWorkBrief?.question?.text ?? r.snap?.description ?? r.p.description ?? 'Loading…'
        return <span className="idea-table-question" title={question}>{question}</span>
      },
    },
    { id: 'last', label: uiText("Latest Run (UTC)"), render: (r) => <span className="mono">{when(r.p.latestRunAt)}</span> },
    {
      id: 'trials',
      label: uiText("Trials"),
      align: 'r',
      title: uiText("Every execution in the research family; trials are never removed."),
      render: (r) => {
        const fam = r.snap ? pickIntegrity(r.snap)?.researchFamily : undefined
        return fam ? fam.totalExecutions : <span className="faint small">{r.loading ? '…' : uiText("no ledger")}</span>
      },
    },
    {
      id: 'next',
      label: uiText("Next step"),
      render: (r) => <span className="idea-next">{r.p.runCount ? uiText("Read the conclusion") : uiText("Continue this idea")}</span>,
    },
  ]

  return (
    <div className="pg">
      <header className="pg-head idea-head">
        <h1>{uiText("Projects")}</h1>
        <p className="muted small">
          {workspace.source.workspace ? <span translate="no">{workspace.source.workspace.name}</span> : <span>{uiText("Single Project")}</span>}
          {' · '}
          {freshness}
        </p>
        <button type="button" className="abtn abtn--primary idea-new" data-surface="new-idea" aria-haspopup="dialog" onClick={() => setCreating(true)}>{uiText("New idea")}</button>
      </header>
      {error && <Notice kind="error" label={uiText("Error")} title={uiText("Could not refresh.")} subtitle={error} />}
      {projects.length === 0 ? (
        <Empty kind="message" title={uiText("What would you like to test?")}>{uiText("Choose New idea to write your first question.")}</Empty>
      ) : (
        <div className="idea-table">
        <DataTable
          rows={rows}
          cols={cols}
          rowKey={(r) => r.p.id}
          href={hrefOf}
          go={go}
          caption={uiTemplate("{0}, needs attention first, then latest Run", [plural(projects.length, 'idea')])}
          slideHover
        />
        </div>
      )}
      <NewIdeaDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}
