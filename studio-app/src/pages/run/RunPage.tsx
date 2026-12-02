import { uiTemplate, uiText, uiValue } from '../../i18n'
import { EvidenceNavigation } from '../../components/workbench/EvidenceNavigation'
import { MetadataTree } from '../../components/workbench/MetadataTree'
import { FactorComparisons } from '../FactorComparisons'
import { useEffect } from 'react'
import type { ProjectSnapshot, RankSummary } from '../../api'
import { num, plural, when } from '../../format'
import { Section } from '../../design/layout'
import { LaunchedLabel } from '../../actions/LaunchedLabel'
import { Notice } from '../../Notice'
import { HeadlineMetrics, type HeadlineSplit } from '../../components/HeadlineMetrics'
import { Info } from '../../components/Info'
import { MetricInfo } from '../../components/MetricInfo'
import { NotPublished } from '../../components/NotPublished'
import { pickIntegrity, TrialCounter } from '../../components/TrialCounter'
import { FactChips, MetricGrid, Tabs, useHashTab, VerdictBar, type Fact, type MetricGroup, type TabDef } from '../../components/workbench'
import { routeHref } from '../../route'
import { buildVerdict, QualificationBlock, topReasons, VerdictReasons, verdictClause, verdictSentence } from '../FactorEvidence'
import { adjustmentOf } from '../FactorWorkbench'
import { SPLIT_LABEL, SPLITS } from '../factorMath'
import { RunList } from './RunList'
import { RunSelect } from './RunSelect'
import { IcByHorizonCard, IcByHorizonTable } from '../FactorCharts'
import { gatedSplits, TEST_HIDDEN_NOTE } from '../testGate'
import { otherLaneOf, short, testAuditVisible, type RunDiagnostics } from './runTypes'
import { useRun } from './useRun'
import './run.css'

const EVIDENCE_SECTIONS = [{ id: 'evidence-metadata', label: 'Run / study' }, { id: 'evidence-verdict', label: 'Verdict' }, { id: 'evidence-figures', label: 'Figures' }, { id: 'evidence-strength', label: 'Strength' }, { id: 'evidence-details', label: 'Details' }]

const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : '—')

function SplitRow({ name, role, s }: { name: string; role: string; s: RankSummary | undefined }) {
  return (
    <tr>
      <th scope="row">{name}<span className="faint small">{uiValue(role)}</span></th>
      <td className="r num">{num(s?.meanRankIc, 4)}</td>
      <td className="r num">{num(s?.rankIcir, 3)}</td>
      <td className="r num">{num(s?.hacTStatistic, 2)}</td>
      <td className="r num">{num(s?.hacNormalPValue, 3)}</td>
      <td className="r num">{num(s?.rankHitRate, 3)}</td>
      <td className="r num">{s ? s.observations.toLocaleString('en-US') : '—'}</td>
    </tr>
  )
}

type TabId = 'evidence' | 'checks' | 'provenance' | 'runs'
const TAB_IDS = ['evidence', 'checks', 'provenance', 'runs'] as const
/** Old section anchors now live inside a tab. */
const ANCHOR_TAB: Record<string, TabId> = {
  'run-headline': 'evidence',
  'run-ic-table': 'evidence',
  'run-splits': 'evidence',
  'run-horizons': 'evidence',
  'run-reasons': 'checks',
  'run-qualification': 'checks',
  'run-provenance': 'provenance',
  'run-all': 'runs',
}

const VERDICT_WORD = { pass: 'Supported', fail: 'Inconclusive', inconclusive: 'Inconclusive' } as const
const int = (v: number) => v.toLocaleString('en-US')

/** The published validation (and, only when its audit is visible, test) numbers as compact tiles. */
export function runMetricGroups(fe: RunDiagnostics, project: ProjectSnapshot, showTest: boolean): MetricGroup[] {
  const v = fe.summary.validation
  const t = fe.summary.testAudit
  const horizon = fe.protocol.primaryHorizon
  const fam = pickIntegrity(project)?.researchFamily
  const measure = fe.protocol.semantics?.measure ? <p>{fe.protocol.semantics.measure}</p> : undefined
  const inference = fe.protocol.semantics?.inference ? <p>{fe.protocol.semantics.inference}</p> : undefined
  const groups: MetricGroup[] = []
  if (v) {
    const weak = v.sufficient === false
    groups.push({
      heading: uiTemplate("Validation · selection split · {0}-bar horizon", [horizon]),
      label: uiTemplate("Validation split, {0}-bar horizon", [horizon]),
      tiles: [
        { label: uiText("Mean rank IC"), value: num(v.meanRankIc, 4), info: measure, metric: 'meanRankIc' },
        { label: uiText("HAC t"), value: num(v.hacTStatistic, 2), info: inference, metric: 'hacT' },
        { label: uiText("HAC p"), value: num(v.hacNormalPValue, 3), info: <>{inference}<p>{uiText("Two-sided.")}</p></>, metric: 'hacP' },
        { label: uiText("Hit rate"), value: num(v.rankHitRate, 3), metric: 'rankHitRate' },
        { label: uiText("Rank IC IR"), value: num(v.rankIcir, 3), metric: 'rankIcir' },
        { label: uiText("Mean Pearson IC"), value: num(v.meanPearsonIc, 4), metric: 'meanPearsonIc' },
        { label: uiText("Rank IC std"), value: num(v.rankIcStandardDeviation, 3), metric: 'rankIcStd' },
        { label: uiText("Observations"), value: int(v.observations), info: <p>{uiText("Minimum required: ")}{int(v.minimumObservations)}{uiText(" observations.")}</p>, tone: weak ? 'weak' : 'neutral', toneReason: weak ? 'below min' : undefined, metric: 'observations' },
        { label: uiText("Trials counted"), value: fam ? int(fam.totalExecutions) : '—', info: <p>{fam ? uiTemplate("{0} unique candidate sources among {1} executions.", [int(fam.uniqueSourceTrials), int(fam.totalExecutions)]) : uiText("No Session ledger records the trials.")}</p>, metric: 'trialsCounted' },
      ],
    })
  }
  if (showTest && t) {
    groups.push({
      heading: uiText("Test · visible audit, not used for selection"),
      label: uiTemplate("Test split visible audit, {0}-bar horizon", [horizon]),
      tiles: [
        { label: uiText("Mean rank IC"), value: num(t.meanRankIc, 4), metric: 'meanRankIc' },
        { label: uiText("HAC t"), value: num(t.hacTStatistic, 2), metric: 'hacT' },
        { label: uiText("HAC p"), value: num(t.hacNormalPValue, 3), metric: 'hacP' },
        { label: uiText("Hit rate"), value: num(t.rankHitRate, 3), metric: 'rankHitRate' },
        { label: uiText("Observations"), value: int(t.observations), info: <p>{uiText("Minimum required: ")}{int(t.minimumObservations)}{uiText(" observations.")}</p>, metric: 'observations' },
      ],
    })
  }
  return groups
}

/** "What was tested": the locked Study and Run facts. */
function testedFacts(fe: RunDiagnostics): Fact[] {
  const { protocol } = fe
  const windows = protocol.splits.splits
  const context = protocol.horizons.filter((h) => h !== protocol.primaryHorizon).sort((a, b) => a - b)
  return [
    { label: uiText("Study"), value: fe.run.studyId, mono: true },
    { label: uiText("Run started"), value: `${when(fe.run.startedAt)} UTC` },
    { label: uiText("Dataset"), value: uiTemplate('{0} · {1} to {2}', [fe.dataset.id, day(fe.dataset.timeRange?.start), day(fe.dataset.timeRange?.end)]), mono: true },
    { label: uiText("Scored asset"), value: (fe.predictionUniverse.predictionAssets ?? []).join(', ') || '—', mono: true },
    { label: uiText("Evaluation mode"), value: uiValue(fe.predictionUniverse.evaluationMode ?? '—'), mono: true },
    { label: uiText("Horizon"), value: context.length ? uiTemplate('{0}-bar primary · context {1}-bar', [protocol.primaryHorizon, context.join(', ')]) : uiTemplate('{0}-bar primary', [protocol.primaryHorizon]) },
    ...gatedSplits(fe, SPLITS).map((s) => ({ label: uiTemplate("{0} window", [SPLIT_LABEL[s]]), value: uiTemplate('{0} to {1}', [day(windows[s].start), day(windows[s].end)]) })),
  ]
}

function Body({ fe, project }: { fe: RunDiagnostics; project: ProjectSnapshot }) {
  const v = fe.summary.validation
  const showTest = testAuditVisible(fe)
  const windows = fe.protocol.splits.splits
  const row = project.runs.find((r) => r.id === fe.run.id)
  const adjustment = adjustmentOf(project)
  const headlineSplits: HeadlineSplit[] = [
    ...(v ? [{ name: 'Validation', role: 'selection split', summary: v }] : []),
    ...(showTest && fe.summary.testAudit ? [{ name: 'Test', role: 'visible audit, not used for selection', summary: fe.summary.testAudit }] : []),
  ]
  const { verdict, reasons } = buildVerdict(fe, adjustment)
  const [tab, selectTab, anchor] = useHashTab<TabId>(TAB_IDS, 'evidence', ANCHOR_TAB)
  useEffect(() => {
    if (anchor) requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }))
  }, [anchor, tab])
  const tabs: TabDef<TabId>[] = [
    { id: 'evidence', label: uiText("Evidence") },
    { id: 'checks', label: uiText("Checks") },
    { id: 'provenance', label: uiText("Provenance") },
    { id: 'runs', label: uiText("All Runs"), badge: String(project.runs.length) },
  ]
  return (
    <>
      <section id="evidence-verdict"><VerdictBar tone={verdict === 'fail' ? 'bad' : verdict === 'pass' ? 'ok' : 'warn'} word={VERDICT_WORD[verdict]} reasons={topReasons(reasons).map((r) => ({ tone: r.tone === 'bad' ? 'bad' : 'info', text: r.text, field: r.field }))} detail={verdictSentence(fe, adjustment, verdict)}>
        {verdictClause(fe, verdict)}
      </VerdictBar><p className="small muted">{uiText("Development evidence; the published diagnosis and trial adjustment do not provide independent confirmation.")}</p></section>
      <section id="evidence-figures"><IcByHorizonCard study={fe} table={false} /><FactorComparisons study={fe} runs={project.runs.filter(r => r.studyId === fe.run.studyId)} projectId={project.id} /></section>
      <section id="evidence-strength"><MetricGrid groups={runMetricGroups(fe, project, showTest)} hiddenNote={showTest ? undefined : uiText(TEST_HIDDEN_NOTE)} /></section>
      <TrialCounter project={project} />
      <section id="evidence-details"><Tabs
        label={uiText("Run sections")}
        tabs={tabs}
        active={tab}
        onSelect={selectTab}
        panels={{
          evidence: (
            <>
              <Section title={uiText("Rank IC by horizon and split")} id="run-ic-table" caption={uiText("The numbers behind the chart.")}>
                <div className="tablewrap">
                  <IcByHorizonTable study={fe} />
                </div>
              </Section>
              <Section title={uiText("By split")} id="run-splits" caption={showTest ? undefined : uiText(TEST_HIDDEN_NOTE)}>
                <div className="tablewrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th scope="col">{uiText("Split")}</th>
                        <th scope="col" className="r">{uiText("Mean rank IC")} <MetricInfo id="meanRankIc" align="end" /></th>
                        <th scope="col" className="r">{uiText("IC IR")} <MetricInfo id="rankIcir" align="end" /></th>
                        <th scope="col" className="r">{uiText("HAC t")} <MetricInfo id="hacT" align="end" /></th>
                        <th scope="col" className="r">p <MetricInfo id="hacP" align="end" /></th>
                        <th scope="col" className="r">{uiText("Hit rate")} <MetricInfo id="rankHitRate" align="end" /></th>
                        <th scope="col" className="r">{uiText("Obs.")} <MetricInfo id="observations" align="end" /></th>
                      </tr>
                    </thead>
                    <tbody>
                      <SplitRow name={uiTemplate('Validation ({0} to {1})', [day(windows.validation.start), day(windows.validation.end)])} role="selection split" s={v} />
                      {showTest && <SplitRow name={uiTemplate('Test ({0} to {1})', [day(windows.test.start), day(windows.test.end)])} role="visible audit, not used for selection" s={fe.summary.testAudit} />}
                    </tbody>
                  </table>
                </div>
              </Section>
              <Section title={uiText("Horizon profile (validation)")} id="run-horizons">
                <div className="tablewrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th scope="col">{uiText("Horizon (bars)")}</th>
                        <th scope="col" className="r">{uiText("Mean rank IC")} <MetricInfo id="meanRankIc" align="end" /></th>
                        <th scope="col" className="r">{uiText("HAC t")} <MetricInfo id="hacT" align="end" /></th>
                        <th scope="col" className="r">p <MetricInfo id="hacP" align="end" /></th>
                        <th scope="col" className="r">{uiText("Obs.")} <MetricInfo id="observations" align="end" /></th>
                      </tr>
                    </thead>
                    <tbody>
                      {fe.horizonProfile.map((h) => (
                        <tr key={h.horizon}>
                          <th scope="row">{h.horizon}{h.horizon === fe.protocol.primaryHorizon && <span className="faint small">{uiText("primary")}</span>}</th>
                          <td className="r num">{num(h.validation.meanRankIc, 4)}</td>
                          <td className="r num">{num(h.validation.hacTStatistic, 2)}</td>
                          <td className="r num">{num(h.validation.hacNormalPValue, 3)}</td>
                          <td className="r num">{h.validation.observations.toLocaleString('en-US')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
              <Section
                title={uiText("All headline figures")}
                id="run-headline"
                caption={
                  <>{uiText("Selection uses the validation split only; primary horizon ")}{fe.protocol.primaryHorizon}{uiText(" bars.")}{' '}
                    <Info label={uiText("About this Run")}>
                      <p>{fe.run.summary ?? uiText("This Run publishes no summary line.")}</p>
                    </Info>
                  </>
                }
              >
                <HeadlineMetrics splits={headlineSplits} horizon={fe.protocol.primaryHorizon} defs={fe.protocol.semantics} />
              </Section>
            </>
          ),
          checks: (
            <>
              <Section title={uiText("Why this verdict")} id="run-reasons" caption={uiText("Every reason behind the verdict; the ? opens the field it reads.")}>
                <VerdictReasons study={fe} adjustment={adjustment} />
              </Section>
              {fe.factorQualification.diagnosis && (
                <Section title={uiText("Qualification diagnosis")} id="run-qualification">
                  <QualificationBlock study={fe} />
                </Section>
              )}
            </>
          ),
          provenance: (
            <>
              <Section title={uiText("Provenance")} id="run-provenance" caption={uiText("Hashes, dataset and harness that produced this Run.")}>
                <dl className="kv">
                  <dt>{uiText("Run")}</dt><dd className="mono">{fe.run.id}</dd>
                  <dt>{uiText("Status")}</dt><dd>{fe.run.status ?? row?.status ?? '—'}</dd>
                  <dt>{uiText("Started / completed (UTC)")}</dt><dd className="mono">{when(fe.run.startedAt)} / {when(fe.run.completedAt)}</dd>
                  <dt>{uiText("Study")}</dt><dd className="mono">{fe.run.studyId}</dd>
                  <dt>{uiText("Candidate source hash")}</dt><dd className="mono" title={fe.run.sourceHash}>{short(fe.run.sourceHash, 16)}</dd>
                  <dt>{uiText("Study hash")}</dt><dd className="mono" title={fe.run.studyHash}>{short(fe.run.studyHash, 16)}</dd>
                  <dt>{uiText("Input hash")}</dt><dd className="mono" title={fe.run.inputHash}>{short(fe.run.inputHash, 16)}</dd>
                  <dt>{uiText("Dataset")}</dt><dd className="mono">{fe.dataset.id} {fe.dataset.version}</dd>
                  <dt>{uiText("Dataset hash")}</dt><dd className="mono" title={fe.dataset.hash}>{short(fe.dataset.hash, 16)}</dd>
                  <dt>{uiText("Dataset window")}</dt><dd className="mono">{day(fe.dataset.timeRange?.start)}{uiText(" to ")}{day(fe.dataset.timeRange?.end)}</dd>
                  <dt>{uiText("Universe")}</dt><dd>{fe.dataset.universe.join(', ')}</dd>
                  <dt>{uiText("Prediction assets")}</dt><dd>{(fe.predictionUniverse.predictionAssets ?? []).join(', ') || '—'}</dd>
                  <dt>{uiText("Research horizon id")}</dt><dd className="mono">{fe.researchHorizon?.id ?? '—'}</dd>
                  <dt>{uiText("Harness")}</dt><dd className="mono">{fe.harness ? `${fe.harness.id ?? ''} ${fe.harness.version ?? ''}${fe.harness.dirty ? ' (dirty)' : ''}` : '—'}</dd>
                </dl>
              </Section>
              <NotPublished />
            </>
          ),
          runs: (
            <Section title={uiText("All Runs of this Project")} id="run-all">
              <RunList project={project} />
            </Section>
          ),
        }}
      />
      </section>{fe.warning && <p className="small muted">{uiValue(fe.warning)}</p>}
    </>
  )
}

/** One Run of a Project. Factor Runs load from the read-only /api/v1/run route; a Run of any other lane is sent to that lane's page before any fetch. */
export function RunPage({ project, runId, go }: { project: ProjectSnapshot; runId: string; go: (href: string, options?: { replace?: boolean }) => void }) {
  const other = otherLaneOf(project, runId)
  const load = useRun(project.id, other ? undefined : runId)
  const study = project.runs.find((r) => r.id === runId)?.studyId
  const factorHref = routeHref({ view: 'factor', id: project.id, run: runId, ...(study ? { study } : {}) })
  const fe = load.state === 'ready' ? load.payload.factorExplorer : null
  const laneHref = other ? routeHref({ view: other.view, id: project.id }) : null
  useEffect(() => {
    if (laneHref) go(laneHref, { replace: true })
  }, [laneHref, go])
  if (other && laneHref) {
    return (
      <div className="pg">
        <p className="muted">{uiText("Opening the ")}{other.lane}{uiText(" page for this Run…")}</p>
        <p className="rp-links">
          <a href={laneHref}>{uiText("Open ")}{other.lane}</a>
          {other.view === 'portfolio' && <a href={routeHref({ view: 'report', id: project.id, run: runId })}>{uiText("Strategy report")}</a>}
        </p>
      </div>
    )
  }
  const runLabelId = runId.replace(/^run-/, '')
  const left = (
    <section id="evidence-metadata">
      <header className="rp-lhead">
        <h1>{uiText("Run ")}<span className="mono" translate="no">{runLabelId}</span>
        </h1>
        <p className="muted small">
          {plural(project.runs.length, 'Run')}{uiText(" in this Project. ")}<LaunchedLabel runId={runId} />
        </p>
      </header>
      <RunSelect bar label={uiText("Run")} runs={project.runs} value={runId} onChange={(id) => go(routeHref({ view: 'run', id: project.id, run: id }))} />
      <nav className="rp-links" aria-label={uiText("Related pages")}>
        <a href={factorHref}>{uiText("Full Factor evidence")}</a>
        <a href={routeHref({ view: 'compare', id: project.id, a: runId })}>{uiText("Compare")}</a>
        <a href={routeHref({ view: 'chart', id: project.id, run: runId })}>{uiText("Price and signal")}</a>
        <a href={routeHref({ view: 'features', id: project.id, run: runId })}>{uiText("Feature space")}</a>
        <a href={routeHref({ view: 'project', id: project.id })}>{uiText("Open Project")}</a>
      </nav>
      {fe && <MetadataTree study={fe.run.studyId} run={fe.run.id} dataset={fe.dataset.id} window={uiTemplate("{0} to {1}", [day(fe.protocol.splits.splits.validation.start), day(fe.protocol.splits.splits.validation.end)])} />}
      <details><summary className="small muted">{uiText("Study details")}</summary>{fe && <FactChips label={uiText("What was tested")} locked facts={testedFacts(fe)} info={<p>{uiText("These values come from the Study and the Run. They are read-only here.")}</p>} />}</details>
    </section>
  )
  const right = (
    <section aria-label={uiText("Run result")}>
      {load.state === 'loading' && <p className="muted">{uiText("Loading…")}</p>}
      {load.state === 'error' &&
        (load.unsupported ? (
          <Notice
            kind="info"
            label={uiText("Info")}
            title={uiText("This Run is not a Factor Run, so it has no Factor evidence page.")}
            subtitle={uiText("The Run route serves Factor Runs only. Open the Project to find the page for this Run's lane.")}
          />
        ) : (
          <Notice kind="error" label={uiText("Error")} title={uiText("Could not load this Project")} subtitle={load.message} />
        ))}
      {load.state === 'error' && load.unsupported && (
        <p className="small">
          <a href={routeHref({ view: 'project', id: project.id })}>{uiText("Open Project")}</a> · <a href={routeHref({ view: 'runs' })}>{uiText("Run history")}</a>
        </p>
      )}
      {fe && <Body fe={fe} project={project} />}
      {!fe && (
        <Section title={uiText("All Runs of this Project")} id="run-all">
          <RunList project={project} />
        </Section>
      )}
    </section>
  )
  return <div className="evidence-layout"><EvidenceNavigation sections={EVIDENCE_SECTIONS} /><div className="evidence-content">{left}{right}</div></div>
}
