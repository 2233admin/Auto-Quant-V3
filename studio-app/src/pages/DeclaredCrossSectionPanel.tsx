import { Fragment, useId, type ComponentProps } from 'react'
import type { CrossSection, CrossSectionSplit, FactorDiagnostics, FactorSplit, PortfolioHandoff, RunRow, SplitOverlap } from '../api'
import { BuildStrategyAction } from '../actions/BuildStrategyAction'
import { MetricInfo } from '../components/MetricInfo'
import { bi, metricEntry, type MetricId } from '../metrics/catalogue'
import { translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { Glyph } from '../design/icons'
import { Info } from '../components/Info'
import { pct, plural, when } from '../format'
import { SPLITS, SPLIT_LABEL } from './factorMath'
import { gatedSplits, studyTestVisible, TEST_HIDDEN_NOTE } from './testGate'

const exclusionLabels: Record<string, string> = {
  suspended: 'Suspended', 'special-treatment': 'Special treatment', 'limit-locked': 'Limit-locked (caller table)',
  'one-price-bar': 'One-price bars (high equals low)', 'newly-listed': 'Newly listed',
}
const tailPercent = { 100: '1%', 250: '2.5%', 500: '5%' }

export function declarationFacts(section?: CrossSection) {
  const d = section?.status === 'available' ? section.declared : undefined
  const absent = section?.status === 'error' || section?.status === 'unavailable' ? section.reason : uiText('Not declared')
  const u = d?.universe
  return [
    { label: uiText('Universe'), value: u ? [u.coverage === 'partial' ? uiText('Dataset subset') : uiText('Dataset holds all members'), u.name,
      u.membership === 'changes-in-window' ? uiText('Membership changes in the window') : uiText('Membership is constant in the window')].join(' · ') : absent },
    { label: uiText('Exclusions'), value: d?.exclude?.map(rule => rule === 'newly-listed'
      ? uiTemplate('Newly listed: minimum {0} calendar days', [d.min_listed_days]) : uiText(exclusionLabels[rule])).join('; ') ?? absent },
    { label: uiText('Winsorize'), value: d?.winsorize_tail_bps ? uiTemplate('{0} per side', [tailPercent[d.winsorize_tail_bps]]) : absent },
    { label: uiText('Group demeaning'), value: d?.neutralize ? uiTemplate('Label set: {0}', [d.neutralize.groups]) : absent },
  ]
}

const limits: Record<string, string> = {
  'caller-supplied-not-authenticated': 'AutoQuant does not authenticate caller-supplied historical facts.',
  'candidate-context-includes-non-members': 'The candidate can see dataset assets before they enter the universe.',
  'candidate-process-can-read-table': 'Candidate code can read the caller table, including future rows.',
  'universe-membership-constant-in-window': 'Constant membership can omit former members and introduce survivorship bias.',
  'membership-held-constant-between-snapshots': 'Membership is held constant between snapshots; the actual change dates are not verified.',
  'group-labels-constant-in-window': 'Group labels are constant in the window; earlier reclassifications may be missing.',
  'partial-universe-coverage': 'Only the dataset subset is evaluated. Member-day coverage is reported by split.',
  'one-price-bar-is-not-a-limit-test': 'A one-price bar is not proof of a price limit or suspension.',
  'suspended-rule-needs-observed-rows': 'An omitted suspended-day row has no score to remove. Zero removals do not establish tradability.',
  'winsorize-alone-moves-rank-ic-only-through-ties': 'Clipping alone changes rank IC only through ties. Group assignments can change on bars with a tie at a group edge.',
}
function handoffReason(reason: string) {
  if (reason === 'declared-value-transform-not-carried-to-portfolio') return uiText('Portfolio does not apply the declared score transform.')
  if (reason === 'declared-population-not-carried-to-portfolio') return uiText('Portfolio does not use the declared evaluation population.')
  return uiTemplate('Core reason: {0}', [reason])
}

export function RunBuildStrategy({ handoff, ...props }: ComponentProps<typeof BuildStrategyAction> & { handoff?: PortfolioHandoff }) {
  const id = useId()
  if (!handoff?.blocked) return <BuildStrategyAction {...props} />
  return <div className="strategy-build"><button type="button" className="abtn" disabled aria-describedby={id}>{uiText('Build strategy')}</button>
    <p id={id} className="small muted strategy-reason">{handoffReason(handoff.reason)}</p></div>
}

const range = (w: { start: string; end: string }) => `${w.start} – ${w.end}`
type Available = Extract<CrossSection, { status: 'available' }>
function TableSource({ table }: { table: NonNullable<Available['table']> }) {
  return <div><h3>{uiText('Caller-supplied table')}</h3><p>{uiTemplate('Table: {0} · Source: {1}', [table.name, table.source.name])}<br />
    {uiTemplate('Retrieved: {0} · Coverage: {1}', [table.source.retrievedAt ?? uiText('Not reported'), range(table.coverage)])}<br />
    <Hash value={table.sha256} /></p>
    <ul>{[table.universe, table.groups].map((s, i) => s && <li key={i}>{i === 0 ? uiText('Universe') : uiText('Group demeaning')}: {s.name} · {range(s.coverage)} · {uiTemplate('Interval changes in window: {0}', [s.changesInWindow])}</li>)}
    {table.universe?.snapshotDates && <li>{uiTemplate('Membership snapshot dates: {0}', [table.universe.snapshotDates.join(', ')])}</li>}
    {table.groups?.asOf && <li>{uiTemplate('Group labels as of {0}', [table.groups.asOf])}</li>}
    {Object.entries(table.status ?? {}).map(([rule, s]) => <li key={rule}>{uiText(exclusionLabels[rule])}: {range(s.coverage)}</li>)}</ul></div>
}

// Each accessor selects one published field. In particular the two clipping counts are never added together.
type Column = [MetricId, (s: CrossSectionSplit) => number | null, string?]
const observed: Column[] = [
  ['xsObservedCells', s => s.observedCells], ['xsNotMember', s => s.removed.notMember], ['xsSuspended', s => s.removed.suspended],
  ['xsSpecialTreatment', s => s.removed.specialTreatment], ['xsLimitLocked', s => s.removed.limitLocked],
  ['xsNewlyListed', s => s.removed.newlyListed], ['xsOnePriceBar', s => s.removed.onePriceBar],
]
const remaining: Column[] = [
  ['xsCandidateMissing', s => s.removed.candidateMissing], ['xsUnlabelled', s => s.removed.unlabelled], ['xsSmallGroup', s => s.removed.smallGroup],
  ['xsBelowMinimum', s => s.removed.belowMinimum], ['xsBarsBelowMinimum', s => s.barsBelowMinimum],
  ['xsEvaluatedCells', s => s.evaluatedCells], ['xsPairedCells', s => s.pairedCells],
]
const diagnostics: Column[] = [
  ['xsLossShare', s => s.lossShare], ['xsMembershipCoverage', s => s.membership.coverage],
  ['xsClipped', s => s.clippedLow, 'Lower tail'], ['xsClipped', s => s.clippedHigh, 'Upper tail'],
  ['xsTied', s => s.tied], ['xsTieCutBars', s => s.tieCutBars], ['xsZeroed', s => s.zeroed], ['xsExitBarFlagged', s => s.exitBarFlagged],
]
// Core publishes these two as fractions; a percentage is display only and the full value stays in the title.
const ratios = new Set<MetricId>(['xsLossShare', 'xsMembershipCoverage'])
function cell(metric: MetricId, value: number | null) {
  if (value == null) return uiText('Not reported')
  return ratios.has(metric) ? <span title={String(value)}>{pct(value, 1)}</span> : value
}
function Accounting({ study, section, caption, columns }: { study: FactorDiagnostics; section: Available; caption: string; columns: Column[] }) {
  const id = useId()
  return <div className="tablewrap" role="region" tabIndex={0} aria-labelledby={id}><table className="tbl">
    <caption id={id}>{caption} · {uiText('Protocol accounting, diagnostic only')}</caption>
    <thead><tr><th scope="col">{uiText('Split')}</th>{columns.map(([metric, , tail]) => {
      const label = [bi(metricEntry(metric).label), ...(tail ? [uiText(tail)] : [])].join(' · ')
      return <th key={label} scope="col" className="r" data-metric={metric}>{label}<MetricInfo id={metric} label={label} /></th>
    })}</tr></thead><tbody>{visibleSplits(study).map(split => <tr key={split}><th scope="row">{SPLIT_LABEL[split]}</th>
      {columns.map(([metric, select, tail]) => <td className="r" key={tail ?? metric}>{cell(metric, select(section.splits[split]))}</td>)}</tr>)}</tbody>
  </table></div>
}

export function OverlapReport({ report }: { report?: SplitOverlap }) {
  if (report?.status !== 'available') return <p>{uiText('Split overlap is unavailable.')}{report?.reason && ` ${report.reason}`}</p>
  const yesNo = (b: boolean) => b ? uiText('yes') : uiText('no')
  return <div><h3>{uiText('Split overlap with earlier Studies')}</h3>
    {report.entries.length ? <ul>{report.entries.map(e => <li key={`${e.projectId}/${e.studyId}`}>
      {uiTemplate('Project {0} · Study {1}', [e.projectId, e.studyId])} · {range(e.window)} · {uiTemplate('Shared assets: {0} of {1}', [e.sharedAssetCount, e.totalAssetCount])}<br />
      {uiTemplate('Selection overlaps earlier test: {0}. Test overlaps earlier selection: {1}. Same trial family: {2}.', [yesNo(e.selectionOverlapsEarlierTest), yesNo(e.testOverlapsEarlierSelection), e.sameFamily == null ? uiText('Not reported') : yesNo(e.sameFamily)])}
      {e.familyId && <span> {uiTemplate('Trial family: {0}', [e.familyId])}</span>}
      {e.testOverlapsEarlierSelection && <p>{uiText('This test period includes dates previously available for selection; it is not independent confirmation.')}</p>}</li>)}</ul>
    : <p>{uiText('No overlapping Study was found in the Runs inspected.')}</p>}
    <p className="small muted">{uiTemplate('Core inspected {0} earlier Runs in this Workspace using exact asset symbols. Other desks and aliases are not covered.', [report.scannedRuns])} {report.truncated && uiTemplate('The scan stopped at its limit of {0} Runs.', [report.scanLimit])}</p></div>
}

export function DeclaredCrossSectionPanel({ study }: { study: FactorDiagnostics }) {
  const section = study.crossSection
  if (!section || section.status === 'not-declared') return <p className="small muted">{uiText('No cross-section was declared; every asset with data on a bar was evaluated.')}</p>
  if (section.status !== 'available') return <p>{uiText('Cross-section evidence is unavailable.')}{' '}{section.reason}</p>
  return <section className="stack"><h2>{uiText('Evaluated cross-section')}</h2>
    <dl className="kv box">{declarationFacts(section).map(f => <Fragment key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></Fragment>)}</dl>
    {section.table && <TableSource table={section.table} />}
    <ul>{section.limits.map(limit => <li key={limit}>{limits[limit] ? uiText(limits[limit]) : uiTemplate('Core limitation: {0}', [limit])}</li>)}</ul>
    <Accounting study={study} section={section} columns={observed} caption={uiText('Observed cells and eligibility exclusions')} />
    <Accounting study={study} section={section} columns={remaining} caption={uiText('Score exclusions and remaining population')} />
    <Accounting study={study} section={section} columns={diagnostics} caption={uiText('Coverage and transform diagnostics')} />
    {study.portfolioHandoff?.blocked && <p>{uiText('Portfolio hand-off is blocked.')}{' '}{handoffReason(study.portfolioHandoff.reason)}</p>}
    <OverlapReport report={study.splitOverlap} />
  </section>
}

/** The protocol tables share the same test-visibility gate as the declared counts. */
export const visibleSplits = (study: FactorDiagnostics): FactorSplit[] => gatedSplits(study, SPLITS)
const day = (iso: string | null | undefined) => iso?.slice(0, 10) || '—'
function Hash({ value }: { value?: string }) {
  return value ? <code className="mono hash" title={value}>{uiTemplate('Fingerprint: {0}', [value.slice(0, 12)])}…</code> : <span className="faint">{uiText('not recorded')}</span>
}

export function SplitCell({ split, role }: { split: FactorSplit; role: string }) {
  return (
    <>
      {SPLIT_LABEL[split]}
      <span className="faint small"> · {uiValue(role)}</span>
    </>
  )
}

export function ProvenanceBox({ study, row }: { study: FactorDiagnostics; row: RunRow | undefined }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const h = study.harness
  const duration = row?.durationMs
  return (
    <dl className="kv box">
      <dt>{t('Run', '运行')}</dt>
      <dd className="mono" translate="no">{study.run.id}</dd>
      <dt>{t('Study', '研究')}</dt>
      <dd className="mono" translate="no">{study.run.studyId}</dd>
      <dt>{t('Started / completed (UTC)', '开始 / 完成时间 (UTC)')}</dt>
      <dd>
        {when(study.run.startedAt)} / {when(study.run.completedAt)}
        {typeof duration === 'number' && <span className="faint"> · {(duration / 1000).toFixed(1)} s</span>}
      </dd>
      <dt>{t('Input hash', '输入哈希')}</dt>
      <dd><Hash value={study.run.inputHash} /></dd>
      <dt>{t('Study hash', '研究哈希')}</dt>
      <dd><Hash value={study.run.studyHash} /></dd>
      <dt>{t('Candidate source hash', '候选源码哈希')}</dt>
      <dd><Hash value={study.run.sourceHash} /></dd>
      <dt>{t('Dataset', '数据集')}</dt>
      <dd>
        <span className="mono" translate="no">{study.dataset.id}</span>{uiText(", version ")}<span className="mono" translate="no">{study.dataset.version}</span>, {day(study.dataset.timeRange?.start)}{uiText(" to")}{' '}
        {day(study.dataset.timeRange?.end)}, {plural(study.dataset.universe.length, 'asset')}
      </dd>
      <dt>{t('Dataset hash', '数据集哈希')}</dt>
      <dd><Hash value={study.dataset.hash} /></dd>
      <dt>{uiText("Harness")}</dt>
      <dd>
        {h ? (
          <>
            <span className="mono" translate="no">{h.id}</span> {h.version}{uiText(" · Python ")}{h.python ?? '—'} · {h.buildProvenance ?? uiText("unknown build")}
          </>
        ) : (
          <span className="faint">{uiText("not recorded")}</span>
        )}
      </dd>
      <dt>{t('Harness commit', '运行环境提交')}</dt>
      <dd>
        <Hash value={h?.commit} />
        {h?.dirty !== undefined && <span className={h.dirty ? 'sig' : 'faint'}> · {h.dirty ? uiText("dirty working tree") : uiText("clean")}</span>}
      </dd>
      <dt>{t('Harness source hash', '运行环境源码哈希')}</dt>
      <dd><Hash value={h?.sourceHash} /></dd>
    </dl>
  )
}

export function ProtocolBox({ study }: { study: FactorDiagnostics }) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const p = study.protocol
  const w = p.splits.splits
  const horizon = study.researchHorizon
  const c = p.causality
  return (
    <div className="stack">
      <dl className="kv box">
        <dt>{t('Causality', '因果性')}</dt>
        <dd>
          {c?.available ? (
            <>
              <span className="state"><Glyph kind="supported" />{uiText("Audited")}</span>, <span className="mono">{c.audit}</span>{uiText(" at ")}{plural(c.cuts?.length ?? 0, 'cut')}{uiText("; cross-asset context")}{' '}
              <span className="mono">{c.crossAssetContext ?? uiText("not recorded")}</span>
            </>
          ) : c ? (
            <>{uiText("Not recorded: ")}{uiValue(c.reason)}</>
          ) : (
            <span className="faint">{uiText("This server does not send the causality audit.")}</span>
          )}
        </dd>
        <dt>{t('Split', '数据划分')}</dt>
        <dd>
          <span className="mono">{p.splits.method}</span>{uiText("; candidate dependent: ")}{p.splits.candidateDependent ? uiText("yes") : uiText("no")}{uiText("; target crosses a boundary: ")}{p.splits.targetCrossesBoundary ? uiText("yes") : uiText("no")}
        </dd>
        <dt>{t('Selection', '选择')}</dt>
        <dd>{uiText("on ")}<span className="mono">{p.selectionSplit}</span>{uiText("; test is ")}<span className="mono">{p.testRole}</span>{uiText(", enters selection: ")}{p.testEntersSelection ? uiText("yes") : uiText("no")}
        </dd>
        <dt>{t('Horizon policy', '预测周期规则')}</dt>
        <dd>
          {horizon ? (
            <>
              <span className="mono">{horizon.source.horizonPolicy}</span>: {horizon.source.horizon}{uiText(". Selection reads ")}<span className="mono">{horizon.selectionAuthority.primary}</span>{uiText(" at the")}{' '}
              {horizon.primaryForwardBars}{uiText("-bar horizon; the ")}{horizon.diagnosticForwardBars.filter((b) => b !== horizon.primaryForwardBars).join(' and ')}{uiText("-bar horizons are")}{' '}
              <span className="mono">{horizon.selectionAuthority.diagnostics}</span>{uiText(". Target: ")}<span className="mono">{horizon.targetSemantics}</span>.
            </>
          ) : (
            <>{uiText("Primary ")}{p.primaryHorizon}{uiText("-bar; horizons ")}{p.horizons.join(', ')}.
            </>
          )}
        </dd>
      </dl>
      <div className="tablewrap">
        {!studyTestVisible(study) && <p className="faint small">{uiText(TEST_HIDDEN_NOTE)}</p>}
        <table className="tbl">
          <caption className="faint small">
            {t('Split windows, fixed from the dataset before any candidate ran.', '数据划分窗口在任何候选运行前根据数据集固定。')}
            <Info label={t('About purged rows', '关于边界剔除行')}>
              <p>{t('Rows purged at the boundary keep forward targets from crossing it.', '剔除边界附近的行，防止前瞻目标跨越边界。')}</p>
            </Info>
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('Split', '数据划分')}</th>
              <th scope="col">{t('From', '开始')}</th>
              <th scope="col">{t('To', '结束')}</th>
              <th scope="col" className="r">{t('Rows', '行数')}</th>
              {Object.keys(p.splits.horizons).map((h) => (
                <th scope="col" className="r" key={h}>{language === 'zh' ? `已剔除，${h} 个周期` : uiTemplate("Purged, {0}-bar", [h])}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleSplits(study).map((s) => (
              <tr key={s}>
                <th scope="row">
                  <span><SplitCell split={s} role={w[s].role} /></span>
                </th>
                <td className="mono">{day(w[s].start)}</td>
                <td className="mono">{day(w[s].end)}</td>
                <td className="r mono">{w[s].rows.toLocaleString('en-US')}</td>
                {Object.entries(p.splits.horizons).map(([h, by]) => (
                  <td className="r mono" key={h}>{by[s].purgedBoundaryRows.toLocaleString('en-US')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
